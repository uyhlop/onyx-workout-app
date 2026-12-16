"use client";

import { Bike, Footprints, HeartPulse, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  averageRunPace, cardioPeriod, cardioTotals, fromLocal, isRun, mergeCardio, monthlyTotals, periodStart,
  runRecords, shiftPeriod, weeklyTotals, type Bucket, type CardioKind, type CardioRange, type CardioRecord, type Interval,
} from "@/lib/cardio";
import { loadImportedCardio, type ImportedCardio } from "@/lib/cardioRemote";
import { syncConfigured, useSync } from "@/lib/sync";
import type { AppData, CardioEntry } from "@/lib/types";
import { fmtDistance, fmtElevation, fmtPace, fmtPaceValue, fromMetres, metresPer, paceSecPer, type DistanceUnit } from "@/lib/units";
import { useNow } from "@/lib/useNow";
import { fmtDate, fmtDuration, fmtNum, startOfDay } from "@/lib/utils";
import { CardioPeriodPicker } from "./CardioPeriodPicker";
import { BarChart, LineChart } from "./charts";
import { Button, Card, Empty, IconButton, SectionTitle } from "./ui";

const KIND_LABEL: Record<CardioKind, string> = { run: "Run", walk: "Walk", cycle: "Ride", stair: "Stair climber", row: "Row", elliptical: "Elliptical", other: "Cardio" };
const SOURCE_LABEL: Record<string, string> = {
  onyx: "Logged in Onyx",
  apple_health: "Apple Health",
  health_export: "Health export",
  strava: "Strava",
  chatgpt: "ChatGPT",
  mcp: "Assistant",
  manual: "Manual",
  onyx_app: "Onyx",
};

function name(r: CardioRecord) {
  const base = r.label ?? KIND_LABEL[r.kind];
  return r.kind === "run" && r.indoor ? "Treadmill run" : base;
}

const fullDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format;
const countLabel = (n: number, label: string) => `${fmtNum(n)} ${label}${n === 1 ? "" : "s"}`;

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl bg-field p-3">
      <p className="text-[12px] text-muted">{label}</p>
      <p className="tnum text-[20px] font-bold leading-tight">{value}</p>
      {note && <p className="mt-0.5 text-[12px] leading-snug text-muted">{note}</p>}
    </div>
  );
}

export function CardioProgress({ data }: { data: AppData }) {
  const { email } = useSync();
  // Remount on account changes so imported history never crosses accounts.
  return <CardioHistory key={email} email={syncConfigured ? email : null} data={data} />;
}

