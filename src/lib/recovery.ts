import { sessionsInRange, sessionVolume, volumeCtx } from "./training";
import type { AppData, CardioType, CheckIn, Intensity } from "./types";
import { addDays, startOfDay } from "./utils";

/**
 * Approximate MET values from the Compendium of Physical Activities ranges.
 * Calories = MET × body mass (kg) × hours. An estimate, not a measurement.
 */
const MET: Record<CardioType, Record<Intensity, number>> = {
  running: { easy: 7, moderate: 9.8, hard: 11.5 },
  cycling: { easy: 5.8, moderate: 7.5, hard: 10 },
  stairmaster: { easy: 6, moderate: 8.8, hard: 10.5 },
  walking: { easy: 3, moderate: 3.8, hard: 5 },
  rowing: { easy: 4.8, moderate: 7, hard: 8.5 },
  elliptical: { easy: 4.6, moderate: 5, hard: 7 },
  other: { easy: 4, moderate: 6, hard: 8 },
};

export function estimateCalories(type: CardioType, intensity: Intensity, minutes: number, bodyweight: number | null, unit: "lb" | "kg"): number | null {
  if (!bodyweight || !minutes) return null;
  const kg = unit === "lb" ? bodyweight * 0.4536 : bodyweight;
  return Math.round(MET[type][intensity] * kg * (minutes / 60));
}

export interface RecoveryAdvice {
  level: "good" | "moderate" | "low";
  title: string;
  points: string[];
  suggestReduced: boolean;
}

export function latestCheckIn(data: AppData, withinHours = 36): CheckIn | null {
  const cutoff = Date.now() - withinHours * 3600_000;
  const list = data.activities.filter((a): a is CheckIn => a.kind === "checkin" && a.at >= cutoff);
  return list.sort((a, b) => b.at - a.at)[0] ?? null;
}

/** Rule-based guidance from the user's own check-in and recent training load. */
export function recoveryAdvice(data: AppData): RecoveryAdvice | null {
  const c = latestCheckIn(data);
  if (!c) return null;
  const today = startOfDay(Date.now());
  const last7 = sessionsInRange(data.sessions, addDays(today, -6), addDays(today, 1));
  const prev21 = sessionsInRange(data.sessions, addDays(today, -27), addDays(today, -6));
  const vol7 = last7.reduce((a, s) => a + sessionVolume(s, volumeCtx(data)), 0);
  const avgPrev = prev21.length ? prev21.reduce((a, s) => a + sessionVolume(s, volumeCtx(data)), 0) / 3 : 0;
  const spike = avgPrev > 0 && vol7 > avgPrev * 1.25;

  let score = 0;
  const points: string[] = [];
  if (c.sleepHours !== null) {
    if (c.sleepHours < 6) {
      score += 2;
      points.push(`Short sleep (${c.sleepHours} h). Expect lower performance; keep 2–3 reps in reserve.`);
    } else if (c.sleepHours < 7) {
      score += 1;
      points.push(`Sleep was a bit low (${c.sleepHours} h).`);
    }
  }
  if (c.soreness !== null && c.soreness >= 4) {
    score += c.soreness - 2;
    points.push("High soreness. Warm up longer and avoid grinding reps.");
  }
  if (c.recovery !== null && c.recovery <= 2) {
    score += 3 - c.recovery;
    points.push("You rated recovery as low.");
  }
  if (spike) {
    score += 1;
    points.push("Training volume this week is more than 25% above your recent average.");
  }
  if (score >= 3)
    return { level: "low", title: "Take it easier today", points: [...points, "Consider reduced volume, or swap today for a walk and mobility."], suggestReduced: true };
  if (score >= 1) return { level: "moderate", title: "Train, but manage effort", points, suggestReduced: false };
  return { level: "good", title: "Recovered — train as planned", points: points.length ? points : ["Sleep, soreness and recovery look good."], suggestReduced: false };
}
