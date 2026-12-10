/**
 * Apple Health "Export All Health Data" importer (export.zip or export.xml).
 *
 * Streams the file so a multi-hundred-MB export never has to fit in memory.
 * Reads only <Workout> elements (one per workout session) plus VO2 max and
 * resting heart rate records. Daily totals (steps, daily active energy, …) are
 * <Record> rows and are deliberately ignored: they are not workouts.
 *
 * Nothing is estimated: a value the export doesn't contain stays null.
 */

export type WorkoutType = "running" | "treadmill_running" | "cycling" | "stairmaster" | "walking" | "elliptical" | "strength_training" | "recovery" | "other";

export interface ImportWorkout {
  external_id: string;
  workout_type: WorkoutType;
  started_at: string;
  ended_at: string;
  timezone: string | null;
  source_name: string | null;
  active_duration_s: number | null;
  distance_mi: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  energy_kcal: number | null;
  elevation_gain_ft: number | null;
  details: { activity_type: string; indoor?: boolean } | null;
}

export interface ImportMetric {
  metric: "vo2max" | "resting_hr";
  value: number;
  unit: "ml/kg/min" | "bpm";
  measured_at: string;
  source_name: string | null;
}

const TYPE_MAP: Record<string, WorkoutType> = {
  Running: "running",
  Cycling: "cycling",
  HandCycling: "cycling",
  StairClimbing: "stairmaster",
  Stairs: "stairmaster",
  Walking: "walking",
  Elliptical: "elliptical",
  TraditionalStrengthTraining: "strength_training",
  FunctionalStrengthTraining: "strength_training",
  CoreTraining: "strength_training",
  Cooldown: "recovery",
  Flexibility: "recovery",
  PreparationAndRecovery: "recovery",
  MindAndBody: "recovery",
  Yoga: "recovery",
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()],
  );

export function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([A-Za-z_:][\w:.-]*)="([^"]*)"/g)) out[m[1]] = decode(m[2]);
  return out;
}

/** "2024-03-02 07:00:00 -0500" → "2024-03-02T07:00:00-05:00" (keeps the original offset). */
export function healthDate(s: string | undefined): string | null {
  const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-])(\d\d)(\d\d)$/.exec((s || "").trim());
  return m ? `${m[1]}T${m[2]}${m[3]}${m[4]}:${m[5]}` : null;
}

