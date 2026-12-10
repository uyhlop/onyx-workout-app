import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { SCOPES, type Principal } from "./auth.js";
import { sha256 } from "./crypto.js";
import { userFacingDbError, type Db } from "./db.js";

export const WORKOUT_TYPES = ["running", "treadmill_running", "cycling", "stairmaster", "walking", "elliptical", "strength_training", "recovery", "other"] as const;

const iso = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/, "ISO 8601 with a UTC offset, e.g. 2026-12-09T07:05:00-05:00")
  .describe("ISO 8601 timestamp with a UTC offset");
const num = (d: string) => z.number().nullable().optional().describe(d);

export const workoutInput = z
  .object({
    workout_type: z.enum(WORKOUT_TYPES),
    started_at: iso,
    ended_at: iso,
    timezone: z.string().max(64).optional().describe("IANA time zone where the workout happened, e.g. America/New_York"),
    active_duration_s: num("Active (moving) time in seconds, excluding pauses"),
    distance_mi: num("Distance in miles"),
    avg_pace_s_per_mi: num("Average pace in seconds per mile, only if the source reports it; otherwise Onyx derives it from distance and time"),
    avg_hr: num("Average heart rate, bpm"),
    max_hr: num("Maximum heart rate, bpm"),
    energy_kcal: num("Active energy burned during this workout, kcal"),
    elevation_gain_ft: num("Elevation gain in feet"),
    cadence: num("Average cadence"),
    cadence_unit: z.enum(["spm", "rpm"]).nullable().optional(),
    hr_zones: z
      .array(z.object({ zone: z.number().int().min(1).max(7), seconds: z.number().min(0), min_bpm: z.number().optional(), max_bpm: z.number().optional() }))
      .max(7)
      .nullable()
      .optional(),
    notes: z.string().max(2000).nullable().optional(),
    source_name: z.string().max(120).optional().describe("Where the data came from, e.g. 'Apple Watch Ultra' or 'Told ChatGPT'"),
    external_id: z.string().max(200).optional().describe("Stable id from the source (e.g. the HealthKit workout UUID) so re-imports don't duplicate"),
  })
  .strict();

export type WorkoutInput = z.infer<typeof workoutInput>;

const NEVER_GUESS =
  "Include only values that were actually measured or that the user stated. Omit anything unknown; never estimate calories, heart rate, distance or pace. " +
  "Workouts only: do not log daily totals (steps, daily active energy, stand hours) as workouts.";

function out(result: unknown) {
  const structured = (Array.isArray(result) ? { items: result } : result ?? { result: null }) as Record<string, unknown>;
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 1) }], structuredContent: structured };
}

/** An error whose message is safe and useful to show to the assistant. */
class UserError extends Error {}

