# Onyx Health Sync (iOS companion)

Websites, including the Onyx PWA, cannot read Apple Health; only a native app
with the HealthKit entitlement can. This small SwiftUI app reads your workouts
from HealthKit and uploads them to your Onyx account through the Onyx API.

> **Status: source only, not compiled or tested.** It was written without
> access to Xcode or a device. Build it in Xcode, test it on your iPhone, and
> expect to fix small compile issues. Everything server-side that it talks to
> *is* tested (see `tests/server/api.spec.ts`, "REST import for the iOS companion").

## What it does
- Signs in with your Onyx (Supabase) email and password; tokens in the Keychain.
- Historical import on first sync, then incremental sync with `HKAnchoredObjectQuery`.
  The anchor is saved only after the server accepted every batch, so nothing is skipped.
- Background: `HKObserverQuery` + `enableBackgroundDelivery` for workouts (best effort,
  iOS may delay it), plus a `BGAppRefreshTask` fallback.
- Batches of 200 with a deterministic `Idempotency-Key`; retries with exponential
  backoff; the server also de-duplicates by HealthKit UUID and by time.
- Last sync time, Sync now, Turn off (stops background delivery). Turning it off in
  Onyx → Health also blocks uploads (`connection_revoked`) and this app stops.
- Source attribution: app/device name (e.g. "Workout · Apple Watch") and HealthKit UUID.
- Only `HKWorkout`s become workouts. VO₂ max and resting HR are stored as metrics.
  Daily totals (steps, daily active energy) are never imported as workouts.

## Build it (needs a Mac with Xcode 16+ and an Apple Developer account)
1. Xcode → New Project → iOS App, SwiftUI, name "OnyxHealthSync", iOS 17+.
2. Delete the generated ContentView/App files and add the files in `OnyxHealthSync/`.
3. Signing & Capabilities: add **HealthKit** and tick **Background Delivery**;
   add **Background Modes** → *Background fetch*.
4. Info.plist:
   - `NSHealthShareUsageDescription`: "Onyx reads your workouts, VO₂ max and resting heart rate to show your training."
   - `BGTaskSchedulerPermittedIdentifiers`: `app.onyx.healthsync.refresh`
5. In `Config.swift`, set `supabasePublishableKey` to the project's **publishable** key
   (Supabase → Project Settings → API Keys). Never use the secret key in an app.
6. Run on your iPhone (HealthKit doesn't work in all simulators), sign in, tap
   *Connect Apple Health*, allow access.

Cost: a free Apple ID can install apps on your own iPhone for 7 days at a time, but
whether it can sign the HealthKit / Background Delivery capabilities depends on Apple's
current rules — check in Xcode. The Apple Developer Program (US$99/year) definitely can,
and is needed for TestFlight or the App Store. Nothing else here costs money.