function CardioHistory({ email, data }: { email: string | null; data: AppData }) {
  const today = startOfDay(useNow(60_000));
  const unit = data.settings.distanceUnit ?? (data.settings.unit === "kg" ? "km" : "mi");
  const [remote, setRemote] = useState<ImportedCardio | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">(email ? "loading" : "idle");
  const [reload, setReload] = useState(0);
  const [range, setRange] = useState<CardioRange>("recent");
  const [anchor, setAnchor] = useState<number | null>(null);

  useEffect(() => {
    if (!email) return;
    const controller = new AbortController();
    loadImportedCardio(email, controller.signal).then(
      (r) => {
        if (controller.signal.aborted) return;
        setRemote(r);
        setState("idle");
      },
      () => { if (!controller.signal.aborted) setState("error"); },
    );
    return () => controller.abort();
  }, [email, reload]);

  const local = useMemo(() => data.activities.filter((a): a is CardioEntry => a.kind === "cardio").map(fromLocal), [data.activities]);
  const all = useMemo(() => mergeCardio(local, remote?.records ?? []), [local, remote]);
  const oldest = Math.min(today, all.at(-1)?.start ?? today, remote?.vo2max[0]?.start ?? today);
  const { start, end } = cardioPeriod(range, Math.max(oldest, anchor ?? today), oldest, today);
  const inPeriod = (r: { start: number }) => r.start >= start && r.start < end;
  const records = all.filter(inPeriod);
  const vo2max = remote?.vo2max.filter(inPeriod) ?? [];
  const hasHistory = all.length > 0 || !!remote?.vo2max.length;
  const priorStart = range === "all" || range === "recent" ? null : shiftPeriod(start, range, -1);
  const priorPace = priorStart == null ? null : averageRunPace(all.filter((r) => r.start >= priorStart && r.start < start), unit);

  function chooseRange(next: CardioRange) {
    if (next === "all" || next === "recent") setAnchor(null);
    setRange(next);
  }

  return (
    <div data-testid="cardio-progress">
      {email && (
        <div className="mt-1 flex items-center justify-between gap-2 text-[13px] text-ink-2" aria-live="polite">
          <span>
            {state === "loading" ? "Loading imported workouts…"
              : state === "error" ? remote ? "Couldn't refresh. Showing the last successful load." : "Couldn't load imports. Showing local workouts only."
              : remote && countLabel(remote.records.length, "imported workout")}
          </span>
          <IconButton label="Reload imported workouts" disabled={state === "loading"} onClick={() => { setState("loading"); setReload(reload + 1); }}>
            <RefreshCw size={16} />
          </IconButton>
        </div>
      )}
      {!hasHistory ? (
        state === "idle" && (
          <Empty icon={<Footprints size={26} />} title="No cardio yet">
            Log a run, ride or StairMaster session from Today or History{syncConfigured ? ", or import workouts from Settings → Connections" : ""}. Charts only use what you log or import.
          </Empty>
        )
      ) : (
        <>
          <CardioPeriodPicker
            range={range} start={start} today={today} oldest={oldest}
            onRange={chooseRange}
            onDate={setAnchor}
          />
          {records.length === 0 && vo2max.length === 0 ? (
            <Empty icon={<Footprints size={26} />} title="No cardio in this period">
              <p>Try another date or explore your full history.</p>
              <Button className="mt-4" onClick={() => chooseRange("all")}>View all time</Button>
            </Empty>
          ) : (
            <PeriodStats key={`${range}-${start}`} range={range} start={start} end={end} records={records} vo2max={vo2max} unit={unit} priorPace={priorPace} />
          )}
        </>
      )}
    </div>
  );
}

interface StatsProps extends ImportedCardio {
  range: CardioRange;
  start: number;
  end: number;
  unit: DistanceUnit;
  priorPace: number | null;
}

function paceChange(pace: number | null, prior: number | null, range: CardioRange) {
  if (pace === null || prior === null) return undefined;
  const difference = Math.round(pace) - Math.round(prior);
  if (difference === 0) return `Same as prior ${range}`;
  return `${fmtPaceValue(Math.abs(difference))} ${difference < 0 ? "faster" : "slower"} than prior ${range}`;
}

