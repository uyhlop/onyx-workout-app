# Onyx — Six-Day Training

A mobile-first, offline-first workout tracker for a six-day Push/Pull/Legs program. It works fully offline with no account. Sign in (optional) to sync across devices, bring in Apple Health workouts, and connect ChatGPT or Claude to log and review training.

<p>
  <img src="docs/screenshots/01-today.png" width="200" alt="Today dashboard">
  <img src="docs/screenshots/02-workout-logging.png" width="200" alt="Logging sets with rest timer">
  <img src="docs/screenshots/08-progress.png" width="200" alt="Progress analytics">
  <img src="docs/screenshots/11-workout-light.png" width="200" alt="Light mode">
  <img src="docs/screenshots/13-health.png" width="200" alt="Health tab with imported Apple Health workouts (synthetic data)">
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

In **Progress → Cardio**, choose **Week**, **Month** or **Year** and tap the date to jump back, or step through adjacent periods. **Today** returns to the current period. The charts, records and session list follow the selection. Average running pace uses total time divided by distance for runs with both measurements and shows the change from the previous period when available. **Recent** covers the last 365 days. **All** includes the full history logged in Onyx or already imported into your account, including Strava exports.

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
npm run build && npx playwright test                       # 44 browser tests
ONYX_TEST_DATABASE_URL=postgresql://… npx playwright test -c playwright.unit.config.ts
                                                           # 37 unit, database and API tests
BASE_URL=https://workout-app-iota-six-71.vercel.app npx playwright test   # against a deployment
```

- **Browser (44):** layout at 6 widths in both themes, the full workout flow, rest timer, persistence and backups, offline PWA, and every tab, including Health. Also auth links: expired and missing codes, opening in another browser, tokens removed from the URL, and email links working inside the installed app. Any console error fails a test.
- **Database (10)** on Postgres 16 with the real migrations: import and validation (missing values stay null), cross-source dedupe, replay, user isolation through RLS, privilege boundaries, time-zone weekly totals, deletion and rate limits.
- **API (14):** the OAuth flow as ChatGPT runs it (CIMD, PKCE, `iss`, resource) and dynamic client registration. Also single-use codes, refresh rotation with reuse detection, revocation, scopes, open-redirect and SSRF guards, all 10 MCP tools, the iOS import endpoint (idempotency, revoked devices, CORS) and consent rate limits.
- **Unit (13):** sync merge, plain-text logging, auth redirects, and the Apple Health export reader (units, chunking, zip, a 40 MB file).

All test data is synthetic (`tests/fixtures/`).

## Deploy

Two free Vercel projects plus a free Supabase project. Setup, config and the
assistant connector are described in **[docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)**.

- App (this folder): https://workout-app-iota-six-71.vercel.app
- API (`server/`): https://onyx-api-sigma.vercel.app (MCP endpoint `/mcp`)
- iOS companion source: [`ios/`](ios/README.md) (not compiled yet)

### Release notes

Every merged pull request ships as an app update. Before merging, add an entry to
the top of [`public/releases.json`](public/releases.json) (or extend the top one):
a new version, the date, a one-line title, short plain bullets under New /
Improved / Fixed, and the PR numbers. Installed apps fetch this file to show
"Update ready" with the notes, then "What's new" once after updating; Settings →
What's new lists every release.

## Known limitations

- **Apple Health needs the iOS companion for automatic sync.** Websites can't read HealthKit. Until you build `ios/` in Xcode, use **Health → Import** with the Health app's export.zip, or paste from ChatGPT. The companion source hasn't been compiled or run.
- **Email on Supabase's free tier:** the built-in mailer sends about 2 emails an hour and only to team members of the Supabase organization. To let other people sign up, or to customise emails, add free custom SMTP (for example Resend) in Supabase → Auth → SMTP.
- **ChatGPT connectors:** OpenAI limits custom MCP connectors to certain plans and workspaces, and these rules change. The connector is tested with a standards-compliant client, but not inside ChatGPT itself. See docs/INTEGRATIONS.md.
- **iOS storage:** in a Safari tab (not installed), Safari may clear site data after weeks away. Installing to the Home Screen or signing in avoids losing it.
- **Background alerts:** iPhone can't play the rest-end sound or vibrate while the app is closed or locked. The timer is still correct when you come back.
- **Estimates:** e1RM (Epley) and manual-entry calories (MET) are estimates. Imported health data is stored exactly as measured, never estimated.
- Pull-ups and other bodyweight lifts log *added* load.

## License

Copyright © 2026 uyhlop. All rights reserved.

This code is public so it can be read, but it is **not open source**. You may
not copy, modify, distribute, host or reuse any part of it, including the Onyx
name and design, without written permission. See [LICENSE](LICENSE) for the
full terms. Third-party packages keep their own licenses.
