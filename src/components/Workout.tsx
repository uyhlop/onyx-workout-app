"use client";

import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  Disc,
  Ellipsis,
  Info,
  Link2,
  Plus,
  StickyNote,
  Timer,
  Trash2,
  TrendingUp,
  Trophy,
  Unlink,
} from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";
import * as A from "@/lib/actions";
import { getExercise } from "@/lib/exercises";
import { haptic } from "@/lib/feedback";
import { BARS, platesPerSide } from "@/lib/plates";
import { store, updateSettings } from "@/lib/store";
import { useWakeLock } from "@/lib/wakeLock";
import { skipRest } from "@/lib/timer";
import {
  fmtSeconds,
  lastPerformance,
  previousForSets,
  recommend,
  sessionPRs,
  sessionProgress,
  sessionVolume,
  volumeCtx,
  sessionWorkingSets,
  setSeconds,
  supersetLabels,
  trackingOf,
  type PRHit,
} from "@/lib/training";
import type { AppData, Session, SessionExercise, SetEntry, SetKind, Tracking } from "@/lib/types";
import { cx, fmtCompact, fmtDuration, fmtElapsed, fmtNum, fmtRest, fmtWeight, repRange } from "@/lib/utils";
import { MuscleMap } from "./MuscleMap";
import { ExerciseInfoSheet, LibraryBrowser } from "./Library";
import { Button, Confirm, Field, IconButton, inputCls, Segmented, Sheet, Stepper, toast } from "./ui";

/* ───────────── Number input ───────────── */

