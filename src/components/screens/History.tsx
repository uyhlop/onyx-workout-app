"use client";

import { Bike, Flame, HeartPulse, Utensils, History as HistoryIcon, Pencil, Plus, Thermometer, Trash2, Trophy } from "lucide-react";
import { useMemo, useState } from "react";
import { deleteSession } from "@/lib/actions";
import { getExercise } from "@/lib/exercises";
import { store } from "@/lib/store";
import { e1rm, fmtSeconds, isCounted, sessionDuration, sessionPRs, sessionVolume, sessionWorkingSets, setSeconds, trackingOf, volumeCtx } from "@/lib/training";
import type { CardioRecord } from "@/lib/cardio";
import type { Activity, AppData, Session } from "@/lib/types";
import { fmtDistance, fmtElevation, type DistanceUnit } from "@/lib/units";
import { useCardio } from "@/lib/useCardio";
import { cx, fmtCompact, fmtDate, fmtDuration, fmtNum, fmtTime, fmtWeight } from "@/lib/utils";
import { ActivitySheet, type ActivityKind } from "../ActivityLog";
import { CardioDetailSheet, CardioRow, distanceUnitOf, fmtClock } from "../CardioDetail";
import { SessionEditor } from "../SessionEditor";
import { MEAL_LABEL } from "../Calories";
import { Button, Card, Chip, Confirm, Empty, ScreenHeader, Segmented, Sheet, toast } from "../ui";

const MONTH: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" };
const WORKOUT_PAGE = 30;

