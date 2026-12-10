import { expect, test } from "@playwright/test";
import { defaultData } from "../../src/lib/storage";
import { mergeDocs, mergeTombstones, stable } from "../../src/lib/sync";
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
