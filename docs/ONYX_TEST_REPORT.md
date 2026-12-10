# Onyx — test report (optimization branch)

Run on 2026-12-10 against the final commit of `claude/onyx-optimization`.

| Suite | Command | Before this branch | After |
|---|---|---|---|
| Unit + DB + API (local Postgres 16) | `npx playwright test -c playwright.unit.config.ts` | 37/37 | **63/63 passed** |
| Browser e2e (Chromium, static build) | `npm run build && npx playwright test --trace off` | 44/44 | **54/54 passed** |
| Lint | `npm run lint` | clean | **clean** |
| Types (app + server) | `npx tsc --noEmit -p .` and `-p server` | clean | **clean** |

## Mocked vs live

| Kind | What it proves | Where |
|---|---|---|
| **Real database** | SQL functions, RLS, grants, constraints and migration 1–6 order, run against a fresh Postgres per file | `tests/db`, `tests/server` |
| **Mocked Supabase Auth** | The API's handling of a signed-in user. JWT lookup and password check are injected fakes. | `tests/server/*` |
| **Mocked Strava** | Onyx's side of OAuth, refresh rotation, sync, webhooks and disconnect. `FakeStrava` mimics documented behaviour; it is not Strava. | `tests/server/strava.spec.ts` (marked MOCKED at the top) |
| **Real browser, no backend** | All local-first features. Supabase requests are blocked or absent. | `tests/*.spec.ts` |
| **Live** | Nothing new on this branch was tested live. The production auth callback was verified live in PR #1. Strava needs the owner's app (see `ONYX_INTEGRATION_SETUP.md`). | — |

## Files

**Unit / DB / API (63)**

| File | Tests | Notes |
|---|---|---|
| `unit/authRedirect` | 3 | |
| `unit/cardio` | 6 | **new** |
| `unit/healthExport` | 5 | |
| `unit/merge` | 1 | |
| `unit/textlog` | 4 | |
| `unit/training` | 7 | **new** |
| `db/workouts` | 10 | |
| `server/api` | 14 | |
| `server/strava` | 13 | **new**, mocked Strava |

**Browser (54)**

| File | Tests | Notes |
|---|---|---|
| `auth` | 5 | |
| `calories` | 1 | |
| `cardio` | 2 | **new** |
| `data` | 5 | CSV columns updated |
| `health` | 1 | renamed to Connections |
| `layout` | 16 | +3 new-view checks at 320/390/1440 |
| `logging` | 5 | **new** |
| `program` | 6 | |
| `pwa` | 3 | |
| `textlog-ui` | 2 | |
| `timer` | 3 | |
| `workout` | 5 | |

## Critical scenarios from the brief

| Scenario | Covered by | Result |
|---|---|---|
| Refresh mid-workout | `logging`: empty workout → timed set + notes → **reload** → state intact. `workout` e2e: reload mid-session (existing). | Pass |
| Offline | The app is local-first. Browser suites run with Supabase blocked or unset. `pwa` covers the service worker and offline shell. | Pass |
| Resume an active workout | `logging` reload test; `workout` e2e "reopen" | Pass |
| Duplicate import | `db/workouts` (idempotency + ±90 s cross-source); `server/strava` (second sync stores nothing; the Strava copy of an Apple Health run is skipped; webhook retry replays) | Pass |
| Disconnect | `server/strava` disconnect (+ optional delete; Apple Health data kept); `server/api` assistant revoke | Pass (mocked Strava) |
| Expired token | `server/strava`: access token expired → refresh, rotated token stored, old one unusable. Refresh rejected → `strava_reauth_required` and the UI flag. `server/api`: expired OAuth token. | Pass (mocked Strava) |
| Cross-user access | `db/workouts` (RLS); `server/api`; `server/strava` (athlete can't link to a second user; user B sees nothing; user JWT can't read token tables) | Pass |
| Production auth callback | `unit/authRedirect`, `auth` e2e; verified live in PR #1 | Pass |
| Edit a completed workout | `logging`: edit weight, add and delete sets → **reload** → persisted; records recompute | Pass |
| Switch units | `cardio`: mi → km changes Today, best pace (/km) and distances (10.46 km). `unit/training`: migration derives km for kg users. | Pass |

## Layout

The layout suite runs every tab at 320, 375, 390, 430, 768 and 1440 px in both
themes. New on this branch: Progress → Cardio, the session editor, the activity
editor and the superset logger at 320, 390 and 1440 px. It checks for
horizontal overflow, clipped text, 44 px touch targets, and nav overlap.

That check found one real bug, which is now fixed: in the session editor, the
start-time field pushed the Minutes field off-screen on every width up to 390 px
(`937d73f`).

## Performance

`scripts/perf.mjs` measures:
- initial JS for first load;
- median time to a usable Today screen over 5 cold loads at 4× CPU throttling.

The baseline commit and this branch were built and measured alternately, 4 runs
each, for 20 loads per side:

| Metric | Before (8ebcbf1) | After | Change |
|---|---|---|---|
| Initial JS files | 8 | 8 | — |
| Initial JS raw | 697.1 KB | 695.6 KB | −1.5 KB |
| Initial JS gzip | 208.4 KB | 208.4 KB | 0 |
| All static JS raw / gzip | 1,079,028 / 314,389 B | 1,119,840 / 334,756 B | +40.8 KB / +20.4 KB, all in lazy chunks |
| Time to usable Today, median of 20 loads | 496.5 ms | 503 ms | +6.5 ms (within run-to-run noise of ±50 ms) |

New code is loaded only when it's used:
- Cardio analytics (lazy in Progress);
- the Connections screen (lazy, moved out of the tab bar);
- the session editor (History's own chunk).

## Not covered

- **The Strava card in the browser.** It needs a signed-in Supabase session in the
  browser, which the e2e harness doesn't fake. Covered only by type-check, lint
  and the API tests behind it.
- **Strava against real Strava.** Needs the owner's paid Strava app.
- **iOS companion.** Unchanged on this branch; not built here (needs Xcode).
