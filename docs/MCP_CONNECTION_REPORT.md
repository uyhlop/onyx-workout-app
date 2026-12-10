# Onyx MCP connection report

Date: 2026-12-10 · Endpoint: `https://onyx-api-sigma.vercel.app/mcp` · Branch: `claude/mcp-repair`

## 1. Summary

The MCP server worked at the protocol level. The production endpoint answered correctly before this repair: initialize, the 401 challenge and OAuth metadata were all fine. ChatGPT still could not stay connected to Onyx, for these reasons:

| # | Root cause | Evidence | Fix |
|---|---|---|---|
| 1 | **No Onyx account exists in production.** The consent page signs in with an Onyx (Supabase) email and password. `auth.users` in production has 0 rows, so sign-in cannot succeed. | Supabase query: 0 users, 0 OAuth codes, 0 OAuth tokens. | **User action:** create the account in the Onyx app (Settings → Sign in or create account) and confirm the email. |
| 2 | **Tokens expired after one hour and could not be refreshed.** Refresh tokens were only issued when the client asked for `offline_access`. MCP clients request the scopes in the 401 challenge (`onyx.read onyx.write`), so they never got one. | `onyx_oauth_exchange_code` nulled the refresh hash without `offline_access`. | Migration 7 always issues a rotating refresh token. Reuse revokes the token family; the user can disconnect in Settings. |
| 3 | **Strength data was missing from MCP.** Most of the user's training (strength sessions, sets, PRs, the weekly program) lives in `app_data`. Tools only exposed cardio/Health workouts. `get_training_history` claimed to return sets, reps and weight but returned counts. | Code review. | 6 new tools (see §4). The description was corrected. |
| 4 | Cardio logged in the app was invisible to `get_cardio_progress`. | Code review. | Now returned as `logged_in_onyx`. |
| 5 | There was no `Origin` validation (Streamable HTTP spec MUST). | Spec + code. | Allowlist on `/mcp`. Other origins get 403. |
| 6 | Protected-resource metadata advertised `offline_access`. The MCP spec says servers SHOULD NOT. | Spec. | Removed from PRM. It remains in the authorization-server metadata for clients that ask. |

**Reproducing the failure.** Vercel request logs cover the last 11 hours, which is the API's whole life. They show no request from ChatGPT's backend. All OAuth/MCP traffic came from my own tests. The only outside requests were an iPhone opening `/` and an iMessage link preview hitting `GET /mcp` (405). So a ChatGPT connection was either never attempted, or it stopped before reaching the server; ChatGPT's own UI is the place to check that. Older logs need Vercel Observability Plus (paid); I did not buy it.

The deploy matches the branch: production runs `main` at `ab40404`, which is the code that was audited.

## 2. Files modified

