"use client";

import { ArrowDown, ArrowLeftRight, ArrowUp, BookOpen, ChevronDown, ChevronRight, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { getExercise } from "@/lib/exercises";
import { defaultProgram, makeProgramExercise, reducedSets } from "@/lib/program";
import { store, updateProgram, updateSettings } from "@/lib/store";
import { dayMuscles, estimateMinutes } from "@/lib/training";
import type { AppData, ProgramDay } from "@/lib/types";
import { cx, DAY_NAMES, fmtRest, repRange, weekdayIndex } from "@/lib/utils";
import { MUSCLE_LABEL } from "@/lib/exercises";
import { LibraryBrowser } from "../Library";
import { Button, Card, Confirm, Field, IconButton, inputCls, ScreenHeader, SectionTitle, Segmented, Sheet, Stepper, toast, Toggle } from "../ui";

export function ProgramScreen({ data }: { data: AppData }) {
  const [edit, setEdit] = useState<number | null>(null);
  const [library, setLibrary] = useState(false);
  const [reset, setReset] = useState(false);
  const today = weekdayIndex();
  const reduced = data.settings.reducedVolume;
  const totalSets = data.program.days.reduce((a, d) => a + d.exercises.reduce((b, e) => b + (reduced ? reducedSets(e.sets) : e.sets), 0), 0);
  const trainingDays = data.program.days.filter((d) => d.kind === "workout" && d.exercises.length).length;

  return (
    <div>
      <ScreenHeader title="Program" subtitle={`${trainingDays}-day split · ${totalSets} working sets / week`} />
      <div className="px-4">
        <Card className="px-4">
          <Toggle
            checked={reduced}
            onChange={(v) => updateSettings({ reducedVolume: v })}
            label="Reduced volume by default"
            description="Cuts about a third of working sets. Use as a beginner, during a deload, or when fatigue builds up."
          />
        </Card>

        <SectionTitle>Weekly schedule</SectionTitle>
        <ul className="space-y-2.5">
          {data.program.days.map((d) => {
            const rest = d.kind !== "workout" || d.exercises.length === 0;
            return (
              <li key={d.weekday}>
                <button
                  type="button"
                  onClick={() => setEdit(d.weekday)}
                  className={cx("w-full rounded-3xl border bg-card p-4 text-left active:scale-[0.99]", d.weekday === today ? "border-ink-2" : "border-line/60")}
                  data-testid={`program-day-${d.weekday}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
                        {DAY_NAMES[d.weekday]}
                        {d.weekday === today && " · today"}
                      </p>
                      <p className="mt-0.5 text-[19px] font-bold">{d.name}</p>
                      <p className="text-[14px] text-ink-2">{d.focus}</p>
                    </div>
                    <ChevronRight size={20} className="text-muted" aria-hidden="true" />
                  </div>
                  {!rest && (
                    <>
                      <p className="mt-2 text-[13px] text-muted">
                        {d.exercises.length} exercises · ~{estimateMinutes(d, reduced)} min ·{" "}
                        {dayMuscles(d, data.customExercises)
                          .slice(0, 4)
                          .map((m) => MUSCLE_LABEL[m as keyof typeof MUSCLE_LABEL])
                          .join(", ")}
                      </p>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        <SectionTitle>Library</SectionTitle>
        <Button variant="secondary" className="w-full" onClick={() => setLibrary(true)}>
          <BookOpen size={18} /> Exercise library
        </Button>
        <Button variant="ghost" className="mt-2 w-full" onClick={() => setReset(true)}>
          <RotateCcw size={18} /> Restore default program
        </Button>
      </div>

      <Sheet open={edit !== null} onClose={() => setEdit(null)} full title={edit !== null ? `${DAY_NAMES[edit]} · ${data.program.days[edit].name}` : ""}>
        {edit !== null && <DayEditor data={data} day={data.program.days[edit]} onSwapped={(w) => setEdit(w)} />}
      </Sheet>
      <Sheet open={library} onClose={() => setLibrary(false)} full title="Exercise library">
        <LibraryBrowser data={data} />
      </Sheet>
      <Confirm
        open={reset}
        title="Restore default program?"
        message="Your weekly schedule, exercises, sets, reps and rest times go back to the original six-day Push/Pull/Legs plan. Workout history is not affected."
        confirmLabel="Restore"
        danger
        onCancel={() => setReset(false)}
        onConfirm={() => {
          store.update((d) => ({ ...d, program: defaultProgram() }), true);
          setReset(false);
          toast("Default program restored");
        }}
      />
    </div>
  );
}

function DayEditor({ data, day, onSwapped }: { data: AppData; day: ProgramDay; onSwapped: (weekday: number) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [swapOpen, setSwapOpen] = useState(false);
  const w = day.weekday;
  const patchDay = (fn: (d: ProgramDay) => void) => updateProgram((p) => fn(p.days[w]));

  return (
    <div className="space-y-4 pb-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Name">
          <input className={inputCls} value={day.name} onChange={(e) => patchDay((d) => void (d.name = e.target.value))} />
        </Field>
        <Field label="Focus">
          <input className={inputCls} value={day.focus} onChange={(e) => patchDay((d) => void (d.focus = e.target.value))} />
        </Field>
      </div>
      <Segmented
        label="Day type"
        value={day.kind}
        onChange={(k) => patchDay((d) => void (d.kind = k))}
        options={[
          { value: "workout", label: "Training day" },
          { value: "recovery", label: "Rest / recovery" },
        ]}
      />
      <Button variant="outline" className="w-full" onClick={() => setSwapOpen(true)}>
        <ArrowLeftRight size={18} /> Move to another weekday
      </Button>

      {day.kind === "workout" && (
        <>
          <ul className="space-y-2" aria-label="Exercises">
            {day.exercises.map((pe, i) => {
              const ex = getExercise(pe.exerciseId, data.customExercises);
              const expanded = open === pe.uid;
              const patch = (fn: (x: typeof pe) => void) =>
                patchDay((d) => {
                  const t = d.exercises.find((x) => x.uid === pe.uid);
                  if (t) fn(t);
                });
              return (
                <li key={pe.uid} className="rounded-3xl border border-line">
                  <button type="button" onClick={() => setOpen(expanded ? null : pe.uid)} className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left" aria-expanded={expanded}>
                    <span className="tnum w-5 text-[14px] text-muted">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[16px] font-semibold">{ex.name}</span>
                      <span className="tnum block text-[13px] text-muted">
                        {pe.sets} × {repRange(pe.repMin, pe.repMax, pe.repNote)} · rest {fmtRest(pe.restSec)}
                        {pe.warmupSets ? ` · ${pe.warmupSets} warm-up` : ""}
                      </span>
                    </span>
                    <ChevronDown size={18} className={cx("text-muted transition", expanded && "rotate-180")} aria-hidden="true" />
                  </button>
                  {expanded && (
                    <div className="space-y-1 border-t border-line/60 px-4 pb-4 pt-2">
                      {(
                        [
                          ["Working sets", pe.sets, 1, 10, 1, (v: number) => patch((x) => void (x.sets = v)), String],
                          ["Rep min", pe.repMin, 1, 50, 1, (v: number) => patch((x) => { x.repMin = v; if (x.repMax < v) x.repMax = v; x.repNote = undefined; }), String],
                          ["Rep max", pe.repMax, 1, 50, 1, (v: number) => patch((x) => { x.repMax = v; if (x.repMin > v) x.repMin = v; x.repNote = undefined; }), String],
                          ["Rest", pe.restSec, 15, 600, 15, (v: number) => patch((x) => void (x.restSec = v)), fmtRest],
                          ["Warm-up sets", pe.warmupSets, 0, 3, 1, (v: number) => patch((x) => void (x.warmupSets = v)), String],
                        ] as const
                      ).map(([label, value, min, max, step, on, fmt]) => (
                        <div key={label} className="flex items-center justify-between gap-2">
                          <span className="text-[15px] text-ink-2">{label}</span>
                          <Stepper label={label.toLowerCase()} value={value} min={min} max={max} step={step} onChange={on} format={fmt} />
                        </div>
                      ))}
                      <div className="flex flex-wrap gap-2 pt-2">
                        <IconButton label="Move up" disabled={i === 0} className="bg-field" onClick={() => patchDay((d) => void ([d.exercises[i - 1], d.exercises[i]] = [d.exercises[i], d.exercises[i - 1]]))}>
                          <ArrowUp size={18} />
                        </IconButton>
                        <IconButton
                          label="Move down"
                          disabled={i === day.exercises.length - 1}
                          className="bg-field"
                          onClick={() => patchDay((d) => void ([d.exercises[i + 1], d.exercises[i]] = [d.exercises[i], d.exercises[i + 1]]))}
                        >
                          <ArrowDown size={18} />
                        </IconButton>
                        <Button size="sm" className="flex-1" onClick={() => setReplacing(pe.uid)}>
                          <ArrowLeftRight size={16} /> Replace
                        </Button>
                        <IconButton label={`Remove ${ex.name}`} className="bg-danger/15 text-danger" onClick={() => patchDay((d) => void (d.exercises = d.exercises.filter((x) => x.uid !== pe.uid)))}>
                          <Trash2 size={18} />
                        </IconButton>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <Button variant="secondary" className="w-full" onClick={() => setAdding(true)}>
            <Plus size={18} /> Add exercise
          </Button>
        </>
      )}

      <Sheet open={adding} onClose={() => setAdding(false)} full title="Add exercise">
        <LibraryBrowser
          data={data}
          onPick={(ex) => {
            patchDay((d) => void d.exercises.push(makeProgramExercise(ex.id, 3, 8, 12, 0, undefined, data.customExercises, data.settings)));
            setAdding(false);
            toast(`${ex.name} added to ${day.name}`);
          }}
        />
      </Sheet>
      <Sheet open={replacing !== null} onClose={() => setReplacing(null)} full title="Replace exercise">
        {replacing && (
          <LibraryBrowser
            data={data}
            pickLabel="Use"
            highlight={getExercise(day.exercises.find((x) => x.uid === replacing)?.exerciseId ?? "", data.customExercises).alternatives}
            onPick={(ex) => {
              patchDay((d) => {
                const t = d.exercises.find((x) => x.uid === replacing);
                if (t) t.exerciseId = ex.id;
              });
              setReplacing(null);
              toast(`Replaced with ${ex.name}`);
            }}
          />
        )}
      </Sheet>
      <Sheet open={swapOpen} onClose={() => setSwapOpen(false)} title="Swap with which day?">
        <ul className="space-y-2 pb-2">
          {data.program.days
            .filter((d) => d.weekday !== w)
            .map((d) => (
              <li key={d.weekday}>
                <button
                  type="button"
                  className="flex min-h-14 w-full items-center justify-between rounded-2xl border border-line px-4 text-left"
                  onClick={() => {
                    updateProgram((p) => {
                      const a = p.days[w];
                      const b = p.days[d.weekday];
                      p.days[w] = { ...b, weekday: w };
                      p.days[d.weekday] = { ...a, weekday: d.weekday };
                    });
                    setSwapOpen(false);
                    toast(`${day.name} moved to ${DAY_NAMES[d.weekday]}`);
                    onSwapped(d.weekday);
                  }}
                >
                  <span className="text-[16px] font-semibold">{DAY_NAMES[d.weekday]}</span>
                  <span className="text-[14px] text-muted">{d.name}</span>
                </button>
              </li>
            ))}
        </ul>
      </Sheet>
    </div>
  );
}
