"use client";

import { Bike, Flame, HeartPulse, Utensils, History as HistoryIcon, Pencil, Plus, Thermometer, Trash2, Trophy } from "lucide-react";
import { useMemo, useState } from "react";
import { deleteSession } from "@/lib/actions";
import { getExercise } from "@/lib/exercises";
import { store } from "@/lib/store";
import { e1rm, fmtSeconds, isCounted, sessionDuration, sessionPRs, sessionVolume, sessionWorkingSets, setSeconds, trackingOf, volumeCtx } from "@/lib/training";
import type { Activity, AppData, Session } from "@/lib/types";
import { cx, fmtCompact, fmtDate, fmtDuration, fmtNum, fmtWeight } from "@/lib/utils";
import { ActivitySheet, type ActivityKind } from "../ActivityLog";
import { SessionEditor } from "../SessionEditor";
import { MEAL_LABEL } from "../Calories";
import { Button, Card, Confirm, Empty, ScreenHeader, Segmented, Sheet, toast } from "../ui";

export function HistoryScreen({ data }: { data: AppData }) {
  const [view, setView] = useState<"workouts" | "activity">("workouts");
  const [open, setOpen] = useState<string | null>(null);
  const [log, setLog] = useState<ActivityKind | null>(null);
  const sessions = useMemo(() => [...data.sessions].sort((a, b) => b.startedAt - a.startedAt), [data.sessions]);
  const groups = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of sessions) {
      const k = new Date(s.startedAt).toLocaleDateString(undefined, { month: "long", year: "numeric" });
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return [...m.entries()];
  }, [sessions]);
  const session = sessions.find((s) => s.id === open) ?? null;
  const unit = data.settings.unit;

  return (
    <div>
      <ScreenHeader
        title="History"
        right={
          <Button size="sm" variant="secondary" onClick={() => setLog("cardio")}>
            <Plus size={16} /> Log
          </Button>
        }
      />
      <div className="px-4">
        <Segmented
          label="History view"
          value={view}
          onChange={setView}
          options={[
            { value: "workouts", label: `Workouts (${sessions.length})` },
            { value: "activity", label: `Activity (${data.activities.length})` },
          ]}
        />
        {view === "workouts" &&
          (sessions.length === 0 ? (
            <Empty icon={<HistoryIcon size={26} />} title="No workouts yet">
              Finished workouts appear here with every set you logged.
            </Empty>
          ) : (
            groups.map(([month, list]) => (
              <section key={month} className="mt-6">
                <h2 className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">{month}</h2>
                <ul className="space-y-2">
                  {list.map((s) => (
                    <li key={s.id}>
                      <button type="button" onClick={() => setOpen(s.id)} className="w-full rounded-3xl border border-line/60 bg-card p-4 text-left active:scale-[0.99]" data-testid="history-item">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="truncate text-[17px] font-bold">{s.dayName}</p>
                          <p className="shrink-0 text-[13px] text-muted">{fmtDate(s.startedAt)}</p>
                        </div>
                        <p className="tnum mt-1 text-[14px] text-ink-2">
                          {fmtDuration(sessionDuration(s))} · {sessionWorkingSets(s)} sets · {fmtCompact(sessionVolume(s, volumeCtx(data)))} {unit}
                        </p>
                        <p className="mt-1 truncate text-[13px] text-muted">{s.exercises.map((e) => getExercise(e.exerciseId, data.customExercises).name).join(" · ")}</p>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          ))}
        {view === "activity" && <ActivityList data={data} />}
      </div>
      <SessionSheet data={data} session={session} onClose={() => setOpen(null)} />
      <ActivitySheet data={data} kind={log} onClose={() => setLog(null)} />
    </div>
  );
}

function SessionSheet({ data, session, onClose }: { data: AppData; session: Session | null; onClose: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  const unit = data.settings.unit;
  const effort = data.settings.effort ?? "rir";
  const close = () => {
    setEditing(false);
    onClose();
  };
  const prs = useMemo(() => (session ? sessionPRs(session, data.sessions) : []), [session, data.sessions]);
  return (
    <>
      <Sheet open={!!session} onClose={close} full title={editing ? `Edit ${session?.dayName ?? ""}` : session?.dayName}>
        {session && editing && <SessionEditor key={session.id} data={data} session={session} onDone={() => setEditing(false)} />}
        {session && !editing && (
          <div className="pb-4" data-testid="session-detail">
            <p className="text-[14px] text-muted">
              {fmtDate(session.startedAt, { weekday: "long", month: "long", day: "numeric", year: "numeric" })} ·{" "}
              {new Date(session.startedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
              {session.reducedVolume && " · reduced volume"}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[
                ["Duration", fmtDuration(sessionDuration(session))],
                ["Sets", String(sessionWorkingSets(session))],
                ["Volume", `${fmtCompact(sessionVolume(session, volumeCtx(data)))} ${unit}`],
              ].map(([k, v]) => (
                <div key={k} className="rounded-2xl bg-field p-3">
                  <p className="text-[12px] text-muted">{k}</p>
                  <p className="tnum text-[17px] font-bold">{v}</p>
                </div>
              ))}
            </div>
            {prs.length > 0 && (
              <p className="mt-3 flex items-center gap-2 text-[14px] font-semibold">
                <Trophy size={16} /> {prs.length} personal record{prs.length > 1 ? "s" : ""}:{" "}
                <span className="font-normal text-ink-2">{prs.map((p) => getExercise(p.exerciseId, data.customExercises).name).join(", ")}</span>
              </p>
            )}
            {session.notes && <p className="mt-3 whitespace-pre-wrap text-[14px] text-ink-2" data-testid="session-notes">{session.notes}</p>}
            <div className="mt-4 space-y-3">
              {session.exercises.map((e) => {
                const ex = getExercise(e.exerciseId, data.customExercises);
                const tracking = trackingOf(ex);
                let n = 0;
                return (
                  <section key={e.uid} className="rounded-2xl border border-line p-3">
                    <h3 className="text-[16px] font-bold">{ex.name}</h3>
                    {e.substitutedFrom && <p className="text-[12px] text-muted">Substituted for {getExercise(e.substitutedFrom, data.customExercises).name}</p>}
                    <table className="tnum mt-2 w-full text-[14px]">
                      <thead>
                        <tr className="text-left text-[11px] uppercase tracking-wider text-muted">
                          <th className="w-10 py-1 font-semibold">Set</th>
                          <th className="py-1 font-semibold">{unit}</th>
                          <th className="py-1 font-semibold">{tracking === "time" ? "Time" : tracking === "distance" ? "Dist" : "Reps"}</th>
                          <th className="py-1 font-semibold">{effort === "rpe" ? "RPE" : "RIR"}</th>
                          <th className="py-1 text-right font-semibold">e1RM</th>
                        </tr>
                      </thead>
                      <tbody>
                        {e.sets.map((s) => {
                          const label = s.kind === "warmup" ? "W" : s.kind === "drop" ? "D" : String(++n);
                          const est = isCounted(s) ? e1rm(s.weight, s.reps) : 0;
                          return (
                            <tr key={s.id} className={cx(s.kind === "warmup" && "text-muted")}>
                              <td className="py-1 font-semibold">{label}</td>
                              <td className="py-1">{s.weight === null ? "BW" : fmtWeight(s.weight)}</td>
                              <td className="py-1">
                                {tracking === "time" ? fmtSeconds(setSeconds(s, tracking)) : tracking === "distance" ? (s.distanceM != null ? `${s.distanceM} m` : "—") : (s.reps ?? "—")}
                              </td>
                              <td className="py-1">{s.rir == null ? "—" : effort === "rpe" ? 10 - s.rir : s.rir}</td>
                              <td className="py-1 text-right text-muted">{est ? fmtNum(est, 0) : ""}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {e.notes && <p className="mt-2 text-[13px] italic text-ink-2">{e.notes}</p>}
                  </section>
                );
              })}
            </div>
            <Button className="mt-6 w-full" onClick={() => setEditing(true)} data-testid="edit-session">
              <Pencil size={18} /> Edit workout
            </Button>
            <Button variant="danger" className="mt-2 w-full" onClick={() => setConfirm(true)}>
              <Trash2 size={18} /> Delete workout
            </Button>
          </div>
        )}
      </Sheet>
      <Confirm
        open={confirm}
        title="Delete this workout?"
        message="This permanently removes the session and its sets from your history, records and charts."
        confirmLabel="Delete"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          if (session) deleteSession(session.id);
          setConfirm(false);
          close();
          toast("Workout deleted");
        }}
      />
    </>
  );
}

function activityText(a: Activity, unit: string): { title: string; detail: string; Icon: typeof Bike } {
  if (a.kind === "cardio") {
    const t = a.type === "stairmaster" ? "StairMaster" : a.type[0].toUpperCase() + a.type.slice(1);
    const parts = [`${a.minutes} min`, a.distance ? `${a.distance} ${a.distanceUnit}` : "", a.intensity, a.calories ? `~${a.calories} kcal` : ""].filter(Boolean);
    return { title: t, detail: parts.join(" · "), Icon: Bike };
  }
  if (a.kind === "sauna") return { title: "Sauna", detail: `${a.minutes} min`, Icon: Thermometer };
  if (a.kind === "food") return { title: `Eaten · ${MEAL_LABEL[a.meal]}`, detail: `${a.calories} kcal${a.protein ? ` · ${a.protein} g protein` : ""}`, Icon: Utensils };
  if (a.kind === "burn") return { title: `Burned · ${a.source}`, detail: `${a.calories} kcal`, Icon: Flame };
  void unit;
  const parts = [a.sleepHours !== null ? `${a.sleepHours} h sleep` : "", a.soreness !== null ? `soreness ${a.soreness}/5` : "", a.recovery !== null ? `recovery ${a.recovery}/5` : ""].filter(Boolean);
  return { title: "Recovery check-in", detail: parts.join(" · "), Icon: HeartPulse };
}

function ActivityList({ data }: { data: AppData }) {
  const [del, setDel] = useState<string | null>(null);
  const [edit, setEdit] = useState<Activity | null>(null);
  const list = [...data.activities].sort((a, b) => b.at - a.at);
  if (!list.length)
    return (
      <Empty icon={<Bike size={26} />} title="No activity logged">
        Log runs, rides, StairMaster, sauna sessions, recovery check-ins and calories.
      </Empty>
    );
  return (
    <>
      <Card className="mt-4 divide-y divide-line/60">
        {list.map((a) => {
          const { title, detail, Icon } = activityText(a, data.settings.unit);
          return (
            <div key={a.id} className="flex items-center gap-3 py-2 pl-4 pr-1">
              <Icon size={20} className="shrink-0 text-ink-2" aria-hidden="true" />
              <div className="min-w-0 flex-1 py-1">
                <p className="text-[15px] font-semibold">{title}</p>
                <p className="text-[13px] text-muted">
                  {fmtDate(a.at)} · {detail}
                </p>
                {a.notes && <p className="truncate text-[13px] text-ink-2">{a.notes}</p>}
              </div>
              {(a.kind === "cardio" || a.kind === "sauna" || a.kind === "checkin") && (
                <button type="button" aria-label={`Edit ${title}`} onClick={() => setEdit(a)} className="flex size-11 items-center justify-center rounded-full text-muted active:bg-field">
                  <Pencil size={18} />
                </button>
              )}
              <button type="button" aria-label={`Delete ${title}`} onClick={() => setDel(a.id)} className="flex size-11 items-center justify-center rounded-full text-muted active:bg-field">
                <Trash2 size={18} />
              </button>
            </div>
          );
        })}
      </Card>
      <ActivitySheet data={data} kind={edit && edit.kind !== "food" && edit.kind !== "burn" ? edit.kind : null} editing={edit ?? undefined} onClose={() => setEdit(null)} />
      <Confirm
        open={!!del}
        title="Delete entry?"
        message="This activity entry will be permanently removed."
        confirmLabel="Delete"
        danger
        onCancel={() => setDel(null)}
        onConfirm={() => {
          store.update((d) => ({ ...d, activities: d.activities.filter((x) => x.id !== del) }), true);
          setDel(null);
          toast("Entry deleted");
        }}
      />
    </>
  );
}