const num = (s: string | undefined): number | null => {
  if (s == null || s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const round = (n: number | null, d: number) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

function toMiles(v: number | null, unit: string | undefined): number | null {
  if (v == null) return null;
  switch ((unit || "").toLowerCase()) {
    case "mi":
      return v;
    case "km":
      return v / 1.609344;
    case "m":
      return v / 1609.344;
    case "yd":
      return v / 1760;
    case "ft":
      return v / 5280;
    default:
      return null; // unknown unit: don't guess
  }
}

function toKcal(v: number | null, unit: string | undefined): number | null {
  if (v == null) return null;
  const u = (unit || "").toLowerCase();
  if (u === "kcal" || u === "cal" || u === "calories") return v; // Health's "Cal" is kilocalories
  if (u === "kj") return v / 4.184;
  return null;
}

function toFeet(raw: string | undefined): number | null {
  const m = /^\s*([\d.]+)\s*(cm|m|ft)\s*$/i.exec(raw || "");
  if (!m) return null;
  const v = Number(m[1]);
  return m[2].toLowerCase() === "cm" ? v / 30.48 : m[2].toLowerCase() === "m" ? v * 3.28084 : v;
}

function toSeconds(v: number | null, unit: string | undefined): number | null {
  if (v == null) return null;
  const u = (unit || "min").toLowerCase();
  return u === "min" ? v * 60 : u === "s" || u === "sec" ? v : u === "hr" || u === "h" ? v * 3600 : null;
}

/** Converts one <Workout …>…</Workout> element. Returns null if it can't be read reliably. */
export function parseWorkout(xml: string): ImportWorkout | null {
  const open = /^<Workout\b[^>]*>/.exec(xml);
  if (!open) return null;
  const a = attrs(open[0]);
  const started = healthDate(a.startDate);
  const ended = healthDate(a.endDate);
  if (!started || !ended) return null;
  const activity = (a.workoutActivityType || "").replace(/^HKWorkoutActivityType/, "") || "Other";

  const meta: Record<string, string> = {};
  for (const m of xml.matchAll(/<MetadataEntry\b[^>]*\/>/g)) {
    const e = attrs(m[0]);
    if (e.key) meta[e.key] = e.value ?? "";
  }
  const stats: Record<string, Record<string, string>> = {};
  for (const m of xml.matchAll(/<WorkoutStatistics\b[^>]*\/>/g)) {
    const s = attrs(m[0]);
    if (s.type) stats[s.type.replace(/^HKQuantityTypeIdentifier/, "")] = s;
  }

  const indoor = meta.HKIndoorWorkout === "1";
  let type: WorkoutType = TYPE_MAP[activity] ?? "other";
  if (type === "running" && indoor) type = "treadmill_running";

  // Distance: per-type statistics (iOS 16+) or the legacy totalDistance attribute.
  const distStat = stats.DistanceWalkingRunning ?? stats.DistanceCycling ?? stats.DistanceSwimming ?? stats.DistanceWheelchair;
  const distance = distStat ? toMiles(num(distStat.sum), distStat.unit) : toMiles(num(a.totalDistance), a.totalDistanceUnit);
  const energyStat = stats.ActiveEnergyBurned;
  const energy = energyStat ? toKcal(num(energyStat.sum), energyStat.unit) : toKcal(num(a.totalEnergyBurned), a.totalEnergyBurnedUnit);
  const hr = stats.HeartRate;
  const tz = meta.HKTimeZone && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(meta.HKTimeZone) ? meta.HKTimeZone : null;

  const window = (Date.parse(ended) - Date.parse(started)) / 1000;
  let active = toSeconds(num(a.duration), a.durationUnit);
  if (active != null && active > window + 60) active = null; // inconsistent: leave it out rather than store nonsense

  const avgHr = hr ? num(hr.average) : null;
  const maxHr = hr ? num(hr.maximum) : null;
  return {
    external_id: `hkexport:${activity}:${started}`,
    workout_type: type,
    started_at: started,
    ended_at: ended,
    timezone: tz,
    source_name: a.sourceName ? a.sourceName.slice(0, 120) : null,
    active_duration_s: active == null ? null : Math.round(active),
    distance_mi: distance != null && distance > 0 ? round(distance, 3) : null,
    avg_hr: avgHr == null ? null : Math.round(avgHr),
    max_hr: maxHr == null ? null : Math.round(maxHr),
    energy_kcal: energy != null && energy > 0 ? round(energy, 1) : null,
    elevation_gain_ft: round(toFeet(meta.HKElevationAscended), 1),
    details: { activity_type: activity, ...(indoor ? { indoor: true } : {}) },
  };
}

export function parseMetricRecord(tag: string): ImportMetric | null {
  const a = attrs(tag);
  const at = healthDate(a.startDate);
  const v = num(a.value);
  if (!at || v == null || v <= 0) return null;
  if (a.type === "HKQuantityTypeIdentifierVO2Max") return { metric: "vo2max", value: round(v, 2)!, unit: "ml/kg/min", measured_at: at, source_name: a.sourceName?.slice(0, 120) ?? null };
  if (a.type === "HKQuantityTypeIdentifierRestingHeartRate") return { metric: "resting_hr", value: Math.round(v), unit: "bpm", measured_at: at, source_name: a.sourceName?.slice(0, 120) ?? null };
  return null;
}

/**
 * Scans export.xml text chunks. Calls onWorkout/onMetric as elements complete.
 * Keeps only a small tail between chunks, so memory stays flat.
 */
export class ExportScanner {
  private buf = "";
  workouts = 0;
  metrics = 0;
  skipped = 0;
  constructor(
    private onWorkout: (w: ImportWorkout) => void,
    private onMetric: (m: ImportMetric) => void,
  ) {}

  push(chunk: string) {
    this.buf += chunk;
    const W = "<Workout ";
    const V = 'type="HKQuantityTypeIdentifierVO2Max"';
    const R = 'type="HKQuantityTypeIdentifierRestingHeartRate"';
    let pos = 0;
    let keepFrom = -1;
    // Each pattern is searched once per position it can occur at (linear in the chunk).
    let w = this.buf.indexOf(W, pos);
    let v = this.buf.indexOf(V, pos);
    let r = this.buf.indexOf(R, pos);
    for (;;) {
      const cands = [w, v, r].filter((x) => x >= 0);
      if (!cands.length) break;
      const next = Math.min(...cands);
      if (next === w) {
        const headEnd = this.buf.indexOf(">", w);
        let end = -1;
        if (headEnd >= 0) end = this.buf[headEnd - 1] === "/" ? headEnd + 1 : this.buf.indexOf("</Workout>", headEnd);
        if (end < 0) {
          keepFrom = w; // incomplete: wait for more data
          break;
        }
        if (this.buf[headEnd - 1] !== "/") end += "</Workout>".length;
        const parsed = parseWorkout(this.buf.slice(w, end));
        if (parsed) {
          this.workouts++;
          this.onWorkout(parsed);
        } else this.skipped++;
        pos = end;
      } else {
        const start = this.buf.lastIndexOf("<Record", next);
        const end = this.buf.indexOf(">", next);
        if (end < 0 || start < 0) {
          keepFrom = start >= 0 ? start : next;
          break;
        }
        const m = parseMetricRecord(this.buf.slice(start, end + 1));
        if (m) {
          this.metrics++;
          this.onMetric(m);
        }
        pos = end + 1;
      }
      if (w >= 0 && w < pos) w = this.buf.indexOf(W, pos);
      if (v >= 0 && v < pos) v = this.buf.indexOf(V, pos);
      if (r >= 0 && r < pos) r = this.buf.indexOf(R, pos);
    }
    // Keep only what may still be part of an element: an incomplete one, or a short tail.
    if (keepFrom < 0) {
      const lt = this.buf.lastIndexOf("<");
      keepFrom = lt > this.buf.lastIndexOf(">") ? lt : this.buf.length; // an unfinished tag at the end
    }
    this.buf = this.buf.slice(Math.max(pos, keepFrom));
  }
}

// ------------------------------------------------------------------ zip

/** Finds export.xml inside export.zip and returns a stream of its decompressed bytes. */
export async function exportXmlStream(file: Blob & { name?: string }): Promise<ReadableStream<Uint8Array>> {
  const head = new DataView(await file.slice(0, 4).arrayBuffer());
  if (head.byteLength < 4 || head.getUint32(0, true) !== 0x04034b50) return file.stream(); // not a zip: assume export.xml itself

  // End of central directory (ZIP64 aware: exports are often > 4 GB uncompressed).
  const tailLen = Math.min(file.size, 66_000);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--)
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("This doesn't look like a complete export.zip.");
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) throw new Error("Unsupported zip file.");
    const z64 = Number(tail.getBigUint64(loc + 8, true));
    const rec = new DataView(await file.slice(z64, z64 + 56).arrayBuffer());
    cdSize = Number(rec.getBigUint64(40, true));
    cdOffset = Number(rec.getBigUint64(48, true));
  }
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50; ) {
    const method = cd.getUint16(p + 10, true);
    let compSize = cd.getUint32(p + 20, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let localOffset = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // ZIP64 extra field carries the real sizes/offset when the 32-bit ones are 0xFFFFFFFF.
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = cd.getUint16(x, true);
      const len = cd.getUint16(x + 2, true);
      if (id === 0x0001) {
        let q = x + 4;
        if (cd.getUint32(p + 24, true) === 0xffffffff) q += 8; // uncompressed size
        if (compSize === 0xffffffff) {
          compSize = Number(cd.getBigUint64(q, true));
          q += 8;
        }
        if (localOffset === 0xffffffff) localOffset = Number(cd.getBigUint64(q, true));
      }
      x += 4 + len;
    }
    if (/(^|\/)export\.xml$/.test(name)) {
      const lh = new DataView(await file.slice(localOffset, localOffset + 30).arrayBuffer());
      const start = localOffset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      const raw = file.slice(start, start + compSize).stream();
      if (method === 0) return raw;
      if (method === 8) return raw.pipeThrough(new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
      throw new Error("Unsupported compression in export.zip.");
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("export.xml wasn't found in this zip. Choose the export.zip from Health → profile → Export All Health Data.");
}

export interface ScanResult {
  workouts: ImportWorkout[];
  metrics: ImportMetric[];
  skipped: number;
  bytes: number;
}

/** Reads an export file fully (workouts are few even when the file is huge). */
export async function scanExportFile(file: Blob, onProgress?: (bytesRead: number) => void, since?: string): Promise<ScanResult> {
  const workouts: ImportWorkout[] = [];
  const metrics: ImportMetric[] = [];
  const cutoff = since ? Date.parse(since) : -Infinity;
  const scanner = new ExportScanner(
    (w) => Date.parse(w.started_at) >= cutoff && workouts.push(w),
    (m) => Date.parse(m.measured_at) >= cutoff && metrics.push(m),
  );
  const reader = (await exportXmlStream(file)).getReader();
  const td = new TextDecoder();
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    scanner.push(td.decode(value, { stream: true }));
    onProgress?.(bytes);
  }
  scanner.push(td.decode());
  return { workouts, metrics, skipped: scanner.skipped, bytes };
}
