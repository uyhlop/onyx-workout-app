"use client";

import { ChartLine, Trophy } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { useNow } from "@/lib/useNow";
import { caloriesForDay, hasCalorieData } from "@/lib/nutrition";
import { getExercise, MUSCLE_LABEL } from "@/lib/exercises";
import { computeRecords, e1rm, isCounted, sessionDuration, sessionVolume, sessionWorkingSets, volumeCtx, type VolumeCtx } from "@/lib/training";
import type { AppData, Muscle, Session } from "@/lib/types";
import { addDays, fmtCompact, fmtDate, fmtNum, startOfDay, startOfWeek } from "@/lib/utils";
import { BarChart, Heatmap, HBars, LineChart } from "../charts";
import { Card, Empty, inputCls, ScreenHeader, SectionTitle, Segmented } from "../ui";

type Range = "7" | "30" | "90" | "all";

function rangeStart(r: Range, data: AppData, now: number): number {
  const today = startOfDay(now);
  if (r === "all") {
    const first = Math.min(...data.sessions.map((s) => s.startedAt), now);
    return startOfDay(first);
  }
  return addDays(today, -(Number(r) - 1));
}

const CardioProgress = lazy(() => import("../CardioProgress").then((m) => ({ default: m.CardioProgress })));

export function ProgressScreen({ data }: { data: AppData }) {
  const [view, setView] = useState<"strength" | "cardio">(() => (typeof window !== "undefined" && sessionStorage.getItem("onyx:progress-view") === "cardio" ? "cardio" : "strength"));
  const pick = (v: "strength" | "cardio") => {
    setView(v);
    try {
      sessionStorage.setItem("onyx:progress-view", v);
    } catch {}
  };
  return (
    <div>
      <ScreenHeader title="Progress" />
      <div className="px-4">
        <Segmented
          label="Progress view"
          value={view}
          onChange={pick}
          options={[
            { value: "strength", label: "Strength" },
            { value: "cardio", label: "Cardio" },
          ]}
        />
      </div>
      {view === "strength" ? (
        <StrengthProgress data={data} />
      ) : (
        <div className="px-4">
          <Suspense fallback={<p className="py-10 text-center text-muted">Loading…</p>}>
            <CardioProgress data={data} />
          </Suspense>
        </div>
      )}
    </div>
  );
}

