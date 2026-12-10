"use client";

import { Check, ChevronRight, Plus, Search } from "lucide-react";
import { MuscleMap } from "./MuscleMap";
import { useMemo, useState } from "react";
import { allExercises, EQUIPMENT_LABEL, getExercise, isAvailable, MUSCLE_LABEL } from "@/lib/exercises";
import { restFor } from "@/lib/program";
import { store } from "@/lib/store";
import { computeRecords, e1rm, exerciseHistory, fmtSeconds, isCounted, setSeconds, trackingOf } from "@/lib/training";
import type { AppData, Equipment, ExerciseDef, LoadClass, Muscle, Tracking } from "@/lib/types";
import { cx, fmtDate, fmtNum, fmtRest, uid } from "@/lib/utils";
import { Button, Chip, Field, inputCls, Segmented, Sheet, toast } from "./ui";

const MUSCLE_GROUPS: { label: string; muscles: Muscle[] }[] = [
  { label: "Chest", muscles: ["chest"] },
  { label: "Shoulders", muscles: ["front-delts", "side-delts", "rear-delts"] },
  { label: "Back", muscles: ["lats", "upper-back", "traps"] },
  { label: "Arms", muscles: ["biceps", "triceps", "forearms"] },
  { label: "Legs", muscles: ["quads", "hamstrings", "glutes", "adductors", "calves"] },
  { label: "Core", muscles: ["abs", "obliques", "hip-flexors"] },
];

/** Browse (onPick undefined → opens info) or pick an exercise. */
export function LibraryBrowser({
  data,
  onPick,
  highlight,
  pickLabel = "Add",
}: {
  data: AppData;
  onPick?: (ex: ExerciseDef) => void;
  highlight?: string[];
  pickLabel?: string;
}) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [eqFilter, setEqFilter] = useState<Equipment | null>(null);
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  const [info, setInfo] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const g = MUSCLE_GROUPS.find((x) => x.label === group);
    return allExercises(data.customExercises)
      .filter((e) => !ql || e.name.toLowerCase().includes(ql))
      .filter((e) => !g || e.primary.some((m) => g.muscles.includes(m)))
      .filter((e) => !eqFilter || e.equipment.includes(eqFilter))
      .filter((e) => !onlyAvailable || isAvailable(e, data.settings.equipment))
      .sort((a, b) => {
        const ha = highlight?.includes(a.id) ? 0 : 1;
        const hb = highlight?.includes(b.id) ? 0 : 1;
        return ha - hb || a.name.localeCompare(b.name);
      });
  }, [q, group, eqFilter, onlyAvailable, data.customExercises, data.settings.equipment, highlight]);

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-5 bg-card px-5 pb-3 pt-1">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search exercises"
            aria-label="Search exercises"
            className={cx(inputCls, "pl-11")}
            enterKeyHint="search"
          />
        </div>
        <div className="no-scrollbar -mx-5 mt-3 flex gap-2 overflow-x-auto px-5">
          <Chip active={group === null} onClick={() => setGroup(null)}>
            All
          </Chip>
          {MUSCLE_GROUPS.map((g) => (
            <Chip key={g.label} active={group === g.label} onClick={() => setGroup(group === g.label ? null : g.label)}>
              {g.label}
            </Chip>
          ))}
        </div>
        <div className="no-scrollbar -mx-5 mt-2 flex gap-2 overflow-x-auto px-5">
          <Chip active={onlyAvailable} onClick={() => setOnlyAvailable(!onlyAvailable)}>
            {onlyAvailable && <Check size={14} />} My gym
          </Chip>
          {(Object.keys(EQUIPMENT_LABEL) as Equipment[]).map((e) => (
            <Chip key={e} active={eqFilter === e} onClick={() => setEqFilter(eqFilter === e ? null : e)}>
              {EQUIPMENT_LABEL[e]}
            </Chip>
          ))}
        </div>
      </div>
      <ul className="divide-y divide-line/60" aria-label="Exercises">
        {list.map((e) => (
          <li key={e.id} className="flex items-center gap-2">
            <MuscleMap primary={e.primary} secondary={e.secondary} size="sm" />
            <button type="button" onClick={() => setInfo(e.id)} className="flex min-h-16 min-w-0 flex-1 flex-col justify-center py-2 text-left">
              <span className="flex items-center gap-2 text-[16px] font-semibold">
                <span className="truncate">{e.name}</span>
                {highlight?.includes(e.id) && <span className="shrink-0 rounded-full bg-field px-2 py-0.5 text-[11px] text-ink-2">Suggested</span>}
              </span>
              <span className="truncate text-[13px] text-muted">
                {e.primary.map((m) => MUSCLE_LABEL[m]).join(", ") || "Custom"} · {e.equipment.map((x) => EQUIPMENT_LABEL[x]).join(", ") || "Any"}
              </span>
            </button>
            {onPick ? (
              <Button size="sm" variant="secondary" onClick={() => onPick(e)} aria-label={`${pickLabel} ${e.name}`}>
                {pickLabel}
              </Button>
            ) : (
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            )}
          </li>
        ))}
      </ul>
      {list.length === 0 && <p className="py-8 text-center text-muted">No exercises match these filters.</p>}
      <Button variant="outline" className="mt-4 w-full" onClick={() => setCreating(true)}>
        <Plus size={18} /> Create custom exercise
      </Button>
      <ExerciseInfoSheet data={data} exerciseId={info} onClose={() => setInfo(null)} onPick={onPick} pickLabel={pickLabel} />
      <CustomExerciseSheet open={creating} onClose={() => setCreating(false)} initialName={q} />
    </div>
  );
}

