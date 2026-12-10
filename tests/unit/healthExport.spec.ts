import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";
import { ExportScanner, healthDate, scanExportFile, type ImportMetric, type ImportWorkout } from "../../src/lib/healthExport";

const XML = readFileSync("tests/fixtures/export.xml", "utf8");

function scanInChunks(text: string, sizes: () => number) {
  const w: ImportWorkout[] = [];
  const m: ImportMetric[] = [];
  const s = new ExportScanner(
    (x) => w.push(x),
    (x) => m.push(x),
  );
  for (let i = 0; i < text.length; ) {
    const n = sizes();
    s.push(text.slice(i, i + n));
    i += n;
  }
  return { w, m, skipped: s.skipped };
}

/** Minimal zip writer (one deflated entry), like the Health app's export.zip. */
function zip(name: string, content: Buffer): Uint8Array<ArrayBuffer> {
  const data = deflateRawSync(content);
  const nameBuf = Buffer.from(name);
  const crc = crc32(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameBuf.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBuf.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return new Uint8Array(Buffer.concat([local, nameBuf, data, central, nameBuf, end]));
}

test("reads workouts, never daily totals, and keeps missing metrics null", () => {
  const { w, m, skipped } = scanInChunks(XML, () => XML.length);
  expect(w).toHaveLength(6);
  expect(skipped).toBe(1); // the malformed one
  // Daily step count / active energy / ActivitySummary didn't become workouts.
  expect(w.every((x) => x.source_name !== "Synthetic Phone")).toBe(true);

  const run = w.find((x) => x.started_at === "2026-12-07T07:00:00-05:00")!;
  expect(run).toMatchObject({
    workout_type: "running",
    ended_at: "2026-12-07T07:31:00-05:00",
    timezone: "America/New_York",
    source_name: "Synthetic Watch",
    active_duration_s: 1800,
    distance_mi: 3.11,
    avg_hr: 152,
    max_hr: 171,
    energy_kcal: 342, // active energy only, not basal
    elevation_gain_ft: 48,
    external_id: "hkexport:Running:2026-12-07T07:00:00-05:00",
  });

  const treadmill = w.find((x) => x.started_at === "2026-12-09T12:00:00+00:00")!;
  expect(treadmill.workout_type).toBe("treadmill_running");
  expect(treadmill.distance_mi).toBeCloseTo(4, 2); // 6.437 km
  expect(treadmill.energy_kcal).toBeCloseTo(400, 0); // 1673.6 kJ
  expect(treadmill.avg_hr).toBeNull();

  const stairs = w.find((x) => x.workout_type === "stairmaster")!;
  expect(stairs).toMatchObject({ distance_mi: null, avg_hr: null, max_hr: null, energy_kcal: null, elevation_gain_ft: null, timezone: null });

  const legacy = w.find((x) => x.workout_type === "cycling")!;
  expect(legacy).toMatchObject({ distance_mi: 12.4, energy_kcal: 410, active_duration_s: 2730, started_at: "2019-05-04T09:00:00-07:00" });

  const hike = w.find((x) => x.details?.activity_type === "Hiking")!;
  expect(hike.workout_type).toBe("other");
  expect(hike.distance_mi).toBe(4.2);

  // A duration longer than the workout window is dropped, not stored.
  expect(w.find((x) => x.workout_type === "strength_training")!.active_duration_s).toBeNull();

  expect(m).toEqual([
    { metric: "resting_hr", value: 52, unit: "bpm", measured_at: "2026-12-07T00:00:00-05:00", source_name: "Synthetic Watch" },
    { metric: "vo2max", value: 47.31, unit: "ml/kg/min", measured_at: "2026-12-07T07:31:00-05:00", source_name: "Synthetic Watch" },
  ]);
});

test("streaming gives the same result however the file is chunked", () => {
  const whole = scanInChunks(XML, () => XML.length);
  for (const size of [1, 2, 7, 64, 333]) {
    const r = scanInChunks(XML, () => size);
    expect(r.w, `chunk ${size}`).toEqual(whole.w);
    expect(r.m, `chunk ${size}`).toEqual(whole.m);
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), 1 + (seed % 97));
  expect(scanInChunks(XML, rnd).w).toEqual(whole.w);
});

test("health dates keep their offset; garbage is rejected", () => {
  expect(healthDate("2026-12-07 07:00:00 -0500")).toBe("2026-12-07T07:00:00-05:00");
  expect(healthDate("2026-12-07 07:00:00 +0530")).toBe("2026-12-07T07:00:00+05:30");
  expect(healthDate("2026-12-07")).toBeNull();
  expect(healthDate(undefined)).toBeNull();
});

test("opens export.zip (deflate) and plain export.xml the same way", async () => {
  const z = zip("apple_health_export/export.xml", Buffer.from(XML));
  const fromZip = await scanExportFile(new Blob([z]));
  const fromXml = await scanExportFile(new Blob([XML]));
  expect(fromZip.workouts).toHaveLength(6);
  expect(fromZip.workouts).toEqual(fromXml.workouts);
  expect(fromZip.metrics).toEqual(fromXml.metrics);
  const since = await scanExportFile(new Blob([z]), undefined, "2026-12-01T00:00:00Z");
  expect(since.workouts.map((x) => x.started_at).sort()).toEqual(["2026-12-06T17:00:00-05:00", "2026-12-07T07:00:00-05:00", "2026-12-08T18:30:00-05:00", "2026-12-09T12:00:00+00:00"]);
  await expect(scanExportFile(new Blob([zip("other.txt", Buffer.from("x"))]))).rejects.toThrow(/export\.xml wasn't found/);
});

test("a large export streams with flat memory and finds workouts at the end", async () => {
  const filler = ' <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Synthetic Watch" unit="count/min" startDate="2026-01-01 00:00:00 -0500" endDate="2026-01-01 00:00:00 -0500" value="70"/>\n';
  const big = XML.replace("<HealthData locale=\"en_US\">", `<HealthData locale="en_US">\n${filler.repeat(200_000)}`); // ~40 MB
  const t = Date.now();
  const r = await scanExportFile(new Blob([zip("apple_health_export/export.xml", Buffer.from(big))]));
  expect(r.workouts).toHaveLength(6);
  expect(Date.now() - t).toBeLessThan(15_000);
});