function fail(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

const publicWorkout = (w: Record<string, unknown>) => {
  const { user_id: _u, ...rest } = w;
  void _u;
  return rest;
};

function sourceFor(p: Principal): "chatgpt" | "mcp" {
  return /chatgpt\.com|openai\.com/i.test(p.clientId) ? "chatgpt" : "mcp";
}

export async function importFor(db: Db, p: Principal, source: string, workouts: unknown[], key: string | undefined, connection: string | null = null) {
  const idem = key ? `${p.clientId}:${key}` : `auto:${sha256(p.userId + JSON.stringify(workouts))}`;
  return db.rpc<Record<string, unknown>>("onyx_import_workouts", {
    p_user: p.userId,
    p_source: source,
    p_idempotency_key: idem.slice(0, 200),
    p_workouts: workouts,
    p_connection: connection,
  });
}

/** Builds an MCP server whose tools act only for this principal. */
export function buildMcp(db: Db, p: Principal): McpServer {
  const server = new McpServer(
    { name: "onyx", version: "1.0.0", title: "Onyx workouts" },
    {
      instructions:
        "Onyx stores the user's workouts (cardio and strength) and Apple Health imports. Distances are miles, pace is seconds per mile, energy is kcal. " +
        "Missing metrics are null: say they're unavailable rather than estimating. Weekly summaries use Monday-start weeks in the time zone you pass.",
    },
  );
  const can = (s: string) => p.scopes.has(s);
  const guard = async <T,>(scope: string, fn: () => Promise<T>) => {
    if (!can(scope)) return fail(`This connection doesn't have the ${scope} permission. Reconnect Onyx and allow it.`);
    try {
      return out(await fn());
    } catch (e) {
      return fail(e instanceof UserError ? e.message : (userFacingDbError(e) ?? "Onyx couldn't complete that request. Try again shortly."));
    }
  };
  const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool(
    "log_workout",
    {
      title: "Log a workout",
      description: `Save one workout to the user's Onyx account. ${NEVER_GUESS} Duplicates (same type within ~90 s, or same external_id) are detected and not saved twice.`,
      inputSchema: { workout: workoutInput, idempotency_key: z.string().max(100).optional().describe("Reuse the same key when retrying the same request") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ workout, idempotency_key }) => guard(SCOPES.write, () => importFor(db, p, sourceFor(p), [workout], idempotency_key)),
  );

  server.registerTool(
    "import_workouts",
    {
      title: "Import workouts",
      description: `Save up to 100 workouts at once (e.g. from Apple Health data the user shared). ${NEVER_GUESS} Returns counts of inserted, updated, duplicate and rejected records with reasons.`,
      inputSchema: { workouts: z.array(workoutInput).min(1).max(100), idempotency_key: z.string().max(100).optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ workouts, idempotency_key }) => guard(SCOPES.write, () => importFor(db, p, sourceFor(p), workouts, idempotency_key)),
  );

  server.registerTool(
    "list_workouts",
    {
      title: "List workouts",
      description: "List the user's workouts, newest first. Optional date range and type filter.",
      inputSchema: {
        from: iso.optional(),
        to: iso.optional(),
        workout_type: z.enum(WORKOUT_TYPES).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: ro,
    },
    ({ from, to, workout_type, limit }) =>
      guard(SCOPES.read, async () => {
        const rows = await db.rpc<Record<string, unknown>[]>("onyx_list_workouts", { p_user: p.userId, p_from: from ?? null, p_to: to ?? null, p_type: workout_type ?? null, p_limit: limit });
        return { workouts: rows.map(publicWorkout) };
      }),
  );

  server.registerTool(
    "get_workout",
    { title: "Get a workout", description: "Full details of one workout by id.", inputSchema: { id: z.uuid() }, annotations: ro },
    ({ id }) =>
      guard(SCOPES.read, async () => {
        const rows = await db.rpc<Record<string, unknown>[]>("onyx_get_workout", { p_user: p.userId, p_id: id });
        if (!rows.length) throw new UserError("No workout with that id in this account.");
        return publicWorkout(rows[0]);
      }),
  );

  server.registerTool(
    "update_workout",
    {
      title: "Update a workout",
      description: `Correct fields of a workout. Pass only the fields to change; set a field to null to clear it. ${NEVER_GUESS}`,
      inputSchema: { id: z.uuid(), changes: workoutInput.partial().omit({ source_name: true, external_id: true }) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id, changes }) =>
      guard(SCOPES.write, async () => {
        const rows = await db.rpc<Record<string, unknown>[]>("onyx_update_workout", { p_user: p.userId, p_id: id, p_patch: changes });
        if (!rows.length) throw new UserError("No workout with that id in this account.");
        return publicWorkout(rows[0]);
      }),
  );

  server.registerTool(
    "delete_workout",
    {
      title: "Delete a workout",
      description: "Permanently delete one workout. Confirm with the user first.",
      inputSchema: { id: z.uuid() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ id }) => guard(SCOPES.write, async () => ({ deleted: await db.rpc<boolean>("onyx_delete_workout", { p_user: p.userId, p_id: id }) })),
  );

  const tz = z.string().max(64).default("UTC").describe("IANA time zone for week/day boundaries, e.g. America/New_York");

  server.registerTool(
    "get_weekly_summary",
    {
      title: "Weekly summary",
      description: "Per week (Monday start): cardio minutes, running miles, workouts, active energy, and how many sessions lack energy data.",
      inputSchema: { timezone: tz, weeks: z.number().int().min(1).max(26).default(4) },
      annotations: ro,
    },
    ({ timezone, weeks }) => guard(SCOPES.read, () => db.rpc("onyx_weekly_summary", { p_user: p.userId, p_tz: timezone, p_weeks: weeks })),
  );

  server.registerTool(
    "get_cardio_progress",
    {
      title: "Cardio progress",
      description: "Cardio sessions over time (distance, pace, heart rate, energy) plus VO2 max readings when available.",
      inputSchema: { workout_type: z.enum(WORKOUT_TYPES).optional(), days: z.number().int().min(7).max(730).default(90), timezone: tz },
      annotations: ro,
    },
    ({ workout_type, days, timezone }) =>
      guard(SCOPES.read, () => db.rpc("onyx_cardio_progress", { p_user: p.userId, p_type: workout_type ?? null, p_days: days, p_tz: timezone })),
  );

  server.registerTool(
    "get_training_history",
    {
      title: "Training history",
      description: "Strength sessions logged in the Onyx app (exercises, sets, reps, weight) together with imported workouts.",
      inputSchema: { days: z.number().int().min(1).max(365).default(30) },
      annotations: ro,
    },
    ({ days }) => guard(SCOPES.read, () => db.rpc("onyx_training_history", { p_user: p.userId, p_days: days })),
  );

  server.registerTool(
    "get_sync_status",
    {
      title: "Sync status",
      description: "Connected sources (Apple Health, assistants), their last successful sync, recent import runs and errors.",
      inputSchema: {},
      annotations: ro,
    },
    () => guard(SCOPES.read, () => db.rpc("onyx_sync_status", { p_user: p.userId })),
  );

  return server;
}

/** Stateless Streamable HTTP: a fresh server + transport per request (serverless-friendly). */
export async function handleMcp(db: Db, p: Principal, req: Request): Promise<Response> {
  const server = buildMcp(db, p);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}
