# Onyx — Six-Day Training

A mobile-first, offline-first workout tracker for a six-day Push/Pull/Legs program. Built to be opened at the gym every day, used one-handed, and kept forever with no account, subscription or server.

<p>
  <img src="docs/screenshots/01-today.png" width="200" alt="Today dashboard">
  <img src="docs/screenshots/02-workout-logging.png" width="200" alt="Logging sets with rest timer">
  <img src="docs/screenshots/08-progress.png" width="200" alt="Progress analytics">
  <img src="docs/screenshots/11-workout-light.png" width="200" alt="Light mode">
</p>

All screenshots are in [`docs/screenshots/`](docs/screenshots). They were captured at iPhone size (390×844 @2x) with sample history.

## Features

**Training**
- The full six-day PPL program (Push A/B, Pull A/B, Legs A/B), with Sunday as a recovery day that has a checklist (walk, mobility, stretching, hydration, sleep, protein).
- Everything is customizable: training days (swap weekdays, or turn any day into a rest day), exercises (add, remove, replace, reorder), sets, rep ranges, rest times and warm-up sets. You can also create your own exercises.
- A reduced-volume mode cuts about one-third of working sets. You can make it the default or turn it on for a single session. It is also suggested automatically when your recovery check-in is poor.

**Logging (never leaves the workout screen)**
- Each set is one compact row: `Set | Previous | Weight | Reps | ✓`. Weight uses the decimal keypad and reps use the numeric keypad.
- Supports warm-up, working and drop sets, plus RIR (reps in reserve). After each working set you get a one-tap RIR strip.
- Notes work at two levels: notes for today's session, and persistent notes per exercise (for example, seat settings).
- You can add or remove sets, add or remove exercises, reorder exercises, and substitute an exercise from its alternatives filtered by your gym's equipment.
- Undo works two ways: the toast's **Undo** button, or tapping ✓ again.
- Starting a session pre-fills working weights from your last time. Warm-ups are pre-filled at 50% and 75%. Tap the "previous" value to copy it into the set.

**Rest timer**
- Starts automatically after working and drop sets. Defaults: heavy compound 2:30, moderate compound 1:45, isolation 1:15 (all adjustable).
- Floating bar with pause/resume, ±15 s and skip. When rest ends you get a beep and vibration (where supported) and an optional notification.
- The countdown is computed from **timestamps**, so it stays correct after locking the phone, switching apps, or restarting the app.

**Progressive overload (double progression)**
- Once every prescribed working set reaches the top of the rep range with RIR ≥ 1 (when RIR is logged), the next session suggests a small increase. Increments are configurable: 5 lb upper / 10 lb lower by default.
- A suggestion is **only ever applied by tapping "Use …"**. Recorded weights never change by themselves.
- Tracks personal records (heaviest set, estimated 1RM using Epley, most reps), volume, frequency and trends.

**Exercise library** — 63 exercises. Each one has primary and secondary muscles, equipment, step-by-step instructions, common mistakes, recommended rest, safety notes and alternatives. Search and filter by muscle group and equipment, including a "My gym" filter with Commercial (e.g. Crunch Fitness), Home and Custom profiles.

**Dashboard** — Shows today's workout, estimated duration, muscles trained, weekly completion ring, sessions done, streak and a weekly calendar. Analytics live on their own tab so they don't get in the way before you start.

**Progress** — Charts for strength progression per exercise (e1RM), weekly volume, sets per muscle group, workout duration, consistency calendar, monthly frequency and personal records. Filters: 7D, 30D, 90D and All. Every number comes from data you logged. With no data, the screen shows an honest empty state.

**Cardio and recovery** — Log running, cycling, StairMaster, walking and rowing (duration, distance, intensity, calories) plus sauna sessions and recovery check-ins (sleep, soreness, perceived recovery). Calories are estimated from MET values when you set a body weight. Rule-based recovery advice uses your check-in and recent training volume.

**Data**
- Auto-saves on every change. Writes are flushed when the page is hidden or closed, and a rolling previous copy is kept for crash recovery.
- JSON backup and restore (validated and migrated), CSV export of workouts and of cardio/recovery.
- Versioned schema (`schemaVersion`) with a migration chain in `src/lib/storage.ts`.
- Every destructive action asks for confirmation.

## Install on iPhone

1. Open the deployed URL in **Safari**.
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Launch **Onyx** from the Home Screen. It runs full-screen (respecting the notch and Dynamic Island) and works offline from the first launch.

On Android/Chrome, use **⋮ → Install app**.

## Tech stack

- **Next.js 16** (App Router), **TypeScript**, **Tailwind CSS v4**, **lucide-react**
- **Static export** (`output: "export"`): the app is a single client-rendered page, so it has no server and no API.
- **localStorage** persistence through a tiny external store (`useSyncExternalStore`)
- **Service worker** (`scripts/generate-sw.mjs`), generated before each build with a unique version. At install it caches the app shell, the icons, the manifest and every hashed asset the page references, and serves them cache-first, so launching at the gym never waits on the network. New deploys install a new versioned cache, and the app shows an **Update** prompt.
- Charts are hand-written SVG (no chart library), with tap-for-details and screen-reader data tables.

