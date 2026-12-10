import Foundation

/// Signs in to the user's Onyx (Supabase) account and keeps the session fresh.
actor AuthClient {
    static let shared = AuthClient()

    struct Session: Codable { let access_token: String; let refresh_token: String; let expires_at: Double?; let user: User }
    struct User: Codable { let id: String; let email: String? }
    enum AuthError: LocalizedError {
        case invalidCredentials, signedOut, server(String)
        var errorDescription: String? {
            switch self {
            case .invalidCredentials: return "Email or password is incorrect, or the email isn't confirmed yet."
            case .signedOut: return "Signed out. Sign in to Onyx again."
            case .server(let m): return m
            }
        }
    }

    private var session: Session? = {
        guard let s = Keychain.get("session"), let d = s.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(Session.self, from: d)
    }()

    var email: String? { session?.user.email }
    var isSignedIn: Bool { session != nil }

    func signIn(email: String, password: String) async throws {
        session = try await token(grant: "password", body: ["email": email, "password": password])
        save()
    }

    func signOut() {
        session = nil
        save()
    }

    /// A valid access token, refreshing it when it's about to expire.
    func accessToken() async throws -> String {
        guard let s = session else { throw AuthError.signedOut }
        if let exp = s.expires_at, exp - Date().timeIntervalSince1970 > 60 { return s.access_token }
        do {
            session = try await token(grant: "refresh_token", body: ["refresh_token": s.refresh_token])
            save()
            return session!.access_token
        } catch AuthError.invalidCredentials {
            signOut()
            throw AuthError.signedOut
        }
    }

    private func token(grant: String, body: [String: String]) async throws -> Session {
        var req = URLRequest(url: Config.supabaseURL.appending(path: "auth/v1/token").appending(queryItems: [URLQueryItem(name: "grant_type", value: grant)]))
        req.httpMethod = "POST"
        req.setValue(Config.supabasePublishableKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 400 || code == 401 { throw AuthError.invalidCredentials }
        guard code == 200 else { throw AuthError.server("Sign-in failed (\(code)). Try again.") }
        return try JSONDecoder().decode(Session.self, from: data)
    }

    private func save() {
        Keychain.set(session.flatMap { try? String(data: JSONEncoder().encode($0), encoding: .utf8) } ?? nil, for: "session")
    }
}