/** Finished workouts by month, newest first; older months render on request. */
function WorkoutList({ data, sessions, onOpen }: { data: AppData; sessions: Session[]; onOpen: (id: string) => void }) {
  const [limit, setLimit] = useState(WORKOUT_PAGE);
  const unit = data.settings.unit;
  const { customExercises } = data;
  const ctx = useMemo(() => volumeCtx(data), [data]);
  const groups = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of sessions.slice(0, limit)) {
      const k = fmtDate(s.startedAt, MONTH);
      const list = m.get(k);
      if (list) list.push(s);
      else m.set(k, [s]);
    }
    return [...m.entries()];
  }, [sessions, limit]);
  return (
    <>
      {groups.map(([month, list]) => (
        <section key={month} className="mt-6">
          <h2 className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">{month}</h2>
          <ul className="space-y-2">
            {list.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => onOpen(s.id)} className="w-full rounded-3xl border border-line/60 bg-card p-4 text-left active:scale-[0.99]" data-testid="history-item">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="truncate text-[17px] font-bold">{s.dayName}</p>
                    <p className="shrink-0 text-[13px] text-muted">{fmtDate(s.startedAt)}</p>
                  </div>
                  <p className="tnum mt-1 text-[14px] text-ink-2">
                    {fmtDuration(sessionDuration(s))} · {sessionWorkingSets(s)} sets · {fmtCompact(sessionVolume(s, ctx))} {unit}
                  </p>
                  <p className="mt-1 truncate text-[13px] text-muted">{s.exercises.map((e) => getExercise(e.exerciseId, customExercises).name).join(" · ")}</p>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {sessions.length > limit && (
        <Button variant="secondary" className="mt-4 w-full" onClick={() => setLimit((l) => l + WORKOUT_PAGE * 2)}>
          Show more ({fmtNum(sessions.length - limit)} older)
        </Button>
      )}
    </>
  );
}

export function HistoryScreen({ data }: { data: AppData }) {
  const [view, setView] = useState<"workouts" | "activity">("workouts");
  const [open, setOpen] = useState<string | null>(null);
  const [log, setLog] = useState<ActivityKind | null>(null);
  const sessions = useMemo(() => [...data.sessions].sort((a, b) => b.startedAt - a.startedAt), [data.sessions]);
  const session = sessions.find((s) => s.id === open) ?? null;
  const cardio = useCardio(data);
  const activityCount = cardio.all.length + data.activities.filter((a) => a.kind !== "cardio").length;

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
            { value: "activity", label: `Activity (${activityCount.toLocaleString()})` },
          ]}
        />
        {view === "workouts" &&
          (sessions.length === 0 ? (
            <Empty icon={<HistoryIcon size={26} />} title="No workouts yet">
              Finished workouts appear here with every set you logged.
            </Empty>
          ) : (
            <WorkoutList data={data} sessions={sessions} onOpen={setOpen} />
          ))}
        {view === "activity" && <ActivityList data={data} cardio={cardio} />}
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
              {fmtTime(session.startedAt)}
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

type Filter = "all" | "run" | "cycle" | "walk" | "cardio" | "other";
const FILTERS: { value: Filter; label: string; match: (r: CardioRecord) => boolean }[] = [
  { value: "all", label: "All", match: () => true },
  { value: "run", label: "Runs", match: (r) => r.kind === "run" },
  { value: "cycle", label: "Rides", match: (r) => r.kind === "cycle" },
  { value: "walk", label: "Walks", match: (r) => r.kind === "walk" },
  { value: "cardio", label: "Other cardio", match: (r) => !["run", "cycle", "walk"].includes(r.kind) },
  { value: "other", label: "Recovery & food", match: () => false },
];
const PAGE = 40;

type Item = { t: number; r: CardioRecord; a?: undefined } | { t: number; a: Activity; r?: undefined };

/**
 * Every activity: cardio logged in Onyx or imported into the account (Apple
 * Health, Strava, assistants), plus sauna, check-ins and calories. Grouped by
 * month with totals, like a training log; tap a workout for its details.
 */
function ActivityList({ data, cardio }: { data: AppData; cardio: ReturnType<typeof useCardio> }) {
  const [del, setDel] = useState<string | null>(null);
  const [edit, setEdit] = useState<Activity | null>(null);
  const [open, setOpen] = useState<CardioRecord | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(PAGE);
  const unit = distanceUnitOf(data);
  const { all, state, imported } = cardio;

  const items = useMemo(() => {
    const f = FILTERS.find((x) => x.value === filter)!;
    const out: Item[] = filter === "other" ? [] : all.filter(f.match).map((r) => ({ t: r.start, r }));
    if (filter === "all" || filter === "other") for (const a of data.activities) if (a.kind !== "cardio") out.push({ t: a.at, a });
    return out.sort((x, y) => y.t - x.t);
  }, [all, data.activities, filter]);
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: 0, run: 0, cycle: 0, walk: 0, cardio: 0, other: data.activities.filter((a) => a.kind !== "cardio").length };
    for (const r of all) for (const f of FILTERS) if (f.value !== "all" && f.match(r)) c[f.value]++;
    c.all = all.length + c.other;
    return c;
  }, [all, data.activities]);

  const shown = items.slice(0, limit);
  const months = useMemo(() => {
    const m = new Map<string, { label: string; rows: Item[]; total: CardioRecord[] }>();
    for (const it of shown) {
      const d = new Date(it.t);
      const k = `${d.getFullYear()}-${d.getMonth()}`;
      if (!m.has(k)) m.set(k, { label: fmtDate(d.getTime(), MONTH), rows: [], total: [] });
      m.get(k)!.rows.push(it);
    }
    // Month totals cover every matching activity in that month, not just the rows shown so far.
    for (const it of items) {
      if (!it.r) continue;
      const d = new Date(it.t);
      m.get(`${d.getFullYear()}-${d.getMonth()}`)?.total.push(it.r);
    }
    return [...m.values()];
  }, [shown, items]);

  return (
    <>
      {state === "loading" && !imported && <p className="mt-3 text-[13px] text-ink-2" aria-live="polite">Loading imported workouts…</p>}
      {state === "error" && <p className="mt-3 text-[13px] text-ink-2" aria-live="polite">{imported ? "Couldn't refresh imported workouts." : "Couldn't load imported workouts. Showing activities on this device."}</p>}
      {counts.all > 0 && (
        <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Activity type">
          {FILTERS.filter((f) => f.value === "all" || counts[f.value] > 0).map((f) => (
            <Chip key={f.value} active={filter === f.value} onClick={() => { setFilter(f.value); setLimit(PAGE); }}>
              {f.label} <span className="tnum text-muted">{counts[f.value].toLocaleString()}</span>
            </Chip>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        state !== "loading" && (
          <Empty icon={<Bike size={26} />} title="No activity logged">
            Log runs, rides, StairMaster, sauna sessions, recovery check-ins and calories, or import workouts from Settings → Connections.
          </Empty>
        )
      ) : (
        months.map((mo) => (
          <section key={mo.label} className="mt-5" data-testid="activity-month">
            <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
              <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">{mo.label}</h2>
              <MonthTotals records={mo.total} unit={unit} />
            </div>
            <Card className="divide-y divide-line/60">
              {mo.rows.map((it) =>
                it.r ? (
                  <CardioRow key={`${it.r.source}:${it.r.id}`} r={it.r} unit={unit} onOpen={setOpen} />
                ) : (
                  <LocalRow key={it.a.id} a={it.a} data={data} onEdit={setEdit} onDelete={setDel} />
                ),
              )}
            </Card>
          </section>
        ))
      )}
      {items.length > limit && (
        <Button className="mt-4 w-full" onClick={() => setLimit(limit + PAGE)}>
          Show more ({(items.length - limit).toLocaleString()} older)
        </Button>
      )}
      <CardioDetailSheet record={open} all={all} data={data} onClose={() => setOpen(null)} />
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

function MonthTotals({ records, unit }: { records: CardioRecord[]; unit: DistanceUnit }) {
  if (!records.length) return null;
  const dist = records.reduce((a, r) => a + (r.distanceM ?? 0), 0);
  const sec = records.reduce((a, r) => a + (r.durationSec ?? 0), 0);
  const climb = records.reduce((a, r) => a + (r.elevationM ?? 0), 0);
  const parts = [`${records.length} ${records.length === 1 ? "workout" : "workouts"}`, dist ? fmtDistance(dist, unit, 1) : null, sec ? fmtClock(sec) : null, climb ? fmtElevation(climb, unit) : null].filter(Boolean);
  return <p className="tnum text-right text-[12px] text-ink-2" data-testid="month-totals">{parts.join(" · ")}</p>;
}

function LocalRow({ a, data, onEdit, onDelete }: { a: Activity; data: AppData; onEdit: (a: Activity) => void; onDelete: (id: string) => void }) {
  const { title, detail, Icon } = activityText(a, data.settings.unit);
  return (
    <div className="flex items-center gap-3 py-2 pl-4 pr-1">
      <Icon size={20} className="shrink-0 text-ink-2" aria-hidden="true" />
      <div className="min-w-0 flex-1 py-1">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-[13px] text-muted">
          {fmtDate(a.at)} · {detail}
        </p>
        {a.notes && <p className="truncate text-[13px] text-ink-2">{a.notes}</p>}
      </div>
      {(a.kind === "sauna" || a.kind === "checkin") && (
        <button type="button" aria-label={`Edit ${title}`} onClick={() => onEdit(a)} className="flex size-11 items-center justify-center rounded-full text-muted active:bg-field">
          <Pencil size={18} />
        </button>
      )}
      <button type="button" aria-label={`Delete ${title}`} onClick={() => onDelete(a.id)} className="flex size-11 items-center justify-center rounded-full text-muted active:bg-field">
        <Trash2 size={18} />
      </button>
    </div>
  );
}
