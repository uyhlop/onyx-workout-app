import Foundation
import HealthKit

/// Uploads new HealthKit workouts to Onyx. Safe to call concurrently (actor),
/// from the UI, a HealthKit background delivery or a BGAppRefreshTask.
@MainActor
final class SyncEngine: ObservableObject {
    static let shared = SyncEngine()

    @Published private(set) var syncing = false
    @Published private(set) var lastSuccess: Date? = UserDefaults.standard.object(forKey: "lastSuccess") as? Date
    @Published private(set) var lastMessage: String? = UserDefaults.standard.string(forKey: "lastMessage")
    @Published private(set) var lastError: String?
    @Published var enabled: Bool = UserDefaults.standard.bool(forKey: "enabled") {
        didSet { UserDefaults.standard.set(enabled, forKey: "enabled") }
    }

    private let reader = HealthReader.shared
    private var connectionID: String? {
        get { UserDefaults.standard.string(forKey: "connectionID") }
        set { UserDefaults.standard.set(newValue, forKey: "connectionID") }
    }

    enum SyncError: LocalizedError {
        case revoked, http(Int, String?)
        var errorDescription: String? {
            switch self {
            case .revoked: return "Apple Health sync was turned off in Onyx. Turn it on again here to resume."
            case .http(let c, let m): return m ?? "Onyx returned an error (\(c))."
            }
        }
    }

    // MARK: Connect / disconnect

    /// Asks for Health access and registers this iPhone as a source in Onyx.
    func connect() async throws {
        try await reader.requestAuthorization()
        let label = await deviceLabel()
        let res: [String: Any] = try await post("/api/v1/connections", body: ["kind": "apple_health_ios", "label": label])
        connectionID = res["id"] as? String
        enabled = true
        startBackground()
        await sync(reason: "connect")
    }

    /// Stops background delivery here. Imported workouts stay in Onyx; to remove them use
    /// Onyx → Health → Delete my health data. Turning it off in Onyx also stops uploads.
    func disconnect() async {
        enabled = false
        await reader.stopObserving()
        lastMessage = "Sync turned off on this iPhone."
    }

    func startBackground() {
        guard enabled else { return }
        reader.startObserving { done in
            Task { @MainActor in
                await SyncEngine.shared.sync(reason: "background")
                done()
            }
        }
    }

    // MARK: Sync

    func sync(reason: String) async {
        guard enabled, !syncing else { return }
        syncing = true
        defer { syncing = false }
        lastError = nil
        do {
            let summary = try await withRetries { try await self.runOnce() }
            lastSuccess = Date()
            lastMessage = summary
            UserDefaults.standard.set(lastSuccess, forKey: "lastSuccess")
            UserDefaults.standard.set(summary, forKey: "lastMessage")
        } catch SyncError.revoked {
            lastError = SyncError.revoked.errorDescription
            enabled = false
            await reader.stopObserving()
        } catch {
            lastError = error.localizedDescription
        }
    }