function PeriodStats({ records, vo2max, range, start, end, unit, priorPace }: StatsProps) {
  const recent = range === "recent";
  const longHistory = range === "all" && shiftPeriod(periodStart(start, "month"), "month", 18) < end;
  const interval: Interval = recent ? "week" : range === "week" || range === "month" ? "day" : longHistory ? "year" : "month";
  const totals = recent ? weeklyTotals(records, 12, end - 1) : cardioTotals(records, interval, start, end);
  const runs = records.filter(isRun);
  const distances = recent ? weeklyTotals(runs, 12, end - 1) : cardioTotals(runs, interval, start, end);
  const months = recent ? monthlyTotals(runs, 6, end - 1) : [];
  const rec = runRecords(runs);
  const paced = runs.flatMap((r) => {
    const pace = paceSecPer(r.distanceM, r.durationSec, unit);
    return pace == null ? [] : [{ x: r.start, y: pace, weight: r.distanceM! }];
  }).reverse();
  const hr = records.flatMap((r) => r.avgHr == null ? [] : [{ x: r.start, y: r.avgHr }]).reverse();
  const avgPace = averageRunPace(runs, unit);
  const cardio = totals.at(-1)!;
  const weekRuns = distances.at(-1)!;
  const seconds = totals.reduce((sum, b) => sum + b.durationSec, 0);

  function barLabel(t: number, step: Interval) {
    if (step === "year") return fmtDate(t, { year: "numeric" });
    if (step === "month") return fmtDate(t, { month: "short", year: range === "all" ? "2-digit" : undefined });
    if (step === "week") return fmtDate(t, { month: "short", day: "numeric" });
    return fmtDate(t, range === "week" ? { weekday: "short" } : { day: "numeric" });
  }

  function distanceChart(buckets: Bucket[], step: Interval) {
    return (
      <div>
        <p className="mb-2 text-[13px] text-muted">Per {step}{recent && ` · last ${buckets.length} ${step}s`}</p>
        <BarChart title={`Running ${unit} per ${step}`} unit={unit} format={(v) => fmtNum(v, 1)}
          bars={buckets.map((b) => ({ label: barLabel(b.start, step), value: fromMetres(b.distanceM, unit), detail: countLabel(b.sessions, "run") }))} />
      </div>
    );
  }

  return (
    <>
      {records.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="cardio-stats">
          {recent ? (
            <>
              <Stat label="Cardio this week" value={String(cardio.sessions)} note={`${fmtNum(cardio.durationSec / 60)} min`} />
              <Stat label="Running this week" value={fmtDistance(weekRuns.distanceM, unit, 1)} note={countLabel(weekRuns.sessions, "run")} />
              <Stat label="Running this month" value={fmtDistance(months.at(-1)!.distanceM, unit, 1)} />
            </>
          ) : (
            <>
              <Stat label="Running distance" value={fmtDistance(runs.some((r) => r.distanceM != null) ? rec.totalM : null, unit)} note={countLabel(rec.runs, "run")} />
              <Stat label="Average run pace" value={fmtPace(avgPace, unit)} note={paceChange(avgPace, priorPace, range)} />
              <Stat label="Cardio time" value={records.some((r) => r.durationSec != null) ? fmtDuration(seconds * 1000) : "—"} note={countLabel(records.length, "session")} />
            </>
          )}
          <Stat label="Longest run" value={fmtDistance(rec.longest?.distanceM, unit)} note={rec.longest ? fullDate(rec.longest.start) : undefined} />
        </div>
      )}

      {runs.length > 0 && (
        <>
          <SectionTitle>Running distance</SectionTitle>
          <Card className="space-y-4 p-4">
            {distanceChart(distances, interval)}
            {recent && distanceChart(months, "month")}
          </Card>
        </>
      )}

      {rec.bestPace.length > 0 && (
        <>
          <SectionTitle>Best average pace</SectionTitle>
          <Card className="divide-y divide-line/60" data-testid="best-pace">
            {rec.bestPace.map((b) => (
              <div key={b.band.id} className="flex items-baseline justify-between gap-3 px-4 py-3">
                <span className="text-[15px] font-semibold">Runs of {b.band.label}+</span>
                <span className="tnum text-right text-[15px]">
                  {fmtPace(b.secPerM * metresPer(unit), unit)}
                  <span className="block text-[12px] text-muted">
                    {fmtDistance(b.run.distanceM, unit, 2)} · {fullDate(b.run.start)}
                  </span>
                </span>
              </div>
            ))}
            <p className="px-4 py-2.5 text-[12px] leading-snug text-muted">Based on the average pace of each complete run.</p>
          </Card>
        </>
      )}

      {paced.length > 1 && (
        <>
          <SectionTitle>Pace trend</SectionTitle>
          <Card className="p-4">
            <p className="mb-2 text-[13px] text-muted">{longHistory ? "Monthly average" : "Average"} pace per {unit} (lower is faster)</p>
            <LineChart title={`Running pace per ${unit}`} unit={`/${unit}`} format={fmtPaceValue} points={trend(paced, longHistory)} />
          </Card>
        </>
      )}

      {hr.length > 1 && (
        <>
          <SectionTitle>Heart rate</SectionTitle>
          <Card className="p-4">
            <p className="mb-2 text-[13px] text-muted">Average heart rate per {longHistory ? "month" : "session"}</p>
            <LineChart title="Average heart rate" unit="bpm" points={trend(hr, longHistory)} />
          </Card>
        </>
      )}

      {vo2max.length > 0 && (
        <>
          <SectionTitle>VO₂ max</SectionTitle>
          <Card className="p-4">
            <p className="tnum text-[26px] font-bold">
              {fmtNum(vo2max.at(-1)!.value, 1)} <span className="text-[14px] font-semibold text-muted">mL/kg/min · {fullDate(vo2max.at(-1)!.start)}</span>
            </p>
            {vo2max.length > 1 && (
              <LineChart title="VO₂ max" unit="mL/kg/min" format={(v) => fmtNum(v, 1)} points={vo2max.map((v) => ({ x: v.start, y: v.value, label: fullDate(v.start) }))} />
            )}
          </Card>
        </>
      )}

      {records.length > 0 && (
        <>
          <SectionTitle>Cardio minutes per {interval}</SectionTitle>
          <Card className="p-4">
            <BarChart title={`Cardio minutes per ${interval}`} unit="min" bars={totals.map((b) => ({ label: barLabel(b.start, interval), value: Math.round(b.durationSec / 60), detail: countLabel(b.sessions, "session") }))} />
          </Card>
          <SessionList records={records} unit={unit} />
        </>
      )}
    </>
  );
}