function NumInput({
  value,
  onCommit,
  placeholder,
  decimal,
  label,
  done,
  testId,
}: {
  value: number | null;
  onCommit: (v: number | null) => void;
  placeholder: string;
  decimal?: boolean;
  label: string;
  done: boolean;
  testId?: string;
}) {
  // While focused we show the raw draft so "62." or "" can be typed freely.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : String(value));
  return (
    <input
      type="text"
      inputMode={decimal ? "decimal" : "numeric"}
      pattern={decimal ? "[0-9]*[.,]?[0-9]*" : "[0-9]*"}
      enterKeyHint="done"
      autoComplete="off"
      aria-label={label}
      data-testid={testId}
      value={shown}
      placeholder={placeholder}
      onFocus={(e) => {
        setDraft(value === null ? "" : String(value));
        const el = e.target;
        // select() also focuses, so only run it if the user hasn't moved on.
        requestAnimationFrame(() => {
          if (document.activeElement === el) el.select();
        });
      }}
      onChange={(e) => {
        const raw = e.target.value.replace(",", ".");
        const clean = decimal ? raw.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1") : raw.replace(/[^0-9]/g, "");
        setDraft(clean);
        if (clean === "" || clean === ".") onCommit(null);
        else {
          const n = Number(clean);
          if (Number.isFinite(n)) onCommit(Math.min(n, decimal ? 2000 : 999));
        }
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className={cx(
        "tnum h-11 w-full min-w-0 rounded-xl border border-transparent text-center text-[17px] font-semibold placeholder:font-normal placeholder:text-muted focus:border-ink-2 focus:outline-none",
        done ? "bg-transparent text-ink" : "bg-field text-ink",
      )}
    />
  );
}

/* ───────────── Set row ───────────── */

const SetRow = memo(function SetRow({
  exUid,
  set,
  label,
  prev,
  repTarget,
  bodyweight,
  onOptions,
  unit,
  tracking,
  effort,
}: {
  exUid: string;
  set: SetEntry;
  label: string;
  prev: SetEntry | null;
  repTarget: string;
  bodyweight: boolean;
  onOptions: () => void;
  unit: string;
  tracking: Tracking;
  effort: "rir" | "rpe";
}) {
  const [shake, setShake] = useState(false);
  const prevSec = prev ? setSeconds(prev, tracking) : null;
  const prevAmount =
    tracking === "time" ? (prevSec != null ? fmtSeconds(prevSec) : "—") : tracking === "distance" ? (prev?.distanceM != null ? `${prev.distanceM} m` : "—") : (prev?.reps ?? "—");
  const prevText = prev ? `${prev.weight !== null ? fmtWeight(prev.weight) : "BW"} × ${prevAmount}` : "—";
  const placeholderW = prev?.weight != null ? fmtWeight(prev.weight) : bodyweight || tracking !== "reps" ? "BW" : unit;
  const placeholderR =
    tracking === "time" ? (prevSec != null ? String(prevSec) : "sec") : tracking === "distance" ? (prev?.distanceM != null ? String(prev.distanceM) : "m") : prev?.reps != null ? String(prev.reps) : repTarget;
  const amount = tracking === "time" ? setSeconds(set, tracking) : tracking === "distance" ? (set.distanceM ?? null) : set.reps;
  const amountPatch = (v: number | null): Partial<SetEntry> => (tracking === "time" ? { durationSec: v } : tracking === "distance" ? { distanceM: v } : { reps: v });
  const amountLabel = tracking === "time" ? "seconds" : tracking === "distance" ? "metres" : "reps";

  const toggle = () => {
    const vib = store.get().settings.vibration;
    if (set.done) {
      A.uncompleteSet(exUid, set.id, false);
      haptic(vib, 8);
      toast(`Set ${label} marked not done`);
      return;
    }
    const r = A.completeSet(exUid, set.id, { weight: prev?.weight ?? null, reps: prev?.reps ?? null, durationSec: prevSec, distanceM: prev?.distanceM ?? null });
    if (!r.ok) {
      setShake(true);
      setTimeout(() => setShake(false), 400);
      toast(r.reason);
      return;
    }
    haptic(vib, 15);
    const started = r.startedTimer;
    toast(`Set ${label} logged`, {
      label: "Undo",
      run: () => A.uncompleteSet(exUid, set.id, started),
    });
  };

  return (
    <div
      className={cx(
        "grid grid-cols-[44px_minmax(44px,1fr)_minmax(60px,76px)_minmax(48px,60px)_44px] items-center gap-1 rounded-2xl px-1 py-1 transition-colors sm:gap-2",
        set.done && "bg-field/70",
        shake && "animate-[pop_300ms]",
      )}
      data-testid="set-row"
      data-done={set.done}
    >
      <button
        type="button"
        onClick={onOptions}
        aria-label={`Set ${label} options${set.rir !== null ? `, ${effort === "rpe" ? `RPE ${10 - set.rir}` : `${set.rir} reps in reserve`}` : ""}`}
        className={cx(
          "flex h-11 flex-col items-center justify-center rounded-xl text-[15px] font-bold",
          set.kind === "warmup" ? "text-muted" : set.kind === "drop" ? "text-ink-2" : "text-ink",
        )}
      >
        {label}
        {set.rir !== null && <span className="text-[10px] font-semibold leading-none text-muted">{effort === "rpe" ? `RPE ${10 - set.rir}` : `RIR ${set.rir}`}</span>}
      </button>
      <button
        type="button"
        disabled={!prev || set.done}
        onClick={() => prev && A.updateSet(exUid, set.id, { weight: prev.weight, ...amountPatch(tracking === "time" ? prevSec : tracking === "distance" ? (prev.distanceM ?? null) : prev.reps) }, true)}
        className="tnum h-11 truncate text-left text-[14px] text-muted disabled:opacity-100"
        aria-label={prev ? `Previous ${prevText}. Tap to copy.` : "No previous data"}
      >
        {prevText}
      </button>
      <NumInput
        decimal
        label={`Set ${label} weight`}
        value={set.weight}
        placeholder={placeholderW}
        onCommit={(v) => A.updateSet(exUid, set.id, { weight: v })}
        done={set.done}
        testId="weight-input"
      />
      <NumInput
        label={`Set ${label} ${amountLabel}`}
        value={amount}
        placeholder={placeholderR}
        onCommit={(v) => A.updateSet(exUid, set.id, amountPatch(v))}
        done={set.done}
        testId={tracking === "reps" ? "reps-input" : tracking === "time" ? "seconds-input" : "distance-input"}
      />
      <button
        type="button"
        onClick={toggle}
        aria-pressed={set.done}
        aria-label={set.done ? `Undo set ${label}` : `Complete set ${label}`}
        data-testid="complete-set"
        className={cx(
          "flex size-11 items-center justify-center rounded-xl transition active:scale-90",
          set.done ? "animate-pop bg-ink text-on-ink" : "bg-field text-muted",
        )}
      >
        <Check size={22} strokeWidth={set.done ? 3 : 2.2} />
      </button>
    </div>
  );
});

function setLabels(sets: SetEntry[]): string[] {
  let n = 0;
  return sets.map((s) => {
    if (s.kind === "warmup") return "W";
    if (s.kind === "drop") return "D";
    n++;
    return String(n);
  });
}

/* ───────────── Exercise card ───────────── */

/** Effort is stored as reps in reserve; RPE is shown as 10 − RIR. */
export function effortText(rir: number, effort: "rir" | "rpe", top = 4): string {
  if (effort === "rpe") return rir >= top ? `≤${10 - top}` : String(10 - rir);
  return rir >= top ? `${top}+` : String(rir);
}

function RirStrip({ onPick, effort }: { onPick: (v: number) => void; effort: "rir" | "rpe" }) {
  return (
    <div className="mb-1 ml-1 mt-0.5 flex flex-wrap items-center gap-1 min-[380px]:ml-[48px]" data-testid="rir-strip">
      <span className="mr-1 text-[12px] font-semibold text-muted" title={effort === "rpe" ? "Rate of perceived exertion" : "Reps in reserve"}>
        {effort === "rpe" ? "RPE" : "RIR"}
      </span>
      {[0, 1, 2, 3, 4].map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onPick(v)}
          className="tnum min-h-11 min-w-11 shrink-0 rounded-full border border-line px-2 text-[14px] font-semibold text-ink-2 active:bg-field"
          aria-label={effort === "rpe" ? `RPE ${effortText(v, "rpe")}` : `${v}${v === 4 ? " or more" : ""} reps in reserve`}
        >
          {effortText(v, effort)}
        </button>
      ))}
    </div>
  );
}

