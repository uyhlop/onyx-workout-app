# Onyx accounts, Apple Health and assistant connectors

```
 iPhone companion (ios/)  ──HTTPS, Supabase session──┐
 Onyx PWA (this repo)     ──Supabase session─────────┤
 ChatGPT / Claude (MCP)   ──OAuth 2.1 access token───┤
                                                     ▼
                        Onyx API (server/, Vercel)  ──service key──▶  Supabase Postgres (RLS)
                                                                        └ Supabase Auth
```

- **Supabase** (free): auth plus Postgres. All tables have row-level security. Signed-in
  users can read their own rows directly. All writes go through validated SQL functions.
- **Onyx API** (free Vercel project, `server/`): the OAuth 2.1 authorization server,
  the MCP endpoint and the REST import endpoint. Only this server holds the service key.
- **Migrations:** `supabase/migrations/` (5 files), applied to the live project and
  recorded in `supabase_migrations.schema_migrations`.

## 1. Authentication (the localhost bug)

**Root cause.** The Supabase project's *Site URL* was still the default
`http://localhost:3000`, and the redirect allow-list was empty. Sign-up also sent no
`emailRedirectTo`, so every confirmation email linked to localhost. There was a second
bug: the service worker answered every page load with the cached home page, so an
`/auth/*` link could never run inside the installed app.

**Fix.**
- Supabase Auth config, set through the Management API:
  - Site URL `https://workout-app-iota-six-71.vercel.app`
  - Redirect allow-list (exact paths only): `/auth/callback` and `/auth/reset` on
    production, on `https://workout-app-*-uyhlops-projects.vercel.app` previews, and on
    `localhost:3000` / `localhost:4173`
  - Minimum password length 8; email confirmation on; password- and email-change
    notifications on
- The app sends an allow-listed `emailRedirectTo` (`src/lib/authRedirect.ts`) and uses
  PKCE.
- `/auth/callback` handles the PKCE code, `token_hash` and implicit links, plus errors
  (for example expired links).
  - Tokens are removed from the address bar immediately.
  - `?next=` only allows same-app paths (open-redirect protection).
  - If a link is opened in a different browser than the one that signed up, such as
    Safari versus the Home Screen app, it says the email is confirmed and asks the user
    to sign in.
- `/auth/reset` sets a new password. The sign-in sheet has *Forgot password?*, a
  *check your email* step and *Resend*.
- Sessions persist in local storage under `bo-ppl:auth` and refresh automatically.

Verified live: a real confirmation link lands on production and signs in, and a link with
a non-allow-listed `redirect_to` falls back to production.

**If you add a custom domain**, add `https://<domain>/auth/callback` and `/auth/reset`
under Supabase → Authentication → URL Configuration, and set `NEXT_PUBLIC_SITE_URL`.

## 2. Data model

`workouts` stores one row per session: source, source name, external id, type, start
and end (UTC, plus the original time zone), active duration, distance (mi), pace (s/mi,
with a `pace_derived` flag), average and max HR, active energy (kcal), elevation gain
(ft), cadence, HR zones and notes.
- **Missing values are null.** Pace is derived only from real distance and duration.
- **Dedupe:**
  - same source + external id → update;
  - same type with start and end within 90 s across sources → duplicate;
  - a repeated `Idempotency-Key` → the original result is replayed.

Other tables:
- `health_metrics`: VO₂ max and resting HR.
- `sync_connections`: an iPhone, the export importer or an assistant.
- `sync_runs`: counts and per-record errors; never the values themselves.
- `rate_limits`.
- `oauth_*`: clients, plus codes and tokens stored only as SHA-256 hashes.

## 3. Apple Health

| Path | Status |
| --- | --- |
| **iOS companion** (`ios/`): HealthKit, historical + incremental sync, background delivery, retries, revoke | Source written, **not compiled or run** (needs Xcode and an Apple developer account). The API it calls is tested. |
| **Health → Import export.zip** in the PWA (streams the file on-device) | Done, tested with synthetic exports (including a 40 MB file) and live |
| **Paste JSON from ChatGPT** (prompt provided in the app) | Done, tested live |
| **ChatGPT → `log_workout` / `import_workouts`** on the MCP connector | Done, tested with a standards-compliant client; not tested inside ChatGPT |

Only workouts are imported, plus VO₂ max and resting HR. Daily totals (steps, daily
active energy, Activity rings) are never treated as workouts. ChatGPT cannot write to
Apple Health, and Onyx doesn't try to.