```
src/
  app/            layout (meta, safe areas, theme bootstrap), page, manifest
  components/     App shell + nav, RestTimer, Workout logger, Library, ActivityLog, charts, ui primitives
    screens/      Today, Program, History, Progress, Settings
  lib/
    types.ts      versioned data model
    storage.ts    load/save, migrations, validation
    store.ts      external store + autosave/flush
    training.ts   session building, previous performance, double progression, PRs, streaks
    actions.ts    workout mutations
    timer.ts      timestamp-based rest timer
    exercises.ts  exercise library
    program.ts    default six-day program
    recovery.ts   calorie estimates, recovery advice
    export.ts     CSV export
scripts/          service worker + icon generators, static server, screenshot capture
tests/            Playwright end-to-end suite
```

## Run locally

```bash
npm install
npm run build      # next build + service worker generation → out/
npm start          # serves out/ on http://localhost:3000
npm run dev        # development server (the service worker is disabled in dev)
```

## Tests

```bash
npm run build && npx playwright test
# against a deployment:
BASE_URL=https://workout-app-iota-six-71.vercel.app npx playwright test
```

There are **34 Playwright tests**, all passing (see [`docs/test-results.txt`](docs/test-results.txt)):

- **Layout:** widths 320, 375, 390, 430, 768 and 1440 px in dark and light mode. Every tab plus the workout logger is checked for no horizontal overflow, no clipped text, no 44 px touch-target violations, and the bottom nav never covering content.
- **Full workout:** start → log all 23 sets → RIR → undo (toast and re-tap) → drop set → delete set → notes → finish → summary → history → reload → next week. Checks that weights are pre-filled, previous values are shown, and the increase suggestion is applied only when tapped.
- **Input handling:** substitution, input validation, discard confirmation, reduced volume.
- **Rest timer:** countdown, pause/resume, ±15 s, skip; accuracy with JS frozen while the wall clock advances (simulated screen lock); survives a reload; vibration fires once; auto-dismisses; warm-ups don't start it.
- **Persistence:** reload, closing the tab, uncommitted values. Backup export, delete with confirmation, restore, and CSV content. Invalid and newer-schema backups are rejected, and legacy data is migrated.
- **PWA:** manifest, icons and iOS meta tags; no broken links or precache URLs; **fully offline** reload, logging and reopening with the service worker active.
- **Customization and other screens:** program editing, the exercise library with equipment filtering, recovery day, cardio calorie estimate, check-in advice, and analytics range filters plus the empty state.
- Every test fails on any console error.

## Deploy to Vercel (free)

There are no environment variables, databases or paid services. `vercel.json` sets no-cache headers for `sw.js` and the manifest. `vercel build` was verified locally: it produces the static output, including `sw.js`.

**Option A — CLI**
```bash
npm i -g vercel
vercel login
vercel --prod          # from this folder; accept the detected Next.js settings
```

**Option B — Git**
Push this folder to a GitHub repository. Then go to vercel.com → **Add New… → Project**, import the repository, keep the defaults (framework Next.js, build command `npm run build`), and click **Deploy**.

**Live:** https://workout-app-iota-six-71.vercel.app

Open the resulting `https://<project>.vercel.app` on your phone and follow the iPhone install steps above. HTTPS (which Vercel provides) is required for the service worker.

## Known limitations

- **No cross-device sync.** Data lives only in this browser on this device. Use **Settings → Export backup** regularly, and import it to move to a new phone.
- **iOS storage:** if you only use it in a Safari tab (not installed), Safari may clear site data after weeks of not visiting. Installing to the Home Screen avoids that. Clearing Safari website data or deleting the Home Screen app also deletes your history, so keep backups.
- **Background alerts:** browsers suspend web apps in the background. On iPhone, the rest-end sound and vibration can't fire while the app is closed or the screen is locked (iOS Safari has no Vibration API). The timer is always correct when you return. Notifications are best-effort on Android and in installed iOS 16.4+ apps, and are not guaranteed for an offline timer.
- **Haptics on iPhone** are limited to light taps on iOS 18+, through the native switch-control technique. Android uses the Vibration API.
- **No Apple Health or Google Fit integration.** An ordinary web app can't read them. Cardio entries are logged manually.
- **No exercise images.** No properly licensed illustration set is bundled, so the library relies on written instructions rather than fabricated or hot-linked images.
- **Estimates:** e1RM (Epley) and calories (MET) are estimates, not measurements. Recovery advice is general guidance, not medical advice.
- Pull-ups and other bodyweight lifts log *added* load. Record assisted-machine settings in the exercise notes.