function ExerciseCard({
  data,
  session,
  e,
  index,
  count,
  superset,
}: {
  data: AppData;
  session: Session;
  e: SessionExercise;
  index: number;
  count: number;
  superset?: string;
}) {
  const ex = getExercise(e.exerciseId, data.customExercises);
  const unit = data.settings.unit;
  const tracking = trackingOf(ex);
  const effort = data.settings.effort ?? "rir";
  const prev = useMemo(() => lastPerformance(data.sessions, e.exerciseId), [data.sessions, e.exerciseId]);
  const prevSets = useMemo(() => previousForSets(e, prev?.ex ?? null), [e, prev]);
  const rec = useMemo(() => recommend(data, e.exerciseId, e.repMax, e.targetSets, session.startedAt), [data, e.exerciseId, e.repMax, e.targetSets, session.startedAt]);
  const labels = setLabels(e.sets);
  const [menu, setMenu] = useState(false);
  const [info, setInfo] = useState(false);
  const [setOpts, setSetOpts] = useState<string | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const note = data.exerciseNotes[e.exerciseId];
  const doneCount = e.sets.filter((s) => s.done && s.kind !== "warmup").length;
  const allDone = e.sets.length > 0 && e.sets.every((s) => s.done);
  const firstWorkingDone = e.sets.some((s) => s.kind === "working" && s.done);
  const currentW = e.sets.find((s) => s.kind === "working" && !s.done)?.weight ?? null;
  const showRec = rec && !firstWorkingDone && (rec.kind !== "increase" || rec.to === null || currentW !== rec.to);
  // RIR prompt: most recently completed working/drop set without RIR
  const lastDone = [...e.sets].filter((s) => s.done && s.kind !== "warmup").sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))[0];
  const rirFor = tracking === "reps" && lastDone && lastDone.rir === null ? lastDone.id : null;
  const optSet = e.sets.find((s) => s.id === setOpts) ?? null;

  return (
    <section
      className={cx("rounded-3xl border bg-card p-3 sm:p-4", superset ? "border-ink-2/60" : "border-line/60")}
      aria-label={superset ? `${ex.name}, superset ${superset}` : ex.name}
      data-testid="exercise-card"
      data-superset={superset}
    >
      {superset && (
        <p className="mb-1 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-2">
          <Link2 size={13} aria-hidden="true" /> Superset {superset}
        </p>
      )}
      <div className="mb-2 flex items-start gap-1">
        <button type="button" onClick={() => setInfo(true)} className="flex min-h-11 min-w-0 flex-1 items-start gap-2 px-1 text-left">
          <MuscleMap primary={ex.primary} secondary={ex.secondary} size="sm" className="mt-0.5" />
          <span className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5 text-[18px] font-bold leading-snug">
            <span className={cx(allDone && "text-ink-2")}>{ex.name}</span>
            {allDone && <Check size={18} className="shrink-0 text-ok" aria-label="Exercise complete" />}
          </h3>
          <p className="tnum mt-0.5 text-[13px] text-muted">
            {e.targetSets} × {repRange(e.repMin, e.repMax, e.repNote)} · rest {fmtRest(e.restSec)} · {doneCount}/{e.sets.filter((s) => s.kind !== "warmup").length} done
            {e.substitutedFrom && ` · swapped for ${getExercise(e.substitutedFrom, data.customExercises).name}`}
          </p>
          </span>
        </button>
        <IconButton label={`${ex.name} options`} onClick={() => setMenu(true)}>
          <Ellipsis size={22} />
        </IconButton>
      </div>

      {showRec && rec && (
        <div className={cx("mb-2 flex items-center gap-2 rounded-2xl px-3 py-2", rec.kind === "increase" ? "bg-field" : "")} data-testid="recommendation">
          <TrendingUp size={16} className={cx("shrink-0", rec.kind === "increase" ? "text-ink" : "text-muted")} aria-hidden="true" />
          <p className={cx("min-w-0 flex-1 text-[13px] leading-snug", rec.kind === "increase" ? "text-ink" : "text-muted")}>{rec.message}</p>
          {rec.kind === "increase" && rec.to !== null && (
            <Button
              size="sm"
              variant="primary"
              className="shrink-0 rounded-xl px-3 text-[13px]"
              onClick={() => {
                A.applyWeight(e.uid, rec.to!);
                toast(`${ex.name}: ${fmtWeight(rec.to)} ${unit} applied to today's sets`);
              }}
            >
              Use {fmtWeight(rec.to)}
            </Button>
          )}
        </div>
      )}
      {note && (
        <p className="mb-2 flex gap-2 rounded-2xl px-3 py-1 text-[13px] text-ink-2">
          <StickyNote size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
          <span className="min-w-0 break-words">{note}</span>
        </p>
      )}
      {e.notes && <p className="mb-2 px-3 text-[13px] italic text-ink-2">Today: {e.notes}</p>}

      <div className="grid grid-cols-[44px_minmax(44px,1fr)_minmax(60px,76px)_minmax(48px,60px)_44px] gap-1 px-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted sm:gap-2" aria-hidden="true">
        <span className="text-center">Set</span>
        <span>Previous</span>
        <span className="text-center">{unit}</span>
        <span className="text-center">{tracking === "time" ? "Sec" : tracking === "distance" ? "m" : "Reps"}</span>
        <span className="text-center">✓</span>
      </div>
      <div className="space-y-1">
        {e.sets.map((s, i) => (
          <div key={s.id}>
            <SetRow
              exUid={e.uid}
              set={s}
              label={labels[i]}
              prev={prevSets[i]}
              repTarget={e.repNote ? String(e.repMax) : repRange(e.repMin, e.repMax)}
              bodyweight={!!ex.bodyweight}
              onOptions={() => setSetOpts(s.id)}
              unit={unit}
              tracking={tracking}
              effort={effort}
            />
            {rirFor === s.id && <RirStrip effort={effort} onPick={(v) => A.updateSet(e.uid, s.id, { rir: v }, true)} />}
          </div>
        ))}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1">
        <Button size="sm" variant="ghost" className="gap-1 whitespace-nowrap px-1" onClick={() => A.addSet(e.uid, "working")}>
          <Plus size={15} /> Set
        </Button>
        <Button size="sm" variant="ghost" className="gap-1 whitespace-nowrap px-1" onClick={() => A.addSet(e.uid, "warmup")}>
          <Plus size={15} /> Warm-up
        </Button>
        <Button size="sm" variant="ghost" className="gap-1 whitespace-nowrap px-1" onClick={() => A.addSet(e.uid, "drop")}>
          <Plus size={15} /> Drop set
        </Button>
      </div>

      <SetOptionsSheet
        set={optSet}
        label={optSet ? labels[e.sets.indexOf(optSet)] : ""}
        effort={effort}
        onClose={() => setSetOpts(null)}
        onKind={(k) => A.setSetKind(e.uid, optSet!.id, k)}
        onRir={(v) => A.updateSet(e.uid, optSet!.id, { rir: v }, true)}
        onDelete={() => {
          A.removeSet(e.uid, optSet!.id);
          setSetOpts(null);
        }}
      />
      <ExerciseMenu
        open={menu}
        onClose={() => setMenu(false)}
        data={data}
        e={e}
        index={index}
        count={count}
        session={session}
        onInfo={() => {
          setMenu(false);
          setInfo(true);
        }}
        onSubstitute={() => {
          setMenu(false);
          setSubOpen(true);
        }}
      />
      <ExerciseInfoSheet data={data} exerciseId={info ? e.exerciseId : null} onClose={() => setInfo(false)} />
      <SubstituteSheet open={subOpen} onClose={() => setSubOpen(false)} data={data} e={e} />
    </section>
  );
}

