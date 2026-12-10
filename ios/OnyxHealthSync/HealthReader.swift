import Foundation
import HealthKit

/// Reads workouts (and VO2 max) from HealthKit. Only HKWorkout samples are used:
/// daily totals such as steps or daily active energy are never turned into workouts.
final class HealthReader {
    static let shared = HealthReader()
    let store = HKHealthStore()

    private let workoutType = HKObjectType.workoutType()
    private let vo2Type = HKQuantityType(.vo2Max)
    private let restingHRType = HKQuantityType(.restingHeartRate)

    var available: Bool { HKHealthStore.isHealthDataAvailable() }

    /// Read-only access. Onyx never writes to Apple Health.
    func requestAuthorization() async throws {
        let read: Set<HKObjectType> = [
            workoutType, vo2Type, restingHRType,
            HKQuantityType(.heartRate), HKQuantityType(.activeEnergyBurned),
            HKQuantityType(.distanceWalkingRunning), HKQuantityType(.distanceCycling),
            HKSeriesType.workoutRoute(),
        ]
        try await store.requestAuthorization(toShare: [], read: read)
    }

    // MARK: Incremental reads

    /// Workouts added since `anchor` (all history when nil). Returns the new anchor;
    /// the caller persists it only after the server accepted the upload.
    func workouts(since anchor: HKQueryAnchor?) async throws -> (workouts: [HKWorkout], anchor: HKQueryAnchor?) {
        try await withCheckedThrowingContinuation { cont in
            let q = HKAnchoredObjectQuery(type: workoutType, predicate: nil, anchor: anchor, limit: HKObjectQueryNoLimit) { _, added, _, newAnchor, error in
                if let error { cont.resume(throwing: error); return }
                cont.resume(returning: ((added as? [HKWorkout]) ?? [], newAnchor))
            }
            store.execute(q)
        }
    }

    func quantitySamples(_ type: HKQuantityType, since anchor: HKQueryAnchor?) async throws -> (samples: [HKQuantitySample], anchor: HKQueryAnchor?) {
        try await withCheckedThrowingContinuation { cont in
            let q = HKAnchoredObjectQuery(type: type, predicate: nil, anchor: anchor, limit: HKObjectQueryNoLimit) { _, added, _, newAnchor, error in
                if let error { cont.resume(throwing: error); return }
                cont.resume(returning: ((added as? [HKQuantitySample]) ?? [], newAnchor))
            }
            store.execute(q)
        }
    }

    // MARK: Background delivery

    /// Wakes the app when new workouts land in Health (best effort; iOS throttles it).
    /// Requires the HealthKit Background Delivery entitlement. Call at every launch.
    private var observer: HKObserverQuery?

    func startObserving(onChange: @escaping (_ done: @escaping () -> Void) -> Void) {
        guard observer == nil else { return }
        let q = HKObserverQuery(sampleType: workoutType, predicate: nil) { _, completion, error in
            guard error == nil else { completion(); return }
            // The completion handler MUST be called, or iOS stops delivering updates.
            onChange { completion() }
        }
        observer = q
        store.execute(q)
        store.enableBackgroundDelivery(for: workoutType, frequency: .immediate) { _, _ in }
        store.enableBackgroundDelivery(for: vo2Type, frequency: .daily) { _, _ in }
    }

    func stopObserving() async {
        if let observer { store.stop(observer) }
        observer = nil
        try? await store.disableAllBackgroundDelivery()
    }

    // MARK: Mapping

    static func payload(for w: HKWorkout) -> [String: Any] {
        let tz = (w.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:))
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        iso.timeZone = tz ?? .current

        let indoor = (w.metadata?[HKMetadataKeyIndoorWorkout] as? NSNumber)?.boolValue ?? false
        let type: String
        switch w.workoutActivityType {
        case .running: type = indoor ? "treadmill_running" : "running"
        case .cycling, .handCycling: type = "cycling"
        case .stairClimbing, .stairs: type = "stairmaster"
        case .walking: type = "walking"
        case .elliptical: type = "elliptical"
        case .traditionalStrengthTraining, .functionalStrengthTraining, .coreTraining: type = "strength_training"
        case .cooldown, .flexibility, .preparationAndRecovery, .mindAndBody, .yoga: type = "recovery"
        default: type = "other"
        }

        func sum(_ id: HKQuantityTypeIdentifier, _ unit: HKUnit) -> Double? {
            w.statistics(for: HKQuantityType(id))?.sumQuantity()?.doubleValue(for: unit)
        }
        let bpm = HKUnit.count().unitDivided(by: .minute())
        let hr = w.statistics(for: HKQuantityType(.heartRate))
        let distance = sum(.distanceWalkingRunning, .mile()) ?? sum(.distanceCycling, .mile()) ?? sum(.distanceSwimming, .mile())
        let energy = sum(.activeEnergyBurned, .kilocalorie()) // active only, never basal
        let elevation = (w.metadata?[HKMetadataKeyElevationAscended] as? HKQuantity)?.doubleValue(for: .foot())

        // Unknown values are sent as null: nothing is estimated.
        var p: [String: Any] = [
            "external_id": w.uuid.uuidString,
            "workout_type": type,
            "started_at": iso.string(from: w.startDate),
            "ended_at": iso.string(from: w.endDate),
            "active_duration_s": Int(w.duration.rounded()),
            "source_name": [w.sourceRevision.source.name, w.device?.name].compactMap { $0 }.joined(separator: " · "),
            "details": ["activity_type": String(w.workoutActivityType.rawValue), "indoor": indoor],
        ]
        p["timezone"] = tz?.identifier ?? NSNull()
        p["distance_mi"] = distance.map { ($0 * 1000).rounded() / 1000 } ?? NSNull()
        p["energy_kcal"] = energy.map { ($0 * 10).rounded() / 10 } ?? NSNull()
        p["avg_hr"] = hr?.averageQuantity().map { Int($0.doubleValue(for: bpm).rounded()) } ?? NSNull()
        p["max_hr"] = hr?.maximumQuantity().map { Int($0.doubleValue(for: bpm).rounded()) } ?? NSNull()
        p["elevation_gain_ft"] = elevation.map { ($0 * 10).rounded() / 10 } ?? NSNull()
        return p
    }

    static func metricPayload(_ s: HKQuantitySample) -> [String: Any]? {
        let iso = ISO8601DateFormatter()
        if s.quantityType == HKQuantityType(.vo2Max) {
            let unit = HKUnit(from: "ml/kg*min")
            return ["metric": "vo2max", "value": (s.quantity.doubleValue(for: unit) * 100).rounded() / 100, "unit": "ml/kg/min",
                    "measured_at": iso.string(from: s.startDate), "source_name": s.sourceRevision.source.name]
        }
        if s.quantityType == HKQuantityType(.restingHeartRate) {
            return ["metric": "resting_hr", "value": s.quantity.doubleValue(for: .count().unitDivided(by: .minute())).rounded(), "unit": "bpm",
                    "measured_at": iso.string(from: s.startDate), "source_name": s.sourceRevision.source.name]
        }
        return nil
    }
}