function StrengthProgress({ data }: { data: AppData }) {
  const [range, setRange] = useState<Range>("30");
  const now = useNow();
  const unit = data.settings.unit;
  const from = rangeStart(range, data, now);
  const sessions = useMemo(() => data.sessions.filter((s) => s.startedAt >= from).sort((a, b) => a.startedAt - b.startedAt), [data.sessions, from]);

  if (data.sessions.length === 0) {
    return (
      <div>
        <Empty icon={<ChartLine size={26} />} title="No workouts logged yet">
          Charts appear here as you log real sessions. Nothing is estimated or pre-filled.
        </Empty>
        {hasCalorieData(data) && (
          <div className="px-4">
            <CalorieChart data={data} days={30} now={now} />
          </div>
        )}
      </div>
    );
  }

  const totalVol = sessions.reduce((a, s) => a + sessionVolume(s, volumeCtx(data)), 0);
  const totalSets = sessions.reduce((a, s) => a + sessionWorkingSets(s), 0);
  const avgDur = sessions.length ? sessions.reduce((a, s) => a + sessionDuration(s), 0) / sessions.length : 0;

  return (
    <div>
      <div className="px-4 pt-3">
        <Segmented
          label="Time range"
          value={range}
          onChange={setRange}
          options={[
            { value: "7", label: "7D" },
            { value: "30", label: "30D" },
            { value: "90", label: "90D" },
            { value: "all", label: "All" },
          ]}
        />
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["Workouts", String(sessions.length)],
            ["Working sets", fmtNum(totalSets)],
            ["Volume", `${fmtCompact(totalVol)} ${unit}`],
            ["Avg duration", sessions.length ? `${Math.round(avgDur / 60000)} min` : "—"],
          ].map(([k, v]) => (
            <Card key={k} className="p-3.5">
              <p className="text-[12px] text-muted">{k}</p>
              <p className="tnum text-[20px] font-bold">{v}</p>
            </Card>
          ))}
        </div>

        {sessions.length === 0 ? (
          <Empty icon={<ChartLine size={26} />} title="No workouts in this range">
            Try a longer range.
          </Empty>
        ) : (
          <>
            <StrengthChart data={data} sessions={sessions} />
            <SectionTitle>Training volume</SectionTitle>
            <Card className="p-4">
              <VolumeChart sessions={sessions} range={range} from={from} unit={unit} now={now} ctx={volumeCtx(data)} />
            </Card>
            <SectionTitle>Sets per muscle group</SectionTitle>
            <Card className="p-4">
              <MuscleSets data={data} sessions={sessions} range={range} now={now} />
            </Card>
            <SectionTitle>Workout duration</SectionTitle>
            <Card className="p-4">
              <BarChart
                title="Workout duration per session"
                unit="min"
                bars={sessions.slice(-24).map((s) => ({ label: fmtDate(s.startedAt, { month: "numeric", day: "numeric" }), value: Math.round(sessionDuration(s) / 60000), detail: s.dayName }))}
              />
            </Card>
          </>
        )}

        {hasCalorieData(data) && <CalorieChart data={data} days={range === "7" ? 7 : 30} now={now} />}
        <SectionTitle>Consistency</SectionTitle>
        <Card className="p-4">
          <Consistency data={data} range={range} now={now} />
        </Card>
        <SectionTitle>Monthly workout frequency</SectionTitle>
        <Card className="p-4">
          <MonthlyFrequency data={data} range={range} now={now} />
        </Card>
        <SectionTitle>Personal records</SectionTitle>
        <Records data={data} from={from} />
      </div>
    </div>
  );
}

