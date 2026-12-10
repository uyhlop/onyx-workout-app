# Onyx — implementation plan

Branch: `claude/onyx-optimization`, based on `claude/onyx-production`. The work is a series of small commits. There is no push to `main` and no production deploy without the owner's approval.

## Principles

- Extend the existing local-first document. Do not add a second store or a parallel implementation.
- Schema changes are additive and optional (`field?:`). Old documents load unchanged, and `migrate()` fills in defaults. `SCHEMA_VERSION` stays at 1 because no stored field changes meaning; a backup made by the new version still restores in the old one, which simply ignores the unknown keys.
- Missing metrics stay `null`. Estimates are labelled as estimates.
- Each feature ships with its tests in the same commit.

## Phase 1–2: logging and progression

1. **Empty workout.**
   - Add `startEmptyWorkout()` in `actions.ts`.
   - Add an "Empty workout" button on Today.
   - The session gets `dayName: "Workout"`, today's weekday and no exercises.
2. **Workout notes.**
   - Add a textarea in `WorkoutView` that writes to the existing `Session.notes` field.
   - Show the notes in the History detail view.
3. **Edit completed workouts.**
   - Add `updateSession(id, fn)` in `actions.ts`.
   - The History session sheet gets an Edit mode covering weight, reps, time, distance, RIR and set kind; adding and removing sets; notes; start time; duration.
   - Records, PRs and charts are derived from the data, so they recompute automatically.
   - Sync: the session keeps its id, so the newer side wins on merge.
4. **Edit activities.**
   - `ActivitySheet` accepts an existing entry, prefills the form and replaces the entry by id.
5. **Duration and distance sets.**
   - `ExerciseDef.tracking?: "reps" | "time" | "distance"`, defaulting to reps.
   - `SetEntry.durationSec?` and `SetEntry.distanceM?` are added as optional fields.
   - SetRow shows the matching input. `completeSet` validates according to the exercise's tracking.
   - Built-in timed exercises (planks and similar, if present in the library) get `tracking: "time"`. Custom exercises can choose.
   - Volume and e1RM ignore these sets, which is correct: there are no reps.
6. **Supersets.**
   - `SessionExercise.group?: string`.
   - The exercise menu gets "Superset with next exercise" and "Remove from superset".
   - Grouped cards share a labelled rail ("Superset A").
   - Auto-rest starts only after the last exercise in the group. Rest is the group's longest rest.
7. **RPE display.**
   - `Settings.effort?: "rir" | "rpe"`.
   - The strip and labels show RPE as 10 − RIR. Storage remains RIR.
8. **Exercise history.**
   - The info sheet lists the last 8 sessions of the exercise: date, best set, e1RM (marked "est.").

## Phase 3: cardio, units, Strava

1. **Distance unit.**
   - `Settings.distanceUnit?: "mi" | "km"`. Migration fills it from the weight unit.
   - A new `src/lib/units.ts` holds the conversions and formatters (metres are canonical).
   - Health and cardio views use it.
2. **Cardio fields.**
   - `CardioType` adds `elliptical`.
   - `CardioEntry` adds `indoor?` (treadmill), `avgHr?`, `maxHr?` and `elevationM?`, all optional and null when absent.
3. **Unified cardio analytics** (`src/lib/cardio.ts`, pure and unit-tested).
   - Normalise local `CardioEntry` records and imported `workouts` into one record shape.
   - De-duplicate when the type matches and the start times are within 5 minutes; imported data wins because it was measured.
   - Compute weekly and monthly distance, pace trend, longest run, best average pace in distance bands (≥5K, ≥10K, ≥half), and the average heart-rate trend.
4. **Navigation.**
   - The tab bar goes from 6 tabs to 5: Today, Program, History, Progress, Settings.
   - Progress gets a Strength | Cardio switch. Cardio shows the unified analytics, and imported data appears when signed in.
   - Health becomes "Connections & imports", opened from Settings. The `#health` route is kept for deep links.
5. **Strava** (server-side, dormant until configured).
   - **Migration 6:** add `strava` to the source and connection-kind checks; create the `strava_accounts` table (service role only, tokens AES-GCM encrypted with `ONYX_TOKEN_KEY`) and `used_nonces` for single-use OAuth state; add `onyx_*` functions. (As built; the draft names were `provider_tokens` and `oauth_states`.)
   - **Endpoints:**
     - `POST /api/v1/strava/authorize`, signed-in user. Returns the Strava URL with a single-use state.
     - `GET /strava/callback` (public, outside `/api/v1`, because Strava redirects the browser there). Exchanges the code, stores encrypted tokens, redirects back to the app.
     - `POST /api/v1/strava/sync`. Incremental: from the last activity start minus 1 day, with a 90-day lookback the first time.
     - `DELETE /api/v1/strava`. Revokes at Strava, deletes tokens, and optionally deletes imported activities.
     - `GET` and `POST /strava/webhook` (public). Validation challenge plus events.
   - **Behaviour:**
     - Refresh the token when it is within 5 minutes of expiry, and store the rotated refresh token.
     - Upsert through the existing `onyx_import_workouts`, using `external_id` = the Strava activity id.
     - Webhook delete events are confirmed by fetching the activity before anything is deleted, because webhook POSTs are unsigned.
     - Deauthorize events delete the stored tokens.
   - **Tests:** mocked Strava HTTP covers token exchange, refresh rotation, expired token, duplicate import, deauthorization, webhook validation, forged delete, and cross-user isolation.
   - **Not done without the owner:** registering the Strava app (needs a Strava subscription), setting the secrets and creating the webhook subscription. The steps are in `ONYX_INTEGRATION_SETUP.md`.

## Phase 4–5: analytics, UX, performance, hardening

- **Today:** add one compact cardio line ("This week: 12.4 mi · 3 runs") under the week card.
- **Performance:** lazy-load the Connections/Health screen and the export parser (`healthExport.ts`) so the initial bundle does not grow. Re-run `scripts/perf.mjs` and compare with the baseline.
- **Docs:** security audit, test report, changelog and integration setup.
- **PR:** push the branch and open a draft PR with base `claude/onyx-production`.
