# Onyx — security audit (optimization branch)

Scope: everything on `claude/onyx-optimization` as of this document. That means
the PWA, the API (`server/`), and migrations 1–6. The checks below were
re-verified for this pass; they were not taken on trust from PR #1.

## Summary

| Area | Result |
|---|---|
| Secrets in the browser bundle | None. `out/` was searched for service keys, client secrets and token-key names. The only match is supabase-js's own key-prefix check. |
| Secrets or health data in git | None. No `.env` files are tracked. All fixtures are synthetic. |
| Row-level security | On for every table. User tables allow own rows only. Token tables have no policies (service role only). Tested. |
| Cross-user access | Tested for workouts, metrics, connections, OAuth tokens and Strava |
| Auth callback | Production redirect allow-list unchanged from PR #1; tested (`unit/authRedirect`, `auth.spec`) |
| Input validation | API and SQL, as in PR #1. Strava data passes the same `onyx_workout_error` checks as any import. |
| Idempotency | Imports keyed by idempotency key and external id. Webhook retries replay safely. Tested. |
| Token storage | OAuth tokens are stored as SHA-256 hashes (PR #1). Strava tokens are AES-256-GCM encrypted, with the key only in the API's environment. |
| Logging | No request bodies, tokens or health values are logged. Strava failures log only the error class. |

No high or medium findings remain open. Low and informational items are listed
at the end.

## What changed on this branch, and how it was checked

### Client (local-first data)

- New fields (`durationSec`, `distanceM`, `group`, `indoor`, `avgHr`, `maxHr`,
  `elevationM`, `distanceUnit`, `effort`) are optional. `migrate()` fills
  defaults and never rewrites existing values. Tested in `unit/training`.
- `bo-ppl:cardio-cache` (localStorage) holds up to 35 days of the signed-in
  user's imported cardio, so Today can show the week offline. It is keyed by
  email and removed on sign-out (`sync.ts onSignedOut`).
  - *Informational:* anyone with access to the unlocked device can read it, which
    is the same exposure as the existing local workout data.
- The session editor and activity editor validate numbers (HR 25–250 with
  max ≥ avg; no negative amounts). A workout cannot be saved empty.

### Strava (server)

| Threat | Mitigation | Test |
|---|---|---|
| Client secret or tokens reaching the browser | Every Strava call is server-side. The browser receives only the consent URL and a status object, with no tokens. | `connect…` checks the stored values are encrypted. Status returning no token fields is checked by code review only. |
| Reading tokens through Supabase with a user JWT | `strava_accounts` and `used_nonces` have RLS on, no policies, and table privileges revoked from `anon` and `authenticated`. `onyx_strava_*` can be executed only by `service_role`. | `tokens are not readable by signed-in users` |
| Login CSRF or a forged OAuth state | State is HMAC-signed with its own derived key (it can't be swapped with consent-form state), bound to the user id, expires in 10 minutes, and is single-use (`onyx_consume_nonce`) | replayed and forged state → `strava=expired` |
| One Strava athlete linked to two Onyx users | `athlete_id` is unique; a second link is refused (`strava=taken`) | `cross-user…` |
| Forged webhook events (Strava doesn't sign them) | Every event is confirmed with Strava using the owner's token. Delete only if Strava returns 404. Deauthorize only if Strava rejects the tokens. Create and update import what Strava returns, not the event body. Events from other subscriptions are ignored. | forged delete, forged deauth, wrong subscription, unknown athlete |
| Webhook replay or retries | Idempotency key per event (`strava:evt:id:aspect:time`) | create sent twice → one row |
| Refresh-token race | Compare-and-set on the stored refresh token | Code review; the race itself is not tested |
| Lost or revoked grant | Refresh 400/401 → `needs_reauth`. The UI asks the user to reconnect. | `revoked refresh token…` |
| Webhook flooding | Per-IP limit of 120/min. Body capped at 10 KB. | Shares the existing limiter (tested in `server/api`) |
| Assistants (OAuth clients) using Strava routes | `/api/v1/strava*` needs a Supabase session (`via === "supabase"`) | `assistants…` |
| Abuse of the manual-sync button | 10 syncs per 15 minutes per user, on top of the API's 60/min | Code review |
| Open redirect in the callback | Fixed redirect to `ONYX_APP_URL` with an enumerated `strava=` outcome | `connect…` asserts the exact `Location` |
| Data deletion | Disconnect with "also delete" removes only `source = 'strava'` rows. `delete_my_health_data` forgets the tokens too. | `disconnect…` checks the Apple Health copy survives |

### Database (migration 6)

- Backward compatible: it widens two check constraints, adds tables, and adds
  `strava` to the import whitelist. It does not update or delete any existing row.
- The whitelist change patches the function text and fails loudly if the text
  changed. It is idempotent if run twice.
- Indexes:
  - `strava_accounts`: primary key on `user_id`, unique on `athlete_id` (used by
    webhook lookups).
  - Existing `workouts (user_id, started_at desc)` serves the cross-source duplicate
    check and the cardio queries.
  - Existing `(user_id, source, external_id)` unique index serves Strava upserts and
    deletes.

## Re-verified from PR #1

- The service key is used only in `server/` (`PostgrestDb`). The app uses only the
  publishable key.
- The auth redirect allow-list rejects foreign origins, backslashes and control
  characters (`unit/authRedirect`).
- RLS isolation for workouts, metrics, connections and runs (`db/workouts`). The API
  isolates per principal (`server/api`).
- OAuth 2.1: PKCE S256, single-use codes, refresh-reuse detection, resource
  binding (`server/api`).

## Open items (low or informational)

1. **Strava live behaviour is unverified.** The tests use a mocked Strava. In
   particular, the `/oauth/revoke` request shape (with `/oauth/deauthorize` as
   fallback) and Vercel `waitUntil` for webhook work need one live run (see
   `ONYX_INTEGRATION_SETUP.md` step 5). If `waitUntil` isn't available, events are
   processed before the response, which is still correct but may exceed Strava's
   2-second window. Strava then retries, and the retries are idempotent.
2. **"Delete my health data" can't revoke at Strava.** It runs in SQL, which
   can't call Strava. Onyx forgets the tokens and ignores later webhooks for
   that athlete. The user can remove Onyx at strava.com → My Apps, or use
   Disconnect first, which does revoke.
3. **`ONYX_TOKEN_KEY` rotation** isn't automated. Changing the key requires users
   to reconnect Strava. Tokens are in format `v1.` so a future key version can be
   added.
4. **Cardio cache on a shared device.** See the client section above. It is
   cleared on sign-out.
