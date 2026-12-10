# Onyx — feature gap analysis (Phase 0)

## Inputs and how they were used

1. **Deep-research report from the owner, 2026-12-10.** Used for competitor feature documentation (Hevy, Strong, Fitbod, JEFIT, Boostcamp, Alpha Progression, Strava, Nike Training Club, Ladder) and for its behaviour-change findings. Self-monitoring, goal setting and feedback have the most consistent support. Effects of gamification are small. Evidence for social features is uncertain.
   - Two caveats. The report's statements about Onyx itself describe a different App Store product; see the identity note in `ONYX_CURRENT_STATE_AUDIT.md`. The report also quotes user counts reported by the vendors, such as Hevy at 18M and Strava at 250M. These are **company claims about popularity, not evidence that any particular feature is valued**. They were not used for scoring.
2. **Strava developer docs, read directly** (developers.strava.com: authentication, webhooks, rate limits, getting started, reference; strava.com/legal/api). Facts used here:
   - OAuth access tokens last 6 hours. Refresh tokens **rotate** on every refresh, and the old one is invalidated immediately.
   - `activity:read_all` is needed to see "Only You" activities.
   - Webhooks: a single subscription per app. Strava sends `hub.challenge` for validation, expects an acknowledgement within 2 s, retries up to 3 times, and sends `authorized:"false"` on deauthorization. **Webhook POSTs are not signed.**
   - Rate limits are per application: 200 requests per 15 min and 2,000 per day overall; reads are 100 per 15 min and 1,000 per day.
   - New apps start in single-player mode (only the owner's account can connect). A self-serve upgrade allows 10 athletes; more requires Strava review.
   - **"A Strava subscription is a prerequisite for creating an app."** No price is stated on that page.
   - The API Agreement says data from a user may be shown only to that user.
   - Not confirmed: AI-use rules and deletion deadlines. They are in the API Policy, which wasn't fetched in full. Onyx sends no Strava data to any AI or MCP tool, so the AI rules don't constrain this design.
3. **Web searches to fill the brief's list.** Runna: App Store and Play listings (plans adapt; syncs with Strava, Garmin and Apple Watch; pace targets). Liftin': App Store listing (iPhone and Watch logging, automatic rest, Health integration). Apple Fitness and Garmin Connect weren't researched separately in this pass, so no specific claims are made about them.

Columns: **Competitor** = where the capability is *documented*, which is not proof that users want it. **Onyx status** comes from the audit.

## Scoring

The score runs from 0 to 100 and is built from six criteria, each rated 0–10:

| Criterion | Symbol | Weight |
|---|---|---|
| User value | V | 30% |
| Frequency of use | F | 20% |
| Effect on the workout experience | W | 15% |
| Long-term usefulness | L | 15% |
| Simplicity | S | 10% |
| Maintenance cost (10 = cheapest) | M | 10% |

Score = 3V + 2F + 1.5W + 1.5L + S + M.

The scores are my product judgement. There is no Onyx usage data.

Thresholds:
- 85 or more: high priority.
- 70–84: implement only when justified.
- 50–69: defer.
- Below 50: reject.

Items the brief explicitly requires are built in their **smallest form** even when they score below 70. They are marked *brief*.

## Analysis

| Feature | Competitor (documented) | Onyx status | User value | Complexity | Maintenance cost | Score (V F W L S M) | Decision |
|---|---|---|---|---|---|---|---|
| Fast set logging, previous values, one-tap reuse | Hevy, Strong, Liftin' | Full | High | — | — | — | **Keep** |
| Deterministic progression suggestion, applied only on tap | JEFIT, Boostcamp, Alpha Progression | Full (`recommend`) | High | — | — | — | **Keep** |
| PR detection, records, e1RM | Hevy, Strong | Full | High | — | — | — | **Keep** (label e1RM as an estimate) |
| Rest timer (automatic, per exercise) | Hevy, Strong, Liftin' | Full | High | — | — | — | **Keep** |
| Warm-up and drop sets | Hevy, Strong, Alpha | Full | Med | — | — | — | **Keep** |
| Resume an active workout after refresh or close | Report's backlog item | Full (persisted `active`) | High | — | — | — | **Keep** (more tests added) |
| Edit a completed workout | Hevy, Strong | Missing | High | Low | Low | 82 (9 7 7 9 8 9) | **Implement**. Justified: without it the only fix for a typo is deleting the whole session, which corrupts records. |
| Start an empty or freestyle workout | Hevy, Strong | Missing | High | Very low | Very low | 84 (8 7 9 8 10 10) | **Implement**. Justified: unblocks unplanned sessions. |
| Workout-level notes UI | Hevy (3-level notes), Strong | Partial (stored, no UI) | Med | Very low | Very low | 70 (6 6 6 7 10 10) | **Improve existing implementation**. Bug fix: the field already exists. |
| Exercise history (past sessions per exercise) | Hevy, Strong | Partial (records only) | High | Low | Low | 77 (8 6 7 9 8 9) | **Improve existing implementation** (info sheet) |
| Duration- and distance-based sets | Hevy, Strong, JEFIT | Missing | Med | Med | Med | 72 (8 5 8 8 7 7) | **Implement** (*brief*). One optional field per set, with tracking chosen per exercise. |
| Supersets | Hevy, Strong, JEFIT, Alpha | Missing | Med | Med | Med | 70 (7 6 8 8 6 7) | **Implement** (*brief*). Linked within a session; rest only after the last exercise in the group. |
| RPE | Strong, Boostcamp | RIR exists | Low–Med | Very low | Very low | 62 (5 6 5 6 9 9) | **Consolidate** (*brief*): a display preference mapped onto RIR (RPE = 10 − RIR). No new stored field. |
| Failure / AMRAP set type | Hevy | RIR 0 = failure | Low | Low | Low | 50 (4 4 4 5 8 8) | **Reject**: duplicates RIR 0 |
| Edit logged cardio and activities | Strava, Garmin | Missing (delete only) | Med | Low | Low | 71 (8 5 5 8 8 9) | **Implement** |
| One central distance unit (mi/km) | Strava, Runna | Partial (inferred from lb/kg; Health hard-codes mi) | Med | Very low | Very low | 78 (7 8 6 9 9 9) | **Improve existing implementation** |
| Cardio fields: treadmill/outdoor, elliptical, avg/max HR, elevation | Strava, Garmin | Partial | Med | Low | Low | 66 (6 6 5 8 8 8) | **Improve existing implementation** (*brief* metrics list) |
| Unified running analytics: weekly and monthly distance, pace trend, longest run, best pace by distance band, HR trend | Strava, Runna | Partial / Redundant (imported workouts only, in the Health tab) | High | Med | Med | 75 (9 7 5 9 6 7) | **Consolidate**. One view over local entries and imported workouts, with cross-source de-duplication. |
| Strava automatic sync (OAuth, webhook, incremental, token refresh, disconnect) | Runna, Garmin, most trackers | Missing | High for Strava users | High | High | 67 (9 8 4 8 3 3) | **Implement, dormant** (*brief*). Built and tested with mocks. It stays off until the owner registers a Strava API app, which needs a **paid Strava subscription**. That is the owner's decision. Onyx itself adds no cost. |
| Navigation: 6 tabs → 5 | — | Partial | Med | Low | Low | 76 (7 10 5 8 7 8) | **Consolidate**. Cardio analytics move to Progress. Health becomes "Connections" under Settings. |
| Weekly goal ring + week strip | Report P0, Strava | Full | High | — | — | — | **Keep** |
| Muscle set volume | Hevy, JEFIT | Full (Progress → muscle sets) | Med | — | — | — | **Keep** |
| CSV / JSON export | Strong, Alpha | Full | Med | — | — | — | **Keep** (new fields added) |
| Template duplication ("copy day") | Hevy, Strong | Missing (swap days exists) | Low | Low | Low | 52 (5 3 3 6 8 8) | **Defer** |
| Plate and warm-up calculator | Strong | Warm-ups auto-filled | Low–Med | Low | Low | 61 (5 5 7 6 8 9) | **Defer** |
| Unilateral L/R tracking | Hevy requests (anecdotal) | Missing | Low | Med | Med | 51 (5 4 5 6 5 6) | **Defer** |
| Workout reminders (push) | Report P0, Liftin' | Missing | Med | High (web push needs a server, VAPID keys and iOS installation) | High | 55 | **Defer** |
| Live Activities, Watch app, widgets | Hevy, Liftin', Alpha | N/A (PWA) | High for iOS users | Very high (native app) | Very high | 44 | **Reject**: heavy infrastructure; not possible from a PWA |
| HealthKit read/write from the web app | — | Impossible in a browser | — | — | — | — | **Reject**. The export import and the iOS companion source remain the honest routes. |
| Adaptive or AI workout generator | Fitbod, JEFIT Elite | Missing | Med | Very high | Very high | 38 | **Reject**: excluded (no LLM, opaque) |
| Program library or marketplace | Boostcamp, NTC | Missing | Low | High | High | 35 | **Reject**: excluded |
| Social feed, followers, challenges, leaderboards | Hevy, Strava | Missing | — | — | — | — | **Reject**: excluded by the brief |
| Points, badges, complex gamification | JEFIT | Missing | Low | Med | Med | 40 | **Reject**: small effects in the evidence; excluded |
| Full calorie counting / food database | — | Light calorie card only | — | — | — | — | **Reject** expansion: excluded |

## Score check

No candidate reaches 85. Onyx already has the highest-value core: a fast logger, previous values, progression suggestions and PRs.

Everything implemented sits in the 70–84 band with a stated justification, or is required by the brief and built in its smallest form. That fits the brief's anti-bloat rule: the gaps are refinements around the logger, not new product areas.