## 4. Connecting ChatGPT or Claude (MCP)

Connector URL: **`https://onyx-api-sigma.vercel.app/mcp`**

**Tools:**
- `log_workout`, `import_workouts`
- `list_workouts`, `get_workout`, `update_workout`, `delete_workout`
- `get_weekly_summary`, `get_cardio_progress`, `get_training_history`, `get_sync_status`

**ChatGPT** (where your plan allows custom connectors):
1. Settings → Apps & Connectors → Advanced → turn on Developer mode (if shown).
2. Create a connector, paste the URL, and choose OAuth authentication.
3. ChatGPT opens the Onyx consent page. Sign in with your Onyx email and password, then
   choose *Allow*.
4. In a chat, enable the Onyx connector and say, for example, "log a 3.1 mile run this
   morning, 31 minutes".

**Claude:** Settings → Connectors → Add custom connector → paste the URL → Connect.

**How it authenticates:**
- OAuth 2.1 authorization code with PKCE S256.
- ChatGPT is identified by its Client ID Metadata Document
  (`https://chatgpt.com/oauth/client.json`, fetched and validated live). Other clients
  use dynamic registration.
- Tokens are bound to the `/mcp` resource, and `iss` is returned in the authorization
  response.
- Access tokens last 1 hour. Refresh tokens rotate, and reusing one revokes the whole
  grant.
- Disconnect anytime from Onyx → Health → Assistants.

**Platform limits (checked December 2026, may change):**
- OpenAI documents custom MCP connectors for some plans and workspaces only, and
  workspace admins can disable them.
- ChatGPT's Health integration is limited by region and plan, and OpenAI applies extra
  safeguards when Health data is shared with other connectors. Expect a confirmation.
- Onyx doesn't access ChatGPT's internal Health data, or bypass these rules.

**Fallback if connectors aren't available:** ask ChatGPT with the prompt from Health →
Import → *Copy prompt for ChatGPT*, then paste the JSON reply into the app.

## 5. Security

- RLS on every table.
  - Signed-in users can only read their own rows, and can update only `workouts.notes`
    and `sync_connections.revoked_at/label`.
  - `anon` has no access.
  - Service functions (`onyx_*`) can be executed only by `service_role`.
- The service key lives only in the API's Vercel environment, as a *secret* variable.
  The app ships only the publishable key.
- Input is validated twice: zod in the API, then SQL.
  - Timestamps need a UTC offset; ranges are checked; future workouts are rejected.
  - Error messages never echo the submitted values.
- Replay and duplicate protection:
  - Idempotency keys; single-use auth codes; refresh-token reuse detection.
  - Postgres-backed rate limits on sign-in, token, registration, MCP and API calls.
- Consent page: signed, expiring state; same-origin POST only; a strict CSP that
  includes `frame-ancestors 'none'`; `no-store`.
- The API never logs request bodies or tokens.
- No secrets or health data in git. All test fixtures are synthetic.
- User controls:
  - Health → Disconnect assistant.
  - Turn off iPhone sync.
  - *Delete my health data*: removes all imported data and revokes every assistant
    token.
  - Deleting the Supabase user cascades to everything.

## 6. Deploying from scratch

1. Create a free Supabase project. Apply `supabase/migrations/*` in order (SQL editor,
   `supabase db push`, or the Supabase GitHub integration). Then set the Auth URL
   configuration from section 1.
2. App (repo root, Vercel): set `NEXT_PUBLIC_ONYX_SUPABASE_URL`,
   `NEXT_PUBLIC_ONYX_SUPABASE_KEY` (publishable key), and optionally
   `NEXT_PUBLIC_ONYX_API_URL` and `NEXT_PUBLIC_SITE_URL`.
3. API (`server/` as its own Vercel project):
   - `ONYX_API_BASE_URL` (its own https URL)
   - `ONYX_APP_URL`
   - `ONYX_SUPABASE_URL`
   - `ONYX_SUPABASE_ANON_KEY` (publishable key)
   - `ONYX_SUPABASE_SERVICE_KEY` (secret key, stored as a *Secret* variable)

**Supabase GitHub integration (optional):**
1. Supabase → Project Settings → Integrations → GitHub → Authorize.
2. Pick `uyhlop/onyx-workout-app`, working directory `.`, production branch `main`.
3. Enable *Deploy to production*.

Migrations 1–5 are already recorded as applied, so they won't run twice.