| File | Change |
|---|---|
| `supabase/migrations/20261210000007_mcp_repair.sql` | Backward compatible; no table changes, no data rewritten. Always issue refresh tokens. Adds service-only `onyx_app_data` (read the user's app document + email) and `onyx_append_session` (row-locked, idempotent append that respects tombstones). Adds a trigger so a stale app push can't silently drop a session the server appended. Adds the session `id` to `onyx_training_history`. |
| `server/src/oauth.ts` | PRM scopes no longer list `offline_access`. The consent page states the connection lasts until disconnected. |
| `server/src/app.ts` | `Origin` allowlist on `/mcp` (chatgpt.com, chat.openai.com, platform.openai.com, claude.ai, localhost, the app's own origins). Requests with no Origin (server-to-server) are allowed. |
| `server/src/mcp.ts` | 6 new tools. App cardio is included in `get_cardio_progress`. Descriptions corrected. |
| `server/src/strength.ts` | New. Pure strength logic: exercise resolution, session detail, history, PRs (same rules as the app), routines, `buildSession`. |
| `server/src/exerciseNames.ts`, `scripts/gen-exercise-names.mjs` | Generated exercise-library map. A unit test keeps it equal to the app's library. |
| `server/package.json` | Removed a `dev` script that pointed at a file that doesn't exist. |
| `tests/server/mcp.spec.ts`, `tests/unit/mcpStrength.spec.ts`, `tests/server/api.spec.ts` | New and updated tests. |

No dependencies were added. No UI changed.

## 3. Auth architecture

- **Onyx is its own OAuth 2.1 authorization server**, on the same Vercel project as the MCP resource. It provides:
  - discovery: `/.well-known/oauth-protected-resource/mcp` (RFC 9728) and `/.well-known/oauth-authorization-server` (RFC 8414);
  - client identity: Client ID Metadata Documents (ChatGPT's `https://chatgpt.com/oauth/client.json`) and Dynamic Client Registration;
  - PKCE S256 required;
  - `iss` in the authorization response (RFC 9207);
  - `resource` binding (RFC 8707): tokens for another audience are rejected;
  - public clients only (`token_endpoint_auth_method: none`). ChatGPT supports `none`.
- **Consent:** the user signs in with their Onyx account on `/oauth/authorize` and approves the scopes: `onyx.read`, and optionally `onyx.write`.
- **Tokens:**
  - opaque random values (`onyx_at_…` lasts 1 h; `onyx_rt_…` rotates on every use);
  - only SHA-256 hashes are stored;
  - reusing a refresh token revokes the whole grant;
  - the user can revoke the connection in Onyx → Settings → Connections & imports.
- **Validation:** every `/mcp` request validates the token server-side. Missing, invalid, expired or wrong-audience tokens get 401 with `WWW-Authenticate: Bearer resource_metadata=…`.
- **Data isolation:**
  - each request builds a fresh MCP server bound to the token's user;
  - every database function takes that user id and filters by it;
  - the service-only functions are `REVOKE`d from `anon` and `authenticated`, and RLS stays on;
  - the service key lives only in Vercel env (sensitive) and never reaches the browser.
- **Rate limits:** 120 MCP requests/min per user (plus the existing OAuth/API limits).

## 4. Tool inventory (16)

Every tool has:
- a zod-validated input schema (strict for writes) and JSON output;
- scope checks: write tools need `onyx.write`;
- user-facing error messages;
- annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`).

| Tool | Kind | Notes |
|---|---|---|
| `get_user_profile` | read | `_meta["openai/profile"]`. Stable `id` = Onyx user id. |
| `list_workouts` | read | Cardio/Health workouts with filters. |
| `get_workout` | read | One cardio/Health workout. |
| `get_weekly_summary` | read | Monday-start weeks in the given time zone. |
| `get_cardio_progress` | read | Imported/Health workouts plus cardio logged in Onyx. |
| `get_training_history` | read | Strength session list (ids, names, counts) plus cardio. |
| `get_strength_session` | read | **new.** Sets, volume, estimated 1RM. |
| `get_exercise_history` | read | **new.** Per-exercise sessions and best sets. |
| `get_personal_records` | read | **new.** Same rules as the app (warm-ups excluded). |
| `get_workout_routines` | read | **new.** The weekly program. |
| `get_sync_status` | read | Connected sources and recent imports. |
| `log_workout` | write | One cardio/Health-style workout. Idempotent on `external_id`. |
| `import_workouts` | write | Batch import. Idempotent. |
| `log_strength_workout` | write | **new.** Appends a strength session to the app log. The id is derived from user, client and `idempotency_key`, so retries never duplicate. A session deleted in the app is not re-created. |
| `update_workout` | write | Edits a workout. |
| `delete_workout` | destructive | The only `destructiveHint: true` tool. |

These proposed names were **not** added, because existing tools already cover them:
- `log_cardio` and `import_activity`: `log_workout` / `import_workouts`.
- `log_exercise_set`: `log_strength_workout`.
- `get_workout_history`, `get_cardio_history`, `get_running_stats`, `get_weekly_progress`: `list_workouts` / `get_cardio_progress` / `get_weekly_summary`.
- `get_workout_details`: `get_workout` / `get_strength_session`.
- `create_workout_routine`: writing the program remotely would overwrite the user's weekly template, so it is left out on purpose.

**Activity imports:**
- Fields the source doesn't provide are stored as `null`; none are estimated.
- ChatGPT having Apple Health access does not give Onyx access. Health data reaches Onyx only through the Onyx iOS companion, a Health export file, or ChatGPT passing values the user supplied to `log_workout`.

## 5. Test results (all executed)

| Suite | Result |
|---|---|
| Unit + database + API + MCP (`playwright.unit.config.ts`, local Postgres with all 7 migrations) | **81 / 81 passed** |
| — `tests/server/mcp.spec.ts` | 14 / 14 |
| — `tests/unit/mcpStrength.spec.ts` | 4 / 4 |
| Type check (app + server), ESLint | clean |
| MCP Inspector CLI (`@modelcontextprotocol/inspector@latest`) vs local server with real handler + Postgres | `tools/list` → 16 tools, 0 schema errors. `get_user_profile`, `log_strength_workout` ("inserted"), `get_personal_records` all returned correct data. |
| MCP Inspector CLI vs **production** without a token | `auth_required` (OAuth correctly discovered) |
| curl vs production | `GET /mcp` → 405. Unauthenticated `initialize` → 401 + correct `WWW-Authenticate`. PRM and AS metadata valid. |

What `mcp.spec.ts` covers:
- **Protocol:** initialize with versions 2025-11-25, 2025-06-18 and 2025-03-26, plus fallback for an unknown version; `notifications/initialized` → 202. No session id (stateless) and JSON responses. A future `MCP-Protocol-Version` (2026-07-28) → 400, which dual-era clients treat as "fall back to initialize". GET → 405. Unknown method → -32601; bad JSON → -32700.
- **Origin:** evil → 403; chatgpt.com and Inspector localhost → 200.
- **Auth:** missing, invalid, expired and wrong-audience tokens → 401. A read-only token can't write. Refresh tokens are issued.
- **Isolation:** user B can't see user A's data. The service functions are denied to `authenticated`.
- **Tools:** strength reads, PRs, exercise disambiguation ("Did you mean…"), app cardio, validation errors (unknown exercise, missing reps, future date, schema), no app data yet.
- **Concurrency/idempotency:** 6 concurrent identical `log_strength_workout` calls → 1 inserted, 5 duplicates. 5 concurrent `log_workout` calls with the same `external_id` → 1 row.
- **Data safety:** a stale app push can't drop a server-appended session. An app tombstone blocks re-creation.

All tests use synthetic users and synthetic fixtures. No production data was read for tests or written.

Inspector schema-portability warnings (not errors):
- 24 warnings on `log_workout` / `import_workouts`, for `["number","null"]` types.
- Valid JSON Schema, accepted by ChatGPT; left unchanged.

**Not executed:**
- **Vercel preview:** the preview deployment built successfully. Every request returns 500 `missing env ONYX_API_BASE_URL` because the API's env vars are scoped to Production only. I did not copy production secrets to Preview.
- **A real ChatGPT connection:** needs the user's ChatGPT account and an Onyx account.

## 6. Security findings

- Fixed:
  - missing Origin validation (DNS-rebinding protection);
  - refresh-token gap (also a reliability issue).
- Verified:
  - hashed tokens;
  - PKCE required;
  - exact redirect-URI match against the client's registered list;
  - client metadata documents are fetched only from public https hosts (no localhost or IP literals, as an SSRF guard);
  - loopback redirects are accepted only for dynamically registered native clients (RFC 8252, e.g. the Inspector), never through ChatGPT's metadata document;
  - audience binding;
  - per-user rate limit;
  - service key server-only;
  - service functions revoked from client roles;
  - error messages don't leak SQL;
  - logs carry no health payloads (only request path, status and Vercel's own metadata).
- Residual:
  - consent uses Supabase password sign-in, so sign-in is only as strong as the Onyx password;
  - the built-in Supabase mailer only delivers to org members (2/hour). Fine for a single user; add SMTP before inviting others.

## 7. Production status

**Live and verified.** PR #3 was merged to `main` (`ff88905`) with your approval.
- Vercel production deploy READY: `https://onyx-api-sigma.vercel.app/mcp`.
- Supabase applied migration `20261210000007`.

**Production protocol probes** (2026-12-10, after deploy):

| Probe | Result |
|---|---|
| `GET /mcp` | 405 |
| Unauthenticated `initialize` | 401, `WWW-Authenticate: Bearer resource_metadata=…, scope="onyx.read onyx.write"` |
| Bogus token | 401 `error="invalid_token"` |
| `Origin: https://evil.example` | 403 |
| `Origin: https://chatgpt.com` | passes the Origin check (401 until authorized) |
| Protected-resource metadata | `scopes_supported: ["onyx.read","onyx.write"]` |

**Production end-to-end test.** This used ChatGPT's real client identity (`https://chatgpt.com/oauth/client.json`, redirect `https://chatgpt.com/connector_platform_oauth_redirect`) and a temporary synthetic user. All steps passed:

| Step | Result |
|---|---|
| Consent page | "Connect ChatGPT to Onyx?" |
| Wrong password | Rejected with an error message |
| Correct sign-in + allow | Redirect to ChatGPT with `code`, `state` and `iss` |
| Token exchange (PKCE + `resource`) | Bearer access token, 3600 s, scope `onyx.read onyx.write`, **refresh token issued** |
| `initialize` | Protocol `2025-11-25`, server `onyx` |
| `tools/list` | 16 tools |
| `get_user_profile` | Synthetic user's id/email |
| `log_strength_workout` ×2 (same key) | `inserted`, then `duplicate` (same session id) |
| `get_personal_records` / `get_training_history` | Logged session and bench-press record returned |
| `log_workout` ×2 (same `external_id`) | 1 inserted; the retry replayed the same import run |
| `get_cardio_progress` | Logged run returned; `avg_hr`/`max_hr` null, not invented |
| Unknown exercise | Clean tool error |
| Refresh grant | New access + rotated refresh token. The new access token works. |
| Reusing the old refresh token | `invalid_grant`, and the newer access token is revoked (401) |
| Replaying the authorization code | `invalid_grant`, and every token from that grant is revoked (401) |

Afterwards both synthetic users and every row they created were deleted: workouts, sync runs, OAuth tokens/codes, app data, identities and users. Production then held 0 workouts, 0 sync runs, 0 OAuth tokens and 0 codes. The only remaining account is yours, which was created separately and was not touched.

Cross-user isolation in production relies on the same code paths verified locally (§5); it was not re-run with two production users.

## 8. Connecting ChatGPT

**Before you start** (done if you can already sign in to Onyx). Create your Onyx account in the app (Settings → Sign in or create account). Confirm the email, sign in on your phone, and open the app once so your data syncs.

1. Open chatgpt.com → **Plugins** (chatgpt.com/plugins) → **+** → **Add custom MCP server**. Your plan or workspace may require developer mode to be enabled first.
2. **Name:** `Onyx`. **Description:** "My workouts, strength log and cardio".
3. **Connection URL:** `https://onyx-api-sigma.vercel.app/mcp` (include `/mcp`).
4. **Authentication:** OAuth. No client ID or secret is needed: ChatGPT identifies itself with its client metadata document, and Onyx discovers everything else.
5. Confirm the warning ("I understand and want to continue") → **Create**.
6. A window opens at Onyx's consent page. Sign in with your Onyx email and password. Tick **write** if you want ChatGPT to log workouts, then choose **Allow**.
7. Review the tool list (16 tools). Start a **new chat** and pick Onyx with `@`.

Sample requests:
- "What were my last three push days? Show sets for bench press."
- "What are my personal records?"
- "How has my running pace changed over the last 8 weeks?"
- "Log today's workout: bench press 3×8 at 135, overhead press 3×10 at 75, started 6 pm Eastern."

**Refreshing tools** after an update: chatgpt.com/plugins → Onyx → **Refresh**, then start a new conversation.

**Troubleshooting:**

| Symptom | Fix |
|---|---|
| Sign-in fails on the consent page | Account not created or email not confirmed. Reset your password from the app. |
| "No Onyx app data yet" | Open Onyx on your phone while signed in, then retry. |
| Can't log workouts | You connected read-only. Disconnect in Onyx → Settings → Connections & imports and reconnect with write. |
| Stops working after an hour | Fixed: refresh tokens are now issued. If a connection made before 2026-12-10 23:10 UTC stops, disconnect and reconnect it once. |
| Tools missing | Refresh the connection, then open a new chat. |

## 9. Limitations

- ChatGPT's UI labels, plan eligibility and developer-mode requirement come from OpenAI's current documentation. They were not checked in a live ChatGPT session.
- **I have tested server compatibility. I have not tested a successful ChatGPT connection.**
- The preview deployment can't be exercised until Preview env vars exist. A separate preview database would be the safe way to do that; Supabase branching is a paid feature.
- `log_strength_workout` writes into the app's document. The app picks the session up on its next sync.
- The newest MCP spec revision (2026-07-28, no `initialize`) isn't supported by the official SDK yet. The server answers in the legacy way, which current clients fall back to.