function SetOptionsSheet({
  set,
  label,
  effort,
  onClose,
  onKind,
  onRir,
  onDelete,
}: {
  set: SetEntry | null;
  label: string;
  effort: "rir" | "rpe";
  onClose: () => void;
  onKind: (k: SetKind) => void;
  onRir: (v: number | null) => void;
  onDelete: () => void;
}) {
  return (
    <Sheet open={!!set} onClose={onClose} title={`Set ${label}`}>
      {set && (
        <div className="space-y-5 pb-2">
          <Field label="Set type">
            <Segmented
              label="Set type"
              value={set.kind}
              onChange={onKind}
              options={[
                { value: "warmup", label: "Warm-up" },
                { value: "working", label: "Working" },
                { value: "drop", label: "Drop set" },
              ]}
            />
          </Field>
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-ink-2">{effort === "rpe" ? "Effort (RPE)" : "Reps in reserve (RIR)"}</p>
            <div className="flex flex-wrap gap-2">
              {[null, 0, 1, 2, 3, 4, 5].map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  onClick={() => onRir(v)}
                  aria-pressed={set.rir === v}
                  className={cx(
                    "tnum min-h-11 min-w-11 rounded-full border px-3 text-[15px] font-semibold",
                    set.rir === v ? "border-ink bg-ink text-on-ink" : "border-line text-ink-2",
                  )}
                >
                  {v === null ? "—" : effortText(v, effort, 5)}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[13px] leading-snug text-muted">
              {effort === "rpe"
                ? "RPE 10 = no more reps possible. Most working sets should finish around RPE 8–9."
                : "0 = no more reps possible. Most working sets should finish with 1–2 reps in reserve."}
            </p>
          </div>
          <Button variant="danger" className="w-full" onClick={onDelete}>
            <Trash2 size={18} /> Delete set
          </Button>
        </div>
      )}
    </Sheet>
  );
}

function ExerciseMenu({
  open,
  onClose,
  data,
  e,
  index,
  count,
  session,
  onInfo,
  onSubstitute,
}: {
  open: boolean;
  onClose: () => void;
  data: AppData;
  e: SessionExercise;
  index: number;
  count: number;
  session: Session;
  onInfo: () => void;
  onSubstitute: () => void;
}) {
  const ex = getExercise(e.exerciseId, data.customExercises);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const row = "flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 text-left text-[16px] active:bg-field";
  return (
    <>
      <Sheet open={open} onClose={onClose} title={ex.name}>
        <div className="pb-2">
          <button type="button" className={row} onClick={onInfo}>
            <Info size={20} className="text-ink-2" /> Technique &amp; info
          </button>
          <button type="button" className={row} onClick={onSubstitute}>
            <ArrowLeftRight size={20} className="text-ink-2" /> Substitute exercise
          </button>
          {index < count - 1 && !(e.group && session.exercises[index + 1]?.group === e.group) && (
            <button
              type="button"
              className={row}
              onClick={() => {
                A.supersetWithNext(e.uid);
                onClose();
                toast(`Superset with ${getExercise(session.exercises[index + 1].exerciseId, data.customExercises).name}`);
              }}
            >
              <Link2 size={20} className="text-ink-2" /> Superset with next exercise
            </button>
          )}
          {e.group && (
            <button
              type="button"
              className={row}
              onClick={() => {
                A.leaveSuperset(e.uid);
                onClose();
              }}
            >
              <Unlink size={20} className="text-ink-2" /> Remove from superset
            </button>
          )}
          {ex.equipment.includes("barbell") && <PlateCalculator data={data} e={e} />}
          <div className="my-2 rounded-2xl bg-field p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[15px]">
                <Timer size={18} className="text-ink-2" /> Rest
              </span>
              <Stepper label="rest time" value={e.restSec} min={15} max={600} step={15} format={fmtRest} onChange={(v) => A.setExerciseRest(e.uid, v)} />
            </div>
          </div>
          <Field label="Notes for today">
            <textarea
              className={cx(inputCls, "min-h-20 py-3")}
              value={e.notes}
              onChange={(ev) => A.setSessionExerciseNotes(e.uid, ev.target.value)}
              placeholder="e.g. Left shoulder felt tight"
            />
          </Field>
          <div className="mt-3">
            <Field label="Exercise notes (shown every session)">
              <textarea
                className={cx(inputCls, "min-h-20 py-3")}
                value={data.exerciseNotes[e.exerciseId] ?? ""}
                onChange={(ev) => A.setPersistentNote(e.exerciseId, ev.target.value)}
                placeholder="e.g. Seat 4, pin 3, grip just outside rings"
              />
            </Field>
          </div>
          <div className="mt-3 flex gap-2">
            <Button className="flex-1" disabled={index === 0} onClick={() => A.moveExercise(e.uid, -1)}>
              <ArrowUp size={18} /> Move up
            </Button>
            <Button className="flex-1" disabled={index === count - 1} onClick={() => A.moveExercise(e.uid, 1)}>
              <ArrowDown size={18} /> Move down
            </Button>
          </div>
          <Button variant="danger" className="mt-3 w-full" onClick={() => setConfirmRemove(true)}>
            <Trash2 size={18} /> Remove from workout
          </Button>
        </div>
      </Sheet>
      <Confirm
        open={confirmRemove}
        title="Remove exercise?"
        message={`${ex.name} and any sets logged for it today will be removed from this workout. Your program is not changed.`}
        confirmLabel="Remove"
        danger
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => {
          setConfirmRemove(false);
          onClose();
          A.removeExercise(e.uid);
        }}
      />
    </>
  );
}

