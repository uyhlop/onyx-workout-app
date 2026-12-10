import Foundation

/// Public configuration. The Supabase publishable key is designed to ship in apps;
/// never put a service/secret key here.
enum Config {
    static let apiBase = URL(string: "https://onyx-api-sigma.vercel.app")!
    static let supabaseURL = URL(string: "https://ptfikzntfzqhzuqtvwmw.supabase.co")!
    /// Paste the project's *publishable* key (Supabase → Project Settings → API Keys).
    static let supabasePublishableKey = "REPLACE_WITH_PUBLISHABLE_KEY"
    static let backgroundTaskID = "app.onyx.healthsync.refresh"
    static let batchSize = 200
}
