# Onyx — changelog

## Optimization pass (branch `claude/onyx-optimization`, 2026-12-10)

These changes improve the existing app rather than rebuild it. Nothing was
removed except the separate Health tab, which was folded into Progress and
Settings. The scoring behind each decision is in `ONYX_FEATURE_GAP_ANALYSIS.md`.

### New

- **Empty workout.** Start a session with no template from Today ("Empty
  workout") and add exercises as you go.
- **Timed and distance sets.** Planks log seconds. Custom exercises can record
  weight × reps, time, or distance. Longest hold and longest distance count as
  records.
- **Supersets.** Use "Superset with next exercise" in the exercise menu. Grouped
  cards are labelled Superset A, B…, and rest starts after the last exercise in
  the group, using the group's longest rest.
- **Edit completed workouts.** In History you can change the date, duration,
  weights, reps, time, distance, RIR/RPE and set type, add or delete sets, remove
  exercises, and edit notes. Records recompute.
- **Edit logged activities.** Cardio, sauna and check-ins can now be edited, not
  only deleted.
- **Exercise history.** The exercise info sheet lists the last 8 sessions with
  best set and est. 1RM.
- **Cardio analytics in Progress.** The Strength | Cardio switch shows one view
  over runs logged in Onyx and imported workouts, with duplicates merged:
  - weekly and monthly distance;
  - pace trend;
  - best whole-run average pace for 5K, 10K, half and marathon distances;
  - longest run;
  - heart-rate trend;
  - VO₂ max;
  - cardio minutes per week;
  - a recent list showing each entry's source.
- **Today cardio line.** "Cardio: 2 sessions · 54 min · 4 mi run", which links to
  the cardio view.
- **Strava** (off until configured; needs the owner's paid Strava app): connect,
  90-day backfill, incremental sync, webhooks, refresh, dedupe against Apple
  Health, and disconnect with optional deletion. See
  `ONYX_INTEGRATION_SETUP.md`.

### Improved

- **Distance unit setting** (mi/km), separate from the weight unit. kg users
  default to km. Used everywhere distance or pace is shown.
- **Effort scale setting** (RIR/RPE). RPE is shown as 10 − RIR; storage stays
  RIR, so history is unchanged.
- **Workout notes** can now be entered and are shown in History. The field
  existed but had no UI.
- **Cardio entries** gain elliptical, outdoor/treadmill (or indoor trainer),
  average and max HR, and climb. All are optional and stored as null when
  blank.
- **Navigation goes from 6 tabs to 5:** Today, Program, History, Progress,
  Settings.
  - Apple Health, imports and assistants moved to Settings → Connections &
    imports.
  - `#health` links still work.
- **CSV export** adds `seconds, distance_m, superset, workout_notes` (workouts)
  and `indoor, avg_hr, max_hr, elevation_m` (activities). The new columns are
  added at the end, so existing columns don't move.

### Fixed

- Pace on the Health screen was always shown per mile.
- History session volume had no unit.
- A timed hold could not be logged, because completing a set required reps.
- In the session editor, the start-time field pushed Minutes off-screen on phones
  (found by the new layout check before release).

### Database

- **Migration 6** (`20261210000006_strava.sql`), backward compatible:
  - adds the `strava` source and connection kind;
  - adds `strava_accounts` (encrypted tokens) and `used_nonces`, both
    service-role only;
  - adds `onyx_strava_*`, `onyx_consume_nonce` and `onyx_delete_source_workout`;
  - `delete_my_health_data` now also forgets Strava tokens.
- The local document stays at schema version 1. New fields are optional and
  `migrate()` fills defaults.

### Dependencies

None added.