function SubstituteSheet({ open, onClose, data, e }: { open: boolean; onClose: () => void; data: AppData; e: SessionExercise }) {
  const ex = getExercise(e.substitutedFrom ?? e.exerciseId, data.customExercises);
  const [alsoProgram, setAlsoProgram] = useState(false);
  const suggestions = [...(e.substitutedFrom ? [e.substitutedFrom] : []), ...ex.alternatives];
  return (
    <Sheet open={open} onClose={onClose} full title={`Substitute ${ex.name}`}>
      <label className="mb-3 flex min-h-12 items-center gap-3 rounded-2xl bg-field px-4 text-[15px]">
        <input type="checkbox" className="size-5 accent-[var(--ink)]" checked={alsoProgram} onChange={(ev) => setAlsoProgram(ev.target.checked)} />
        Also replace it in my program
      </label>
      <LibraryBrowser
        data={data}
        highlight={suggestions}
        pickLabel="Swap"
        onPick={(n) => {
          A.substituteExercise(e.uid, n.id, alsoProgram);
          toast(`Swapped to ${n.name}`);
          onClose();
        }}
      />
    </Sheet>
  );
}

/* ───────────── Workout screen ───────────── */

function useTick(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Plates per side for a barbell weight; defaults to today's heaviest working set. */
function PlateCalculator({ data, e }: { data: AppData; e: SessionExercise }) {
  const unit = data.settings.unit;
  const bar = data.settings.barWeight ?? BARS[unit][0];
  const top = Math.max(0, ...e.sets.filter((x) => x.kind === "working").map((x) => x.weight ?? 0));
  const [text, setText] = useState(top ? String(top) : "");
  const total = Number(text);
  const load = text && total > 0 ? platesPerSide(total, bar, unit) : null;
  return (
    <div className="my-2 rounded-2xl bg-field p-3" data-testid="plate-calculator">
      <p className="flex items-center gap-2 text-[15px]">
        <Disc size={18} className="text-ink-2" /> Plates
      </p>
      <div className="mt-2 flex items-end gap-2">
        <Field label={`Total (${unit})`}>
          <input className={cx(inputCls, "w-28")} inputMode="decimal" value={text} onChange={(ev) => setText(ev.target.value.replace(/[^0-9.]/g, ""))} />
        </Field>
        <Segmented
          label="Bar weight"
          className="flex-1"
          options={BARS[unit].map((b) => ({ value: String(b), label: `${b} bar` }))}
          value={String(bar)}
          onChange={(v) => updateSettings({ barWeight: Number(v) })}
        />
      </div>
      {load && (
        <p className="tnum mt-2 text-[15px]" aria-live="polite" data-testid="plate-result">
          {total < bar ? (
            `Less than the ${bar} ${unit} bar.`
          ) : load.perSide.length === 0 ? (
            "Just the bar."
          ) : (
            <>
              Each side: <span className="font-semibold">{load.perSide.join(" + ")}</span>
              {load.remainder > 0 && <span className="text-muted"> (makes {load.achieved} {unit}, {load.remainder} short)</span>}
            </>
          )}
        </p>
      )}
    </div>
  );
}

export function WorkoutView({ data, session, onFinished }: { data: AppData; session: Session; onFinished: (r: { s: Session; prs: PRHit[] }) => void }) {
  const now = useTick();
  const { total, done } = sessionProgress(session);
  const [finishOpen, setFinishOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const groups = useMemo(() => supersetLabels(session), [session]);
  useWakeLock(data.settings.keepAwake);

  const finish = () => {
    setFinishOpen(false);
    const s = A.finishWorkout();
    if (s) {
      const all = store.get().sessions;
      onFinished({ s, prs: sessionPRs(s, all) });
    }
  };

  return (
    <div>
      <header className="sticky top-0 z-30 border-b border-line/60 bg-bg/90 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+10px)] backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="tnum text-[13px] font-medium text-muted">
              <span data-testid="elapsed">{fmtElapsed(now - session.startedAt)}</span> · {done}/{total} sets
              {session.reducedVolume && " · reduced volume"}
            </p>
            <h1 className="truncate text-[22px] font-bold leading-tight">{session.dayName}</h1>
          </div>
          <Button variant="primary" size="sm" onClick={() => setFinishOpen(true)} data-testid="finish-workout">
            Finish
          </Button>
        </div>
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
          <div className="h-full rounded-full bg-ink transition-[width] duration-300" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        </div>
      </header>

      <div className="space-y-3 px-3 pt-3 sm:px-4">
        {session.exercises.map((e, i) => (
          <ExerciseCard key={e.uid} data={data} session={session} e={e} index={i} count={session.exercises.length} superset={e.group ? groups.get(e.group) : undefined} />
        ))}
        {session.exercises.length === 0 && <p className="py-10 text-center text-muted">No exercises yet. Add one below.</p>}
        <Button variant="outline" className="w-full" onClick={() => setAddOpen(true)}>
          <Plus size={18} /> Add exercise
        </Button>
        <Field label="Workout notes">
          <textarea
            className={cx(inputCls, "min-h-16 py-3")}
            value={session.notes}
            onChange={(ev) => A.setWorkoutNotes(ev.target.value)}
            placeholder="Optional: how it felt, gym, anything to remember"
            data-testid="workout-notes"
          />
        </Field>
        <Button variant="primary" size="lg" className="w-full" onClick={() => setFinishOpen(true)}>
          Finish workout
        </Button>
        <Button variant="ghost" className="w-full text-danger" onClick={() => setDiscardOpen(true)}>
          Discard workout
        </Button>
      </div>

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} full title="Add exercise">
        <LibraryBrowser
          data={data}
          onPick={(ex) => {
            A.addExerciseToSession(ex.id);
            setAddOpen(false);
            toast(`${ex.name} added`);
          }}
        />
      </Sheet>
      <FinishConfirm open={finishOpen} session={session} onCancel={() => setFinishOpen(false)} onConfirm={finish} onDiscard={() => {
        setFinishOpen(false);
        setDiscardOpen(true);
      }} />
      <Confirm
        open={discardOpen}
        title="Discard workout?"
        message="All sets logged in this session will be deleted. This cannot be undone."
        confirmLabel="Discard"
        danger
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          skipRest();
          A.discardWorkout();
          toast("Workout discarded");
        }}
      />
    </div>
  );
}

