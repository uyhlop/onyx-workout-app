# Onyx — integration setup

This covers what the owner has to configure. Account, Apple Health and assistant
(MCP) setup are unchanged; see `docs/INTEGRATIONS.md`.

| Integration | State on this branch | Needs the owner? |
|---|---|---|
| Supabase sign-in + sync | Live (PR #1) | No |
| Apple Health export import (web) | Live | No |
| Apple Health automatic sync | Needs the iOS companion (`ios/`) built and installed from Xcode | Yes: Apple developer account |
| ChatGPT / Claude connector (MCP) | Live | No |
| **Strava** | **Built and tested against a mocked Strava. Off until configured.** | **Yes: see below** |

Apple Health is not connected from the website and never shows as connected
there: browsers cannot read HealthKit. The Connections screen states this.

## Strava

### Before you start: a paid Strava subscription is required

Strava's developer docs (checked 2026-12-10) say: *"A Strava subscription is a
prerequisite for creating an app."* Without one, you can't create the API app,
and Onyx's Strava code stays off. Nothing in Onyx breaks without it.

Other Strava limits that apply to a personal app:

- **Athletes.** A new app is in single-player mode: only the owner's Strava account
  can connect. A self-serve upgrade raises that to 10 athletes. More than 10
  requires Strava's review.
- **Rate limits** (per app): 200 requests per 15 minutes and 2,000 a day; reads
  are 100 per 15 minutes and 1,000 a day. Onyx's sync uses at most 4 list calls
  per manual sync and 1 to 2 calls per webhook event.
- **Who sees the data.** Strava data may only be shown to the athlete it belongs
  to. Onyx shows it only to its owner, enforced by RLS.

### 1. Create the Strava API app

At strava.com → Settings → My API Application:

- **Authorization Callback Domain:** the API's host, without a scheme. For the
  current deployment that's `onyx-api-sigma.vercel.app`.
- Note the **Client ID** and **Client Secret**.

### 2. Set the API's environment variables

Set these on the **API** Vercel project (`server/`), as *Sensitive* variables.
Never set them on the app project, and never with a `NEXT_PUBLIC_` prefix.

| Variable | Value |
|---|---|
| `STRAVA_CLIENT_ID` | from step 1 |
| `STRAVA_CLIENT_SECRET` | from step 1 |
| `STRAVA_VERIFY_TOKEN` | any random string (used once, when the webhook is created) |
| `ONYX_TOKEN_KEY` | a random string of at least 32 characters, e.g. `openssl rand -base64 48`. It encrypts the stored Strava tokens. If it is lost, users must reconnect Strava. |
| `STRAVA_SUBSCRIPTION_ID` | optional; set after step 4 |

Redeploy the API. Then `GET /api/v1/strava` returns `{"enabled": true, …}` for a
signed-in user, and a Strava card appears on Settings → Connections & imports.

### 3. Apply migration 6

Apply `supabase/migrations/20261210000006_strava.sql`. It is backward compatible:
it widens two check constraints, adds `strava` to the import whitelist, and adds
two service-role-only tables. With the Supabase GitHub integration this happens
automatically when the branch is merged to `main`.

### 4. Create the webhook subscription (once per app)

```sh
curl -X POST https://www.strava.com/api/v3/push_subscriptions \
  -F client_id=$STRAVA_CLIENT_ID \
  -F client_secret=$STRAVA_CLIENT_SECRET \
  -F callback_url=https://onyx-api-sigma.vercel.app/strava/webhook \
  -F verify_token=$STRAVA_VERIFY_TOKEN
```

Strava calls `GET /strava/webhook` to validate the URL, and Onyx echoes the
challenge. The response contains an `id`. Set it as `STRAVA_SUBSCRIPTION_ID` and
redeploy, so events for any other subscription are ignored.

### 5. Connect and check

1. In Onyx, open Settings → Connections & imports → **Connect Strava**.
2. Approve on Strava. Onyx asks only for `activity:read_all`, read-only.
3. You return to Connections. Onyx imports the last 90 days.
4. Record a short activity on Strava. It should appear in Progress → Cardio
   within a minute (via the webhook).
5. Disconnect from Onyx and confirm the app disappears from strava.com →
   Settings → My Apps.

Until these steps have been done with a real Strava app, the Strava integration
counts as **untested live**. Only the mocked tests in
`tests/server/strava.spec.ts` have run.

### How it behaves

| Situation | What Onyx does |
|---|---|
| First connect | Imports the last 90 days of activities |
| Later syncs | Asks only for activities after the newest one imported, minus 1 day (to pick up late edits) |
| Same workout already in Apple Health | Skipped as a duplicate (same type, start and end within 90 s) |
| Activity edited on Strava | Webhook → Onyx re-reads the activity from Strava → updates it |
| Activity deleted on Strava | Webhook → Onyx confirms it is gone from Strava → deletes it |
| Forged webhook event | Ignored. Strava doesn't sign webhooks, so Onyx confirms every event with Strava using the user's own token. |
| Access token expired (6 h) | Refreshed automatically. The rotated refresh token is stored at once. |
| User revoked Onyx on strava.com | Webhook → Onyx confirms the tokens no longer work → forgets them. Imported workouts are kept. |
| Refresh rejected | The card shows "Strava access ended. Reconnect". Nothing else breaks. |
| Strava rate limit | Sync answers "Strava is busy. Try again in 15 minutes." |
| Disconnect in Onyx | Revokes the grant at Strava (best effort), forgets the tokens, and optionally deletes the imported workouts |
| "Delete my health data" | Also forgets the Strava tokens |

Strava fields that aren't present are stored as null. Pace is derived from moving
time and distance and marked as derived. Calories come only from Strava's own
`calories` field; ride kilojoules are not converted.
