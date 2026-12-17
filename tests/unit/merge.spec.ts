import { expect, test } from "@playwright/test";
import { defaultData } from "../../src/lib/storage";
import { changedSections, mergeDocs, mergeTimes, mergeTombstones, pruneTombstones, readRemote, sameJson, stable, TOMBSTONE_TTL_MS, writeRemote } from "../../src/lib/sync";
import type { AppData, Session } from "../../src/lib/types";

const sess = (id: string, startedAt: number, dayName = "Push A"): Session => ({ id, weekday: 1, dayName, startedAt, endedAt: startedAt + 1, reducedVolume: false, exercises: [], notes: "" });

test("sync merge: unions workouts from both devices, honours deletes, newest settings win", () => {
  const base = defaultData();
  const phone: AppData = { ...base, sessions: [sess("a", 1), sess("b", 2)], settings: { ...base.settings, unit: "kg" } };
  const laptop: AppData = { ...base, sessions: [sess("a", 1), sess("c", 3)], settings: { ...base.settings, unit: "lb" } };
  const tomb = mergeTombstones({ b: 10 }, {});
  const m = mergeDocs(phone, 200, laptop, 100, tomb);
  expect(m.sessions.map((s) => s.id)).toEqual(["a", "c"]); // b deleted on phone, c from laptop kept
  expect(m.settings.unit).toBe("kg"); // phone changed more recently
  const m2 = mergeDocs(phone, 100, laptop, 200, {});
  expect(m2.sessions.map((s) => s.id)).toEqual(["a", "b", "c"]);
  expect(m2.settings.unit).toBe("lb");
  // Finished elsewhere: the active workout is dropped once it's in history
  const active = { ...sess("x", 5), endedAt: undefined };
  const m3 = mergeDocs({ ...phone, active }, 300, { ...laptop, sessions: [...laptop.sessions, sess("x", 5)] }, 100, {});
  expect(m3.active).toBeNull();
  expect(stable({ b: 1, a: [1, { d: 1, c: 2 }] })).toBe(stable({ a: [1, { c: 2, d: 1 }], b: 1 }));
});

test("sameJson agrees with comparing stable JSON", () => {
  const samples: unknown[] = [
    null, 0, -0, 1.5, 1e21, NaN, Infinity, "", "quote \" and \\ and \n", true, false, [], {}, undefined,
    [1, undefined, null, () => 1, "x"], [1, null, null, null, "x"], [1, 2], [2, 1],
    { b: 1, a: undefined, c: () => 1, d: [{ z: 1, y: { x: [null, 2] } }] },
    { d: [{ y: { x: [null, 2] }, z: 1 }], b: 1 },
    { d: [{ y: { x: [null, 3] }, z: 1 }], b: 1 },
    { b: 1, extra: null }, { b: 1 }, { a: NaN }, { a: null }, { a: "1" }, { a: 1 }, [{}], [[]],
  ];
  for (const a of samples) for (const b of samples) expect(sameJson(a, b), `${stable(a)} vs ${stable(b)}`).toBe(stable(a) === stable(b));
});

test("per-section merge: a program edit on one device survives a set logged later on another", () => {
  const base = defaultData();
  // Laptop edits the program at t=100; the phone logs a workout at t=200 with its old program.
  const laptopProgram = { days: base.program.days.map((d, i) => (i === 0 ? { ...d, name: "Laptop edit" } : d)) };
  const laptop: AppData = { ...base, program: laptopProgram };
  const phone: AppData = { ...base, sessions: [sess("p1", 150)] };
  const laptopTimes = { doc: 100, sections: { program: 100 } };
  const phoneTimes = { doc: 200, sections: {} as Record<string, number> };
  // Before: whole-document merge lets the phone's old program win.
  expect(mergeDocs(phone, 200, laptop, 100, {}).program.days[0].name).not.toBe("Laptop edit");
  // Phone's program section last changed long ago (t=10); the laptop edit is newer.
  const m = mergeDocs(phone, { ...phoneTimes, sections: { program: 10 } }, laptop, laptopTimes, {});
  expect(m.program.days[0].name).toBe("Laptop edit");
  expect(m.sessions.map((x) => x.id)).toEqual(["p1"]);
  // And the merged times keep the newest change of each section.
  expect(mergeTimes({ doc: 200, sections: { program: 10 } }, laptopTimes)).toMatchObject({ doc: 200, sections: { program: 100, settings: 200 } });
});

test("section times written by an older app version are ignored", () => {
  const base = defaultData();
  const doc = writeRemote(base, { doc: 100, sections: { program: 100 } });
  expect(readRemote(doc, 100).times.sections).toEqual({ program: 100 });
  // An older copy of the app re-uploaded the document later (changed_at 300) without updating the times.
  expect(readRemote(doc, 300).times).toEqual({ doc: 300, sections: {} });
  expect("_sync" in readRemote(doc, 100).doc).toBe(false);
});

test("changedSections spots which parts of the document changed", () => {
  const a = defaultData();
  const b: AppData = { ...a, settings: { ...a.settings, unit: "kg" }, timer: { endsAt: 1, pausedRemaining: null, durationMs: 1, label: "", alerted: false } };
  expect(changedSections(a, b)).toEqual(["settings", "active"]);
  expect(changedSections(a, { ...a, sessions: [] })).toEqual([]);
});

test("tombstones older than a year are pruned", () => {
  const now = Date.UTC(2026, 11, 16);
  const t = pruneTombstones({ old: now - TOMBSTONE_TTL_MS - 1, edge: now - TOMBSTONE_TTL_MS, recent: now - 86400e3 }, now);
  expect(Object.keys(t).sort()).toEqual(["edge", "recent"]);
});