function FinishConfirm({ open, session, onCancel, onConfirm, onDiscard }: { open: boolean; session: Session; onCancel: () => void; onConfirm: () => void; onDiscard: () => void }) {
  const { total, done } = sessionProgress(session);
  const left = total - done;
  if (open && done === 0) {
    return (
      <Confirm
        open
        title="Nothing logged yet"
        message="You haven't completed any sets. Discard this workout instead?"
        confirmLabel="Discard"
        danger
        onCancel={onCancel}
        onConfirm={onDiscard}
      />
    );
  }
  return (
    <Confirm
      open={open}
      title="Finish workout?"
      message={left > 0 ? `${left} unlogged set${left === 1 ? "" : "s"} will not be saved. Completed sets are kept.` : "Great work — all sets are logged."}
      confirmLabel="Finish"
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

export function SummarySheet({ data, summary, onClose }: { data: AppData; summary: { s: Session; prs: PRHit[] } | null; onClose: () => void }) {
  const s = summary?.s;
  const unit = data.settings.unit;
  return (
    <Sheet
      open={!!summary}
      onClose={onClose}
      title="Workout complete"
      footer={
        <Button variant="primary" className="w-full" onClick={onClose}>
          Done
        </Button>
      }
    >
      {s && summary && (
        <div className="pb-2" data-testid="summary">
          <p className="text-[15px] text-ink-2">{s.dayName}</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {[
              ["Duration", fmtDuration((s.endedAt ?? s.startedAt) - s.startedAt)],
              ["Sets", String(sessionWorkingSets(s))],
              ["Volume", `${fmtCompact(sessionVolume(s, volumeCtx(data)))} ${unit}`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-field p-3">
                <p className="text-[12px] text-muted">{k}</p>
                <p className="tnum text-[17px] font-bold">{v}</p>
              </div>
            ))}
          </div>
          {summary.prs.length > 0 && (
            <section className="mt-5">
              <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">
                <Trophy size={14} /> Personal records
              </h3>
              <ul className="space-y-2">
                {summary.prs.map((p, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 rounded-2xl border border-line px-3 py-2.5 text-[15px]">
                    <span className="min-w-0 truncate">{getExercise(p.exerciseId, data.customExercises).name}</span>
                    <span className="tnum shrink-0 font-semibold">
                      {p.type === "weight" && `${fmtWeight(p.value)} ${unit}`}
                      {p.type === "e1rm" && `e1RM ${fmtNum(p.value, 1)}`}
                      {p.type === "reps" && `${p.value} reps`}
                      {p.type === "time" && fmtSeconds(p.value)}
                      {p.type === "distance" && `${p.value} m`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="mt-5 text-[14px] leading-relaxed text-muted">
            Saved to this device. Next session, weights are pre-filled from today, and suggestions appear where you earned an increase.
          </p>
        </div>
      )}
    </Sheet>
  );
}
