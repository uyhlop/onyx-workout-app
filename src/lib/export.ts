import { getExercise } from "./exercises";
import { e1rm } from "./training";
import type { AppData } from "./types";
import { dateKey } from "./utils";

function esc(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function workoutsCsv(data: AppData): string {
  const header = ["date", "start_time", "workout", "duration_min", "exercise", "set_number", "set_type", "weight", "unit", "reps", "rir", "est_1rm", "exercise_notes", "seconds", "distance_m", "superset", "workout_notes"];
  const rows: string[] = [header.join(",")];
  const sorted = [...data.sessions].sort((a, b) => a.startedAt - b.startedAt);
  for (const s of sorted) {
    const date = dateKey(s.startedAt);
    const time = new Date(s.startedAt).toTimeString().slice(0, 5);
    const dur = s.endedAt ? Math.round((s.endedAt - s.startedAt) / 60000) : "";
    for (const e of s.exercises) {
      const name = getExercise(e.exerciseId, data.customExercises).name;
      let n = 0;
      for (const set of e.sets) {
        if (!set.done) continue;
        n++;
        const est = set.kind === "warmup" ? 0 : e1rm(set.weight, set.reps);
        rows.push(
          [date, time, s.dayName, dur, name, n, set.kind, set.weight ?? "", data.settings.unit, set.reps ?? "", set.rir ?? "", est ? est.toFixed(1) : "", e.notes, set.durationSec ?? "", set.distanceM ?? "", e.group ? "yes" : "", n === 1 && e === s.exercises[0] ? s.notes : ""]
            .map(esc)
            .join(","),
        );
      }
    }
  }
  return rows.join("\r\n") + "\r\n";
}

export function activitiesCsv(data: AppData): string {
  const header = ["date", "time", "kind", "type", "minutes", "distance", "distance_unit", "intensity", "calories", "sleep_hours", "soreness_1_5", "recovery_1_5", "notes", "indoor", "avg_hr", "max_hr", "elevation_m"];
  const rows: string[] = [header.join(",")];
  for (const a of [...data.activities].sort((x, y) => x.at - y.at)) {
    const base = [dateKey(a.at), new Date(a.at).toTimeString().slice(0, 5), a.kind];
    if (a.kind === "cardio") rows.push([...base, a.type, a.minutes, a.distance ?? "", a.distanceUnit, a.intensity, a.calories ?? "", "", "", "", a.notes, a.indoor ? "yes" : "", a.avgHr ?? "", a.maxHr ?? "", a.elevationM ?? ""].map(esc).join(","));
    else if (a.kind === "food") rows.push([...base, a.meal, "", "", "", "", a.calories, "", "", "", [a.protein ? `${a.protein} g protein` : "", a.notes].filter(Boolean).join("; ")].map(esc).join(","));
    else if (a.kind === "burn") rows.push([...base, a.source, "", "", "", "", a.calories, "", "", "", a.notes].map(esc).join(","));
    else if (a.kind === "sauna") rows.push([...base, "sauna", a.minutes, "", "", "", "", "", "", "", a.notes].map(esc).join(","));
    else rows.push([...base, "check-in", "", "", "", "", "", a.sleepHours ?? "", a.soreness ?? "", a.recovery ?? "", a.notes].map(esc).join(","));
  }
  return rows.join("\r\n") + "\r\n";
}