function StrengthChart({ data, sessions }: { data: AppData; sessions: Session[] }) {
  const ids = useMemo(() => {
    const count = new Map<string, number>();
    for (const s of sessions) for (const e of s.exercises) if (e.sets.some(isCounted)) count.set(e.exerciseId, (count.get(e.exerciseId) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }, [sessions]);
  const [pick, setPick] = useState<string | null>(null);
  const id = pick && ids.includes(pick) ? pick : ids[0];
  if (!id) return null;
  const ex = getExercise(id, data.customExercises);
  const points = sessions
    .map((s) => {
      const sets = s.exercises.filter((e) => e.exerciseId === id).flatMap((e) => e.sets.filter(isCounted));
      if (!sets.length) return null;
      const best = Math.max(...sets.map((x) => e1rm(x.weight, x.reps)));
      const reps = Math.max(...sets.map((x) => x.reps ?? 0));
      return { x: s.startedAt, y: best > 0 ? best : reps, label: fmtDate(s.startedAt, { month: "short", day: "numeric" }), isReps: best <= 0 };
    })
    .filter((p): p is NonNullable<typeof p> => !!p);
  const repsMode = points.every((p) => p.isReps);
  return (
    <>
      <SectionTitle>Strength progression</SectionTitle>
      <Card className="p-4">
        <select className={inputCls} value={id} onChange={(e) => setPick(e.target.value)} aria-label="Exercise">
          {ids.map((x) => (
            <option key={x} value={x}>
              {getExercise(x, data.customExercises).name}
            </option>
          ))}
        </select>
        <p className="mb-2 mt-3 text-[13px] text-muted">{repsMode ? `Best reps per session · ${ex.name}` : `Estimated 1-rep max (Epley) per session · ${ex.name}`}</p>
        <LineChart title={`${ex.name} strength progression`} points={points} unit={repsMode ? "reps" : data.settings.unit} />
        {points.length === 1 && <p className="mt-2 text-[13px] text-muted">Log this exercise again to see a trend.</p>}
      </Card>
    </>
  );
}

function VolumeChart({ sessions, range, from, unit, now, ctx }: { sessions: Session[]; range: Range; from: number; unit: string; now: number; ctx: VolumeCtx }) {
  const daily = range === "7";
  const buckets = new Map<number, number>();
  const end = startOfDay(now);
  if (daily) for (let t = from; t <= end; t = addDays(t, 1)) buckets.set(t, 0);
  else for (let t = startOfWeek(from); t <= end; t = addDays(t, 7)) buckets.set(t, 0);
  for (const s of sessions) {
    const k = daily ? startOfDay(s.startedAt) : startOfWeek(s.startedAt);
    buckets.set(k, (buckets.get(k) ?? 0) + sessionVolume(s, ctx));
  }
  const bars = [...buckets.entries()].map(([t, v]) => ({
    label: daily ? fmtDate(t, { weekday: "short" }) : fmtDate(t, { month: "numeric", day: "numeric" }),
    value: Math.round(v),
    detail: daily ? "" : "week of",
  }));
  return (
    <>
      <p className="mb-2 text-[13px] text-muted">{daily ? "Daily" : "Weekly"} volume (weight × reps, working sets)</p>
      <BarChart title={`${daily ? "Daily" : "Weekly"} training volume`} bars={bars.slice(-26)} unit={unit} format={(v) => fmtNum(v)} />
    </>
  );
}

function MuscleSets({ data, sessions, range, now }: { data: AppData; sessions: Session[]; range: Range; now: number }) {
  const totals = new Map<Muscle, number>();
  for (const s of sessions)
    for (const e of s.exercises) {
      const n = e.sets.filter(isCounted).length;
      if (!n) continue;
      const ex = getExercise(e.exerciseId, data.customExercises);
      for (const m of ex.primary) totals.set(m, (totals.get(m) ?? 0) + n);
      for (const m of ex.secondary) totals.set(m, (totals.get(m) ?? 0) + n * 0.5);
    }
  const days = range === "all" ? Math.max(7, (now - Math.min(...sessions.map((s) => s.startedAt))) / 86400000) : Number(range);
  const perWeek = days > 7;
  const rows = [...totals.entries()]
    .map(([m, v]) => ({ label: MUSCLE_LABEL[m], value: perWeek ? v / (days / 7) : v }))
    .sort((a, b) => b.value - a.value);
  return (
    <>
      <p className="mb-3 text-[13px] text-muted">
        {perWeek ? "Average working sets per week" : "Working sets"} · primary muscle = 1 set, secondary = ½
      </p>
      <HBars title="Sets per muscle group" rows={rows} unit="sets" />
    </>
  );
}

function Consistency({ data, range, now }: { data: AppData; range: Range; now: number }) {
  const nWeeks =
    range === "7"
      ? 4
      : range === "30"
        ? 6
        : range === "90"
          ? 13
          : Math.min(52, Math.max(4, Math.ceil((now - Math.min(...data.sessions.map((s) => s.startedAt))) / (7 * 86400000)) + 1));
  const thisWeek = startOfWeek(now);
  const today = startOfDay(now);
  const byDay = new Map<number, number>();
  for (const s of data.sessions) byDay.set(startOfDay(s.startedAt), (byDay.get(startOfDay(s.startedAt)) ?? 0) + 1);
  const actDays = new Set(data.activities.map((a) => startOfDay(a.at)));
  const weeks = Array.from({ length: nWeeks }, (_, i) => {
    const start = addDays(thisWeek, -7 * (nWeeks - 1 - i));
    return { start, days: Array.from({ length: 7 }, (_, d) => { const t = addDays(start, d); return { t, workouts: byDay.get(t) ?? 0, activity: actDays.has(t), future: t > today }; }) };
  });
  const trained = weeks.flatMap((w) => w.days).filter((d) => d.workouts).length;
  return (
    <>
      <p className="mb-2 text-[13px] text-muted">
        Last {nWeeks} weeks · {trained} training days
      </p>
      <Heatmap title="Training consistency calendar" weeks={weeks} />
    </>
  );
}

function MonthlyFrequency({ data, range, now: nowMs }: { data: AppData; range: Range; now: number }) {
  const now = new Date(nowMs);
  const first = new Date(Math.min(...data.sessions.map((s) => s.startedAt)));
  const spanMonths = (now.getFullYear() - first.getFullYear()) * 12 + now.getMonth() - first.getMonth() + 1;
  const n = range === "all" ? Math.min(24, Math.max(3, spanMonths)) : range === "90" ? 3 : 6;
  const bars = Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1);
    const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    const count = data.sessions.filter((s) => s.startedAt >= d.getTime() && s.startedAt < next.getTime()).length;
    return { label: d.toLocaleDateString(undefined, { month: "short" }), value: count, detail: String(d.getFullYear()) };
  });
  return (
    <>
      <p className="mb-2 text-[13px] text-muted">Workouts per month · last {n} months</p>
      <BarChart title="Monthly workout frequency" bars={bars} unit="workouts" />
    </>
  );
}