    private func runOnce() async throws -> String {
        let anchor = loadAnchor("workouts")
        let (workouts, newAnchor) = try await reader.workouts(since: anchor)
        var inserted = 0, updated = 0, duplicates = 0, rejected = 0
        // Oldest first, in batches; each batch has a deterministic idempotency key so a retry
        // after a dropped connection can never import twice.
        let sorted = workouts.sorted { $0.startDate < $1.startDate }
        for start in stride(from: 0, to: sorted.count, by: Config.batchSize) {
            let batch = Array(sorted[start..<min(start + Config.batchSize, sorted.count)])
            let key = "ios-" + batch.map { $0.uuid.uuidString }.joined().sha256Prefix
            var body: [String: Any] = ["source": "apple_health", "workouts": batch.map(HealthReader.payload)]
            if let id = connectionID { body["connection_id"] = id }
            let r: [String: Any] = try await post("/api/v1/workouts/import", body: body, idempotencyKey: key)
            inserted += r["inserted"] as? Int ?? 0
            updated += r["updated"] as? Int ?? 0
            duplicates += r["duplicates"] as? Int ?? 0
            rejected += r["rejected"] as? Int ?? 0
        }
        saveAnchor(newAnchor, "workouts") // only after every batch was accepted

        var metrics: [[String: Any]] = []
        var metricAnchors: [(String, HKQueryAnchor?)] = []
        for (name, type) in [("vo2", HKQuantityType(.vo2Max)), ("rhr", HKQuantityType(.restingHeartRate))] {
            let (samples, a) = try await reader.quantitySamples(type, since: loadAnchor(name))
            metrics += samples.compactMap(HealthReader.metricPayload)
            metricAnchors.append((name, a))
        }
        for start in stride(from: 0, to: metrics.count, by: 500) {
            let _: [String: Any] = try await post("/api/v1/metrics/import", body: ["source": "apple_health", "metrics": Array(metrics[start..<min(start + 500, metrics.count)])])
        }
        for (name, a) in metricAnchors { saveAnchor(a, name) }

        if workouts.isEmpty { return "Up to date" }
        var parts = ["\(inserted) new", "\(updated) updated", "\(duplicates) already in Onyx"]
        if rejected > 0 { parts.append("\(rejected) skipped (see Onyx → Health → Sync history)") }
        return parts.joined(separator: " · ")
    }

    /// Exponential backoff for network and server errors; auth and revocation fail fast.
    private func withRetries<T>(_ op: () async throws -> T) async throws -> T {
        var delay: UInt64 = 2_000_000_000
        for attempt in 1...4 {
            do { return try await op() }
            catch SyncError.revoked { throw SyncError.revoked }
            catch AuthClient.AuthError.signedOut { throw AuthClient.AuthError.signedOut }
            catch SyncError.http(let code, let m) where (400..<500).contains(code) && code != 429 { throw SyncError.http(code, m) }
            catch {
                if attempt == 4 { throw error }
                try await Task.sleep(nanoseconds: delay)
                delay *= 2
            }
        }
        fatalError("unreachable")
    }

    // MARK: HTTP

    private func post(_ path: String, body: [String: Any], idempotencyKey: String? = nil) async throws -> [String: Any] {
        var req = URLRequest(url: Config.apiBase.appending(path: path))
        req.httpMethod = "POST"
        req.timeoutInterval = 30
        req.setValue("Bearer \(try await AuthClient.shared.accessToken())", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let idempotencyKey { req.setValue(idempotencyKey, forHTTPHeaderField: "Idempotency-Key") }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if code == 403, json["error"] as? String == "connection_revoked" { throw SyncError.revoked }
        guard (200..<300).contains(code) else { throw SyncError.http(code, json["error_description"] as? String) }
        return json
    }

    // MARK: Anchors

    private func loadAnchor(_ name: String) -> HKQueryAnchor? {
        guard let d = UserDefaults.standard.data(forKey: "anchor.\(name)") else { return nil }
        return try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: d)
    }

    private func saveAnchor(_ a: HKQueryAnchor?, _ name: String) {
        guard let a, let d = try? NSKeyedArchiver.archivedData(withRootObject: a, requiringSecureCoding: true) else { return }
        UserDefaults.standard.set(d, forKey: "anchor.\(name)")
    }

    /// Re-imports everything (e.g. after deleting health data in Onyx). Duplicates are detected server-side.
    func resetAndResync() async {
        for n in ["workouts", "vo2", "rhr"] { UserDefaults.standard.removeObject(forKey: "anchor.\(n)") }
        await sync(reason: "full")
    }

    private func deviceLabel() async -> String {
        #if canImport(UIKit)
        return await UIDevice.current.name
        #else
        return "iPhone"
        #endif
    }
}

#if canImport(UIKit)
import UIKit
#endif
import CryptoKit

extension String {
    var sha256Prefix: String {
        SHA256.hash(data: Data(utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
    }
}