// Keep multi-year plots legible. Pace is distance-weighted, so a short
// run doesn't contribute as much as a long one. Heart rate is per session.
function trend(points: { x: number; y: number; weight?: number }[], monthly: boolean) {
  if (!monthly) return points.map((p) => ({ ...p, label: fullDate(p.x) }));
  const months = new Map<number, { sum: number; weight: number }>();
  for (const p of points) {
    const start = periodStart(p.x, "month");
    const entry = months.get(start) ?? { sum: 0, weight: 0 };
    entry.sum += p.y * (p.weight ?? 1);
    entry.weight += p.weight ?? 1;
    months.set(start, entry);
  }
  return [...months].map(([x, m]) => ({ x, y: m.sum / m.weight, label: fmtDate(x, { month: "short", year: "numeric" }) }));
}

const PAGE_SIZE = 15;

function SessionList({ records, unit }: { records: CardioRecord[]; unit: DistanceUnit }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <>
      <SectionTitle>Sessions · {fmtNum(records.length)}</SectionTitle>
      <Card className="divide-y divide-line/60" data-testid="cardio-recent">
        {records.slice(0, limit).map((r) => {
          const p = r.kind === "run" || r.kind === "walk" ? paceSecPer(r.distanceM, r.durationSec, unit) : null;
          const facts = [
            r.durationSec != null ? `${Math.round(r.durationSec / 60)} min` : null,
            r.distanceM != null ? fmtDistance(r.distanceM, unit) : null,
            p != null ? fmtPace(p, unit) : null,
            r.avgHr != null ? `${r.avgHr} bpm avg` : null,
            r.elevationM != null ? `${fmtElevation(r.elevationM, unit)} climb` : null,
          ].filter(Boolean);
          const Icon = r.kind === "cycle" ? Bike : r.source === "onyx" ? Footprints : HeartPulse;
          return (
            <div key={`${r.source}:${r.id}`} className="flex items-start gap-3 px-4 py-3">
              <Icon size={18} className="mt-0.5 shrink-0 text-ink-2" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[15px] font-semibold">{name(r)}</span>
                  <span className="shrink-0 text-[12px] text-muted">{r.sourceName === "Strava export" ? r.sourceName : SOURCE_LABEL[r.source] ?? r.source}</span>
                </p>
                <p className="text-[13px] text-muted">{fullDate(r.start)}</p>
                <p className="tnum text-[14px] text-ink-2">{facts.length ? facts.join(" · ") : "No metrics recorded"}</p>
              </div>
            </div>
          );
        })}
      </Card>
      {records.length > limit && (
        <Button className="mt-3 w-full" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more sessions</Button>
      )}
    </>
  );
}
