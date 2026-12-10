"use client";

import { Bike, Mic, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { allExercises } from "@/lib/exercises";
import { restFor } from "@/lib/program";
import { estimateCalories } from "@/lib/recovery";
import { store } from "@/lib/store";
import { parseWorkoutText, type ParsedItem } from "@/lib/textlog";
import type { Activity, AppData, ExerciseDef, Session, SessionExercise } from "@/lib/types";
import { fmtWeight, uid, weekdayIndex } from "@/lib/utils";
import { LibraryBrowser } from "./Library";
import { MuscleMap } from "./MuscleMap";
import { Button, Field, inputCls, Sheet, toast } from "./ui";

const EXAMPLE = `Bench 135x8, 135x8, 145x6
Incline dumbbell press 3x10 at 60
Lat pulldown 120 for 10, 10, 9
Pull ups 3x8
Ran 2 miles in 20 minutes`;

function localInput(t: number): string {
  const d = new Date(t);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function TextLogSheet({ data, open, onClose }: { data: AppData; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Log what you did" full>
      {open && <TextLogForm data={data} onDone={onClose} />}
    </Sheet>
  );
}

function TextLogForm({ data, onDone }: { data: AppData; onDone: () => void }) {
  const [text, setText] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [when, setWhen] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, ExerciseDef>>({});
  const [picking, setPicking] = useState<string | null>(null);
  const unit = data.settings.unit;
  const library = useMemo(() => allExercises(data.customExercises), [data.customExercises]);
  const prefer = useMemo(() => data.program.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)), [data.program]);
  const parsed = useMemo(() => parseWorkoutText(text, library, prefer, unit), [text, library, prefer, unit]);

  const keyOf = (it: ParsedItem, i: number) => `${i}:${it.line}`;
  const items = parsed.items.map((it, i) => (it.kind === "lift" && overrides[keyOf(it, i)] ? { ...it, exercise: overrides[keyOf(it, i)], issue: it.sets.length ? null : it.issue } : it));
  const lifts = items.filter((it): it is Extract<ParsedItem, { kind: "lift" }> => it.kind === "lift" && !!it.exercise && it.sets.length > 0);
  const cardio = items.filter((it): it is Extract<ParsedItem, { kind: "cardio" }> => it.kind === "cardio" && !!it.minutes);
  const skipped = items.length - lifts.length - cardio.length;

  // Guess the workout name from the program day that contains most of these lifts.
  const guessName = (() => {
    let best = { name: "Workout", hits: 0 };
    for (const d of data.program.days) {
      const ids = new Set(d.exercises.map((e) => e.exerciseId));
      const hits = lifts.filter((l) => ids.has(l.exercise!.id)).length;
      if (hits > best.hits) best = { name: d.name, hits };
    }
    return best.hits >= Math.max(1, Math.ceil(lifts.length / 2)) ? best.name : lifts.length ? "Workout" : "";
  })();

  const [openedAt] = useState(() => Date.now());
  const defaultWhen = localInput(openedAt - (parsed.yesterday ? 86_400_000 : 0));
  const whenValue = when ?? defaultWhen;
  const nameValue = name ?? guessName;

  const save = () => {
    if (!lifts.length && !cardio.length) return toast("Nothing to save yet. Describe at least one exercise with sets and reps.");
    const end = new Date(whenValue).getTime() || openedAt;
    const totalSets = lifts.reduce((a, l) => a + l.sets.length, 0);
    const start = end - Math.max(10, Math.round(totalSets * 2.5)) * 60_000;
    const step = totalSets ? (end - start) / totalSets : 0;
    let n = 0;
    const exercises: SessionExercise[] = lifts.map((l) => {
      const ex = l.exercise!;
      const pe = data.program.days.flatMap((d) => d.exercises).find((p) => p.exerciseId === ex.id);
      const reps = l.sets.map((s) => s.reps);
      return {
        uid: uid(),
        exerciseId: ex.id,
        sets: l.sets.map((s) => ({ id: uid(), kind: "working" as const, weight: s.weight, reps: s.reps, rir: null, done: true, completedAt: Math.round(start + step * ++n) })),
        repMin: pe?.repMin ?? Math.min(...reps),
        repMax: pe?.repMax ?? Math.max(...reps),
        restSec: pe?.restSec ?? restFor(ex.loadClass, data.settings),
        targetSets: l.sets.length,
        notes: "",
      };
    });
    const acts: Activity[] = cardio.map((c) => ({
      id: uid(),
      kind: "cardio",
      at: end,
      type: c.type,
      minutes: c.minutes!,
      distance: c.distance,
      distanceUnit: c.distanceUnit,
      intensity: "moderate",
      calories: estimateCalories(c.type, "moderate", c.minutes!, data.settings.bodyweight, unit),
      notes: "Logged from text",
    }));
    store.update((d) => {
      const sessions = exercises.length
        ? [
            ...d.sessions,
            {
              id: uid(),
              weekday: weekdayIndex(new Date(start)),
              dayName: nameValue.trim() || "Workout",
              startedAt: start,
              endedAt: end,
              reducedVolume: false,
              exercises,
              notes: "Logged from text",
            } satisfies Session,
          ].sort((a, b) => a.startedAt - b.startedAt)
        : d.sessions;
      return { ...d, sessions, activities: [...d.activities, ...acts] };
    }, true);
    const parts = [exercises.length && `${exercises.length} exercise${exercises.length > 1 ? "s" : ""}, ${totalSets} sets`, acts.length && `${acts.length} cardio`].filter(Boolean);
    toast(`Logged ${parts.join(" + ")}`);
    onDone();
  };

  return (
    <div className="space-y-4 pb-4">
      <Field label="What did you do?">
        <textarea
          className={`${inputCls} min-h-36 py-3 leading-relaxed`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={EXAMPLE}
          aria-label="Workout description"
          autoCapitalize="sentences"
          autoFocus
        />
      </Field>
      <p className="flex items-start gap-2 text-[13px] leading-snug text-muted">
        <Mic size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        Type it, or tap the microphone on your keyboard and say it, e.g. “bench three sets of eight at one thirty five, then squats 225 for 5, 5, 5”.
      </p>

      {items.length > 0 && (
        <section aria-label="What the app understood" data-testid="text-preview">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Here’s what I understood</h3>
          <ul className="space-y-2">
            {items.map((it, i) => (
              <li key={keyOf(it, i)} className="rounded-2xl bg-field p-3" data-testid="parsed-item">
                {it.kind === "lift" ? (
                  <div className="flex items-start gap-3">
                    {it.exercise && <MuscleMap primary={it.exercise.primary} secondary={it.exercise.secondary} size="sm" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold">{it.exercise ? it.exercise.name : `“${it.name}”`}</p>
                      {it.sets.length > 0 && (
                        <p className="tnum mt-0.5 text-[14px] text-ink-2">
                          {it.sets.map((s) => (s.weight === null ? `${s.reps} reps` : `${fmtWeight(s.weight)} × ${s.reps}`)).join(" · ")}
                        </p>
                      )}
                      {it.issue && (
                        <p className="mt-1 flex items-center gap-1.5 text-[13px] text-danger">
                          <TriangleAlert size={14} aria-hidden="true" /> {it.issue}
                          {it.sets.length === 0 && " This line will be skipped."}
                        </p>
                      )}
                      <button type="button" className="mt-1 min-h-11 text-[14px] font-medium text-ink-2 underline underline-offset-4" onClick={() => setPicking(keyOf(it, i))}>
                        {it.exercise ? "Wrong exercise? Change" : "Choose the exercise"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <Bike size={20} className="mt-0.5 shrink-0 text-ink-2" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold capitalize">{it.type === "stairmaster" ? "Stairmaster" : it.type}</p>
                      <p className="tnum text-[14px] text-ink-2">
                        {[it.minutes && `${it.minutes} min`, it.distance && `${it.distance} ${it.distanceUnit}`].filter(Boolean).join(" · ")}
                      </p>
                      {it.issue && <p className="mt-1 text-[13px] text-danger">{it.issue} This line will be skipped.</p>}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {skipped > 0 && <p className="mt-2 text-[13px] text-muted">{skipped} line{skipped > 1 ? "s" : ""} need fixing or will be skipped.</p>}
        </section>
      )}

      {lifts.length > 0 && (
        <Field label="Workout name">
          <input className={inputCls} value={nameValue} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      {items.length > 0 && (
        <Field label="Finished at">
          <input type="datetime-local" className={inputCls} value={whenValue} onChange={(e) => setWhen(e.target.value)} />
        </Field>
      )}
      <Button variant="primary" size="lg" className="w-full" onClick={save} disabled={!lifts.length && !cardio.length}>
        Save to history
      </Button>

      <Sheet open={!!picking} onClose={() => setPicking(null)} title="Choose exercise" full>
        {picking && (
          <LibraryBrowser
            data={data}
            pickLabel="Use"
            onPick={(ex) => {
              setOverrides({ ...overrides, [picking]: ex });
              setPicking(null);
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