function Records({ data, from }: { data: AppData; from: number }) {
  const recs = useMemo(() => [...computeRecords(data.sessions).values()], [data.sessions]);
  const unit = data.settings.unit;
  const rows = recs
    .map((r) => ({ r, ex: getExercise(r.exerciseId, data.customExercises), recent: Math.max(r.bestE1rm?.at ?? 0, r.bestWeight?.at ?? 0, r.mostReps?.at ?? 0) }))
    .sort((a, b) => b.recent - a.recent);
  if (!rows.length) return <p className="text-muted">No records yet.</p>;
  return (
    <Card className="divide-y divide-line/60">
      {rows.map(({ r, ex, recent }) => (
        <div key={r.exerciseId} className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 truncate text-[15px] font-semibold">
              {recent >= from && r.sessions > 1 && <Trophy size={14} className="shrink-0 text-ink" aria-label="Record set in this range" />}
              <span className="truncate">{ex.name}</span>
            </p>
            <p className="tnum text-[13px] text-muted">
              {r.bestWeight ? `${fmtNum(r.bestWeight.value, 2)} ${unit} × ${r.bestWeight.reps}` : r.mostReps ? `${r.mostReps.value} reps` : "—"} · {fmtDate(recent, { month: "short", day: "numeric", year: "2-digit" })}
            </p>
          </div>
          {r.bestE1rm && (
            <div className="shrink-0 text-right">
              <p className="tnum text-[16px] font-bold">{fmtNum(r.bestE1rm.value, 0)}</p>
              <p className="text-[11px] text-muted">e1RM {unit}</p>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}

function CalorieChart({ data, days, now }: { data: AppData; days: number; now: number }) {
  const [view, setView] = useState<"eaten" | "burned">("eaten");
  const today = startOfDay(now);
  const list = Array.from({ length: days }, (_, i) => caloriesForDay(data, addDays(today, -(days - 1 - i))));
  const logged = list.filter((d) => d.eaten > 0);
  const avgEaten = logged.length ? logged.reduce((a, d) => a + d.eaten, 0) / logged.length : 0;
  const burnedDays = list.filter((d) => d.burned > 0);
  const avgBurned = burnedDays.length ? burnedDays.reduce((a, d) => a + d.burned, 0) / burnedDays.length : 0;
  const bars = list.map((d) => ({
    label: fmtDate(d.day, days <= 7 ? { weekday: "short" } : { month: "numeric", day: "numeric" }),
    value: view === "eaten" ? d.eaten : d.burned,
    detail: `net ${d.net > 0 ? "+" : ""}${fmtNum(d.net)}`,
  }));
  return (
    <>
      <SectionTitle>Calories</SectionTitle>
      <Card className="p-4">
        <Segmented
          label="Calories view"
          value={view}
          onChange={setView}
          options={[
            { value: "eaten", label: "Eaten" },
            { value: "burned", label: "Burned" },
          ]}
        />
        <p className="tnum mb-2 mt-3 text-[13px] text-muted">
          Last {days} days · average {fmtNum(view === "eaten" ? avgEaten : avgBurned)} kcal on days logged
        </p>
        <BarChart title={`Calories ${view} per day`} unit="kcal" bars={bars} />
      </Card>
    </>
  );
}
