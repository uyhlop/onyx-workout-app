import SwiftUI

struct ContentView: View {
    @StateObject private var engine = SyncEngine.shared
    @State private var signedIn = false
    @State private var email = ""
    @State private var password = ""
    @State private var account: String?
    @State private var error: String?
    @State private var busy = false
    @State private var confirmDisconnect = false

    var body: some View {
        NavigationStack {
            Form {
                if !signedIn {
                    Section {
                        TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never)
                        SecureField("Password", text: $password).textContentType(.password)
                        Button(busy ? "Signing in…" : "Sign in to Onyx") { Task { await signIn() } }.disabled(busy || email.isEmpty || password.isEmpty)
                    } footer: {
                        Text("Use the account you created in the Onyx web app. Your password goes only to Onyx's sign-in service.")
                    }
                } else {
                    Section("Account") {
                        LabeledContent("Signed in as", value: account ?? "")
                        Button("Sign out", role: .destructive) { Task { await signOut() } }
                    }
                    Section {
                        if engine.enabled {
                            LabeledContent("Last sync", value: engine.lastSuccess.map { $0.formatted(.relative(presentation: .named)) } ?? "Never")
                            if let m = engine.lastMessage { Text(m).font(.footnote).foregroundStyle(.secondary) }
                            Button(engine.syncing ? "Syncing…" : "Sync now") { Task { await engine.sync(reason: "manual") } }.disabled(engine.syncing)
                            Button("Turn off Apple Health sync", role: .destructive) { confirmDisconnect = true }
                        } else {
                            Button(busy ? "Connecting…" : "Connect Apple Health") { Task { await connect() } }.disabled(busy)
                        }
                        if let e = engine.lastError { Text(e).font(.footnote).foregroundStyle(.red) }
                    } header: {
                        Text("Apple Health")
                    } footer: {
                        Text("Onyx reads workouts (type, time, duration, distance, heart rate, active energy, elevation), VO₂ max and resting heart rate. It never writes to Health. New workouts upload in the background when iOS allows; tap Sync now to send them immediately. Missing values stay empty — nothing is estimated.")
                    }
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("Onyx Health Sync")
            .task { account = await AuthClient.shared.email; signedIn = await AuthClient.shared.isSignedIn }
            .confirmationDialog("Stop sending workouts to Onyx from this iPhone?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("Turn off", role: .destructive) { Task { await engine.disconnect() } }
            } message: {
                Text("Workouts already imported stay in Onyx. To remove them, use Onyx → Health → Delete my health data.")
            }
        }
    }

    private func signIn() async {
        busy = true; defer { busy = false }
        do {
            try await AuthClient.shared.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password)
            password = ""; error = nil
            account = await AuthClient.shared.email; signedIn = true
        } catch { self.error = error.localizedDescription }
    }

    private func signOut() async {
        await engine.disconnect()
        await AuthClient.shared.signOut()
        signedIn = false
    }

    private func connect() async {
        busy = true; defer { busy = false }
        do { try await engine.connect(); error = nil } catch { self.error = error.localizedDescription }
    }
}