function CustomExerciseSheet({ open, onClose, initialName }: { open: boolean; onClose: () => void; initialName: string }) {
  return (
    <Sheet open={open} onClose={onClose} title="Custom exercise">
      {open && <CustomExerciseForm onDone={onClose} initialName={initialName} />}
    </Sheet>
  );
}

function CustomExerciseForm({ onDone, initialName }: { onDone: () => void; initialName: string }) {
  const [name, setName] = useState(initialName);
  const [muscle, setMuscle] = useState<Muscle>("chest");
  const [equipment, setEquipment] = useState<Equipment>("machine");
  const [loadClass, setLoadClass] = useState<LoadClass>("isolation");
  const [tracking, setTracking] = useState<Tracking>("reps");
  const save = () => {
    const n = name.trim();
    if (!n) return toast("Give the exercise a name.");
    const region: ExerciseDef["region"] = ["quads", "hamstrings", "glutes", "adductors", "calves"].includes(muscle) ? "lower" : ["abs", "obliques", "hip-flexors"].includes(muscle) ? "core" : "upper";
    const ex: ExerciseDef = {
      id: `custom-${uid()}`,
      name: n,
      loadClass,
      region,
      primary: [muscle],
      secondary: [],
      equipment: [equipment],
      instructions: [],
      mistakes: [],
      safety: [],
      alternatives: [],
      custom: true,
      ...(tracking !== "reps" ? { tracking, bodyweight: true } : {}),
    };
    store.update((d) => ({ ...d, customExercises: [...d.customExercises, ex] }), true);
    toast(`${n} added to your library`);
    onDone();
  };
  return (
    <div className="space-y-4 pb-2">
      <Field label="Name">
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pendulum squat" />
      </Field>
      <Field label="Primary muscle">
        <select className={inputCls} value={muscle} onChange={(e) => setMuscle(e.target.value as Muscle)}>
          {(Object.keys(MUSCLE_LABEL) as Muscle[]).map((m) => (
            <option key={m} value={m}>
              {MUSCLE_LABEL[m]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Equipment">
        <select className={inputCls} value={equipment} onChange={(e) => setEquipment(e.target.value as Equipment)}>
          {(Object.keys(EQUIPMENT_LABEL) as Equipment[]).map((m) => (
            <option key={m} value={m}>
              {EQUIPMENT_LABEL[m]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Type (sets default rest)">
        <Segmented
          label="Exercise type"
          value={loadClass}
          onChange={setLoadClass}
          options={[
            { value: "heavy", label: "Heavy" },
            { value: "moderate", label: "Compound" },
            { value: "isolation", label: "Isolation" },
          ]}
        />
      </Field>
      <Field label="Each set records">
        <Segmented
          label="Set tracking"
          value={tracking}
          onChange={setTracking}
          options={[
            { value: "reps", label: "Weight × reps" },
            { value: "time", label: "Time" },
            { value: "distance", label: "Distance" },
          ]}
        />
      </Field>
      <Button variant="primary" className="w-full" onClick={save}>
        Save exercise
      </Button>
    </div>
  );
}

function List({ title, items, ordered }: { title: string; items: string[]; ordered?: boolean }) {
  if (!items.length) return null;
  const Tag = ordered ? "ol" : "ul";
  return (
    <section className="mt-6">
      <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">{title}</h3>
      <Tag className={cx("space-y-2 text-[15px] leading-relaxed text-ink-2", ordered ? "list-decimal pl-5" : "list-disc pl-5")}>
        {items.map((t, i) => (
          <li key={i} className="pl-1">
            {t}
          </li>
        ))}
      </Tag>
    </section>
  );
}

export function ExerciseInfoSheet({
  data,
  exerciseId,
  onClose,
  onPick,
  pickLabel,
}: {
  data: AppData;
  exerciseId: string | null;
  onClose: () => void;
  onPick?: (ex: ExerciseDef) => void;
  pickLabel?: string;
}) {
  const [stack, setStack] = useState<string[]>([]);
  const current = stack[stack.length - 1] ?? exerciseId;
  const close = () => {
    setStack([]);
    onClose();
  };
  return (
    <Sheet
      open={!!exerciseId}
      onClose={close}
      full
      title={current ? getExercise(current, data.customExercises).name : ""}
      footer={
        onPick && current ? (
          <Button
            variant="primary"
            className="w-full"
            onClick={() => {
              onPick(getExercise(current, data.customExercises));
              close();
            }}
          >
            {pickLabel ?? "Choose"} {getExercise(current, data.customExercises).name}
          </Button>
        ) : undefined
      }
    >
      {current && <ExerciseInfo data={data} id={current} onOpen={(id) => setStack([...stack, id])} />}
    </Sheet>
  );
}

function ExerciseInfo({ data, id, onOpen }: { data: AppData; id: string; onOpen: (id: string) => void }) {
  const ex = getExercise(id, data.customExercises);
  const rec = useMemo(() => computeRecords(data.sessions).get(id), [data.sessions, id]);
  const unit = data.settings.unit;
  const loadLabel = ex.loadClass === "heavy" ? "Heavy compound" : ex.loadClass === "moderate" ? "Compound" : "Isolation";
  const restRange = ex.loadClass === "heavy" ? "2–3 min" : ex.loadClass === "moderate" ? "90 s–2 min" : "60–90 s";
  return (
    <div className="pb-4">
      <MuscleMap primary={ex.primary} secondary={ex.secondary} className="mb-4 rounded-3xl bg-field py-4" />
      <div className="flex flex-wrap gap-1.5">
        {ex.primary.map((m) => (
          <Chip key={m} active>
            {MUSCLE_LABEL[m]}
          </Chip>
        ))}
        {ex.secondary.map((m) => (
          <Chip key={m}>{MUSCLE_LABEL[m]}</Chip>
        ))}
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-field p-3">
          <dt className="text-[12px] text-muted">Type</dt>
          <dd className="text-[15px] font-semibold">{loadLabel}</dd>
        </div>
        <div className="rounded-2xl bg-field p-3">
          <dt className="text-[12px] text-muted">Recommended rest</dt>
          <dd className="text-[15px] font-semibold">
            {restRange}
            <span className="block text-[12px] font-normal text-muted">Your default: {fmtRest(restFor(ex.loadClass, data.settings))}</span>
          </dd>
        </div>
        <div className="col-span-2 rounded-2xl bg-field p-3">
          <dt className="text-[12px] text-muted">Equipment</dt>
          <dd className="text-[15px] font-semibold">{ex.equipment.map((e) => EQUIPMENT_LABEL[e]).join(" · ") || "Not specified"}</dd>
        </div>
      </dl>
      {rec && (
        <section className="mt-6">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Your records</h3>
          <div className="grid grid-cols-2 gap-3">
            {rec.bestE1rm && (
              <div className="rounded-2xl border border-line p-3">
                <p className="text-[12px] text-muted">Est. 1RM</p>
                <p className="tnum text-[17px] font-bold">
                  {fmtNum(rec.bestE1rm.value, 1)} {unit}
                </p>
                <p className="text-[12px] text-muted">{fmtDate(rec.bestE1rm.at)}</p>
              </div>
            )}
            {rec.bestWeight && (
              <div className="rounded-2xl border border-line p-3">
                <p className="text-[12px] text-muted">Heaviest set</p>
                <p className="tnum text-[17px] font-bold">
                  {fmtNum(rec.bestWeight.value, 2)} × {rec.bestWeight.reps}
                </p>
                <p className="text-[12px] text-muted">{fmtDate(rec.bestWeight.at)}</p>
              </div>
            )}
            {rec.longestHold && (
              <div className="rounded-2xl border border-line p-3">
                <p className="text-[12px] text-muted">Longest hold</p>
                <p className="tnum text-[17px] font-bold">{fmtSeconds(rec.longestHold.value)}</p>
                <p className="text-[12px] text-muted">{fmtDate(rec.longestHold.at)}</p>
              </div>
            )}
            {rec.longestDistance && (
              <div className="rounded-2xl border border-line p-3">
                <p className="text-[12px] text-muted">Longest distance</p>
                <p className="tnum text-[17px] font-bold">{fmtNum(rec.longestDistance.value)} m</p>
                <p className="text-[12px] text-muted">{fmtDate(rec.longestDistance.at)}</p>
              </div>
            )}
            {rec.mostReps && trackingOf(ex) === "reps" && (
              <div className="rounded-2xl border border-line p-3">
                <p className="text-[12px] text-muted">Most reps</p>
                <p className="tnum text-[17px] font-bold">{rec.mostReps.value}</p>
                <p className="text-[12px] text-muted">{fmtDate(rec.mostReps.at)}</p>
              </div>
            )}
            <div className="rounded-2xl border border-line p-3">
              <p className="text-[12px] text-muted">Sessions</p>
              <p className="tnum text-[17px] font-bold">{rec.sessions}</p>
            </div>
          </div>
        </section>
      )}
      <RecentSessions data={data} id={id} />
      <List title="How to" items={ex.instructions} ordered />
      <List title="Common mistakes" items={ex.mistakes} />
      <List title="Safety" items={ex.safety} />
      {ex.custom && !ex.instructions.length && <p className="mt-6 text-[15px] text-muted">Custom exercise. Add your own cues in the exercise notes during a workout.</p>}
      {ex.alternatives.length > 0 && (
        <section className="mt-6">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Alternatives</h3>
          <ul className="divide-y divide-line/60 rounded-2xl border border-line">
            {ex.alternatives.map((a) => {
              const alt = getExercise(a, data.customExercises);
              const ok = isAvailable(alt, data.settings.equipment);
              return (
                <li key={a}>
                  <button type="button" onClick={() => onOpen(a)} className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-2 text-left">
                    <span className="text-[15px]">
                      {alt.name}
                      {!ok && <span className="ml-2 text-[12px] text-muted">not in your gym</span>}
                    </span>
                    <ChevronRight size={16} className="text-muted" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The last few times this exercise was trained: date, sets, best estimated 1RM. */
function RecentSessions({ data, id }: { data: AppData; id: string }) {
  const tracking = trackingOf(getExercise(id, data.customExercises));
  const hist = useMemo(() => exerciseHistory(data.sessions, id, 8), [data.sessions, id]);
  if (!hist.length) return null;
  return (
    <section className="mt-6" data-testid="exercise-history">
      <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">History</h3>
      <ul className="divide-y divide-line/60 rounded-2xl border border-line">
        {hist.map(({ session, ex }) => {
          const sets = ex.sets.filter(isCounted);
          const text = sets
            .map((s) => {
              const w = s.weight != null ? fmtNum(s.weight, 2) : "BW";
              if (tracking === "time") return `${w} × ${fmtSeconds(setSeconds(s, tracking))}`;
              if (tracking === "distance") return `${w} × ${s.distanceM ?? "—"} m`;
              return `${w} × ${s.reps ?? "—"}`;
            })
            .join(", ");
          const best = Math.max(0, ...sets.map((s) => e1rm(s.weight, s.reps)));
          return (
            <li key={session.id} className="flex items-baseline gap-3 px-3 py-2.5">
              <span className="w-16 shrink-0 text-[13px] text-muted">{fmtDate(session.startedAt, { month: "short", day: "numeric" })}</span>
              <span className="tnum min-w-0 flex-1 text-[14px]">{text}</span>
              {best > 0 && <span className="tnum shrink-0 text-[12px] text-muted">est. 1RM {fmtNum(best)}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
