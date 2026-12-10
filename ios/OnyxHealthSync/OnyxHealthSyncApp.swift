import BackgroundTasks
import SwiftUI

@main
struct OnyxHealthSyncApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var delegate
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // HealthKit observer queries must be registered on every launch, including
        // background launches caused by a delivery, so register before returning.
        Task { @MainActor in SyncEngine.shared.startBackground() }

        // Fallback when background delivery is throttled: a periodic refresh task.
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Config.backgroundTaskID, using: nil) { task in
            AppDelegate.schedule()
            let work = Task { @MainActor in
                await SyncEngine.shared.sync(reason: "refresh")
                task.setTaskCompleted(success: SyncEngine.shared.lastError == nil)
            }
            task.expirationHandler = { work.cancel() }
        }
        AppDelegate.schedule()
        return true
    }

    static func schedule() {
        let req = BGAppRefreshTaskRequest(identifier: Config.backgroundTaskID)
        req.earliestBeginDate = Date(timeIntervalSinceNow: 4 * 3600)
        try? BGTaskScheduler.shared.submit(req)
    }
}
