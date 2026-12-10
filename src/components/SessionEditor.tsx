"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { updateSession } from "@/lib/actions";
import { getExercise } from "@/lib/exercises";
import { setSeconds, trackingOf } from "@/lib/training";
import type { AppData, Session, SetEntry, SetKind, Tracking } from "@/lib/types";
import { cx, uid } from "@/lib/utils";
import { Button, Field, inputCls, toast } from "./ui";

const KIND_NEXT: Record<SetKind, SetKind> = { working: "warmup", warmup: "drop", drop: "working" };

function toLocalInput(t: number): string {
  const d = new Date(t);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function parseNum(v: string, max: number): number | null {
  const t = v.replace(",", ".").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null;
}

function Cell({ value, onChange, label, decimal }: { value: number | null | undefined; onChange: (v: number | null) => void; label: string; decimal?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      inputMode={decimal ? "decimal" : "numeric"}
      className="tnum h-11 w-full min-w-0 rounded-xl bg-field text-center text-[16px] font-semibold focus:outline-none focus:ring-1 focus:ring-ink-2"
      value={draft ?? (value == null ? "" : String(value))}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(parseNum(e.target.value, decimal ? 2000 : 100000));
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

/** Amount column for a set: reps, seconds or metres depending on the exercise. */
function amountOf(s: SetEntry, tracking: Tracking): number | null {
  if (tracking === "time") return setSeconds(s, tracking);
  if (tracking === "distance") return s.distanceM ?? null;
  return s.reps;
}

function withAmount(s: SetEntry, tracking: Tracking, v: number | null): SetEntry {
  if (tracking === "time") return { ...s, durationSec: v, reps: s.durationSec == null && s.reps != null ? null : s.reps };
  if (tracking === "distance") return { ...s, distanceM: v };
  return { ...s, reps: v };
}

/**
 * Edit a finished workout in place: start time, duration, sets, effort and
 * notes. Sets without a value are dropped on save; a workout must keep at
 * least one logged set (delete it instead otherwise).
 */
export function SessionEditor({ data, session, onDone }: { data: AppData; session: Session; onDone: () => void }) {
  const [draft, setDraft] = useState<Session>(() => structuredClone(session));
  const [start, setStart] = useState(() => toLocalInput(session.startedAt));
  const [minutes, setMinutes] = useState(() => String(Math.max(1, Math.round(((session.endedAt ?? session.startedAt) - session.startedAt) / 60000))));
  const unit = data.settings.unit;
  const effort = data.settings.effort ?? "rir";

  const editSet = (exUid: string, setId: string, fn: (s: SetEntry) => SetEntry) =>
    setDraft((d) => ({ ...d, exercises: d.exercises.map((e) => (e.uid === exUid ? { ...e, sets: e.sets.map((s) => (s.id === setId ? fn(s) : s)) } : e)) }));

  const save = () => {
    const startedAt = new Date(start).getTime();
    const mins = parseNum(minutes, 24 * 60);
    if (!Number.isFinite(startedAt)) return toast("Enter a valid start time.");
    if (!mins || mins <= 0) return toast("Enter the duration in minutes.");
    if (startedAt > Date.now() + 10 * 60000) return toast("The start time is in the future.");
    const exercises = draft.exercises
      .map((e) => {
        const tracking = trackingOf(getExercise(e.exerciseId, data.customExercises));
        const sets = e.sets.filter((s) => {
          const a = amountOf(s, tracking);
          return a !== null && a > 0;
        });
        return { ...e, sets: sets.map((s) => ({ ...s, done: true, completedAt: s.completedAt ?? startedAt })) };
      })
      .filter((e) => e.sets.length > 0);
    if (exercises.length === 0) return toast("Nothing left to save. Delete the workout instead.");
    updateSession(session.id, { ...draft, exercises, startedAt, endedAt: startedAt + Math.round(mins * 60000) });
    toast("Workout updated");
    onDone();
  };

  return (
    <div className="space-y-4 pb-4" data-testid="session-editor">
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
        <Field label="Started">
          <input type="datetime-local" className={`${inputCls} min-w-0`} value={start} onChange={(e) => setStart(e.target.value)} aria-label="Start time" />
        </Field>
        <Field label="Minutes">
          <input className={inputCls} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-label="Duration in minutes" />
        </Field>
      </div>
      {draft.exercises.map((e) => {
        const ex = getExercise(e.exerciseId, data.customExercises);
        const tracking = trackingOf(ex);
        let n = 0;
        return (
          <section key={e.uid} className="rounded-2xl border border-line p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="min-w-0 truncate text-[16px] font-bold">{ex.name}</h3>
              <button
                type="button"
                className="flex size-11 items-center justify-center rounded-full text-muted active:bg-field"
                aria-label={`Remove ${ex.name}`}
                onClick={() => setDraft((d) => ({ ...d, exercises: d.exercises.filter((x) => x.uid !== e.uid) }))}
              >
                <Trash2 size={18} />
              </button>
            </div>
            <div className="mt-1 grid grid-cols-[44px_1fr_1fr_52px_44px] gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted" aria-hidden="true">
              <span className="text-center">Set</span>
              <span className="text-center">{unit}</span>
              <span className="text-center">{tracking === "time" ? "Sec" : tracking === "distance" ? "m" : "Reps"}</span>
              <span className="text-center">{effort === "rpe" ? "RPE" : "RIR"}</span>
              <span />
            </div>
            <div className="mt-1 space-y-1">
              {e.sets.map((s) => {
                const label = s.kind === "warmup" ? "W" : s.kind === "drop" ? "D" : String(++n);
                return (
                  <div key={s.id} className="grid grid-cols-[44px_1fr_1fr_52px_44px] items-center gap-1" data-testid="edit-set-row">
                    <button
                      type="button"
                      className={cx("h-11 rounded-xl text-[15px] font-bold", s.kind === "warmup" ? "text-muted" : "text-ink")}
                      aria-label={`Set ${label}, ${s.kind}. Tap to change type.`}
                      onClick={() => editSet(e.uid, s.id, (x) => ({ ...x, kind: KIND_NEXT[x.kind] }))}
                    >
                      {label}
                    </button>
                    <Cell decimal label={`Set ${label} weight`} value={s.weight} onChange={(v) => editSet(e.uid, s.id, (x) => ({ ...x, weight: v }))} />
                    <Cell
                      label={`Set ${label} ${tracking === "time" ? "seconds" : tracking === "distance" ? "metres" : "reps"}`}
                      value={amountOf(s, tracking)}
                      onChange={(v) => editSet(e.uid, s.id, (x) => withAmount(x, tracking, v))}
                    />
                    <Cell
                      label={`Set ${label} ${effort === "rpe" ? "RPE" : "reps in reserve"}`}
                      value={s.rir == null ? null : effort === "rpe" ? 10 - s.rir : s.rir}
                      onChange={(v) => editSet(e.uid, s.id, (x) => ({ ...x, rir: v == null ? null : Math.max(0, Math.min(10, effort === "rpe" ? 10 - v : v)) }))}
                    />
                    <button
                      type="button"
                      className="flex size-11 items-center justify-center rounded-xl text-muted active:bg-field"
                      aria-label={`Delete set ${label}`}
                      onClick={() => setDraft((d) => ({ ...d, exercises: d.exercises.map((x) => (x.uid === e.uid ? { ...x, sets: x.sets.filter((y) => y.id !== s.id) } : x)) }))}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
            <Button
              size="sm"
              variant="ghost"
              className="mt-1 w-full"
              onClick={() =>
                setDraft((d) => ({
                  ...d,
                  exercises: d.exercises.map((x) => {
                    if (x.uid !== e.uid) return x;
                    const last = x.sets[x.sets.length - 1];
                    return { ...x, sets: [...x.sets, { id: uid(), kind: "working", weight: last?.weight ?? null, reps: null, rir: null, done: true }] };
                  }),
                }))
              }
            >
              <Plus size={15} /> Set
            </Button>
          </section>
        );
      })}
      <Field label="Workout notes">
        <textarea className={cx(inputCls, "min-h-16 py-3")} value={draft.notes} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="primary" onClick={save} data-testid="save-session">
          Save changes
        </Button>
      </div>
    </div>
  );
}
