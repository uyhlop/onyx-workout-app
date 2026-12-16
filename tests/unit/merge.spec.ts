import { expect, test } from "@playwright/test";
import { defaultData } from "../../src/lib/storage";
import { mergeDocs, mergeTombstones, sameJson, stable } from "../../src/lib/sync";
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
