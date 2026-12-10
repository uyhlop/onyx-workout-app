"use client";

import { Bike, Footprints, HeartPulse, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fromLocal, isRun, mergeCardio, monthlyTotals, runRecords, weeklyTotals, type CardioKind, type CardioRecord } from "@/lib/cardio";
import { loadImportedCardio, type ImportedCardio } from "@/lib/cardioRemote";
import { syncConfigured, useSync } from "@/lib/sync";
import type { AppData, CardioEntry } from "@/lib/types";
import { fmtDistance, fmtElevation, fmtPace, fmtPaceValue, fromMetres, paceSecPer, type DistanceUnit } from "@/lib/units";
import { useNow } from "@/lib/useNow";
import { fmtDate, fmtNum } from "@/lib/utils";
import { BarChart, LineChart } from "./charts";
import { Button, Card, Empty, SectionTitle } from "./ui";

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
  const now = useNow(60_000);
  const st = useSync();
  const unit: DistanceUnit = data.settings.distanceUnit ?? (data.settings.unit === "kg" ? "km" : "mi");
  const [remote, setRemote] = useState<ImportedCardio | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const signedIn = syncConfigured && !!st.email;

  const load = useCallback(() => {
    if (!st.email) return;
    setState("loading");
    loadImportedCardio(st.email)
      .then((r) => {
        setRemote(r);
        setState("idle");
      })
      .catch(() => setState("error"));
  }, [st.email]);
  useEffect(() => {
    // Imported workouts load when this view opens; local data never waits for them.
    if (signedIn) queueMicrotask(load);
  }, [signedIn, load]);

  const local = useMemo(() => data.activities.filter((a): a is CardioEntry => a.kind === "cardio").map(fromLocal), [data.activities]);
  const all = useMemo(() => mergeCardio(local, remote?.records ?? []), [local, remote]);
  const weeks = useMemo(() => weeklyTotals(all, 12, now), [all, now]);
  const runWeeks = useMemo(() => weeklyTotals(all, 12, now, isRun), [all, now]);
  const runMonths = useMemo(() => monthlyTotals(all, 6, now, isRun), [all, now]);
  const rec = useMemo(() => runRecords(all), [all]);
  const runs = all.filter(isRun);
  const paced = runs.map((r) => ({ r, p: paceSecPer(r.distanceM, r.durationSec, unit) })).filter((x) => x.p !== null).reverse();
  const hr = all.filter((r) => r.avgHr != null).slice().reverse();
  const thisWeek = weeks[weeks.length - 1];
  const thisWeekRuns = runWeeks[runWeeks.length - 1];
  const thisMonthRuns = runMonths[runMonths.length - 1];
  const wk = (t: number) => fmtDate(t, { month: "short", day: "numeric" });

  return (
    <div data-testid="cardio-progress">
      {signedIn && (
        <p className="mt-3 flex items-center justify-between gap-2 text-[13px] text-muted" aria-live="polite">
          <span>{state === "loading" ? "Loading imported workouts…" : state === "error" ? "Couldn't load imported workouts. Showing workouts logged here." : remote ? `Includes ${remote.records.length} imported workout${remote.records.length === 1 ? "" : "s"} (last 12 months)` : ""}</span>
          <Button size="sm" variant="ghost" onClick={load} aria-label="Reload imported workouts">
            <RefreshCw size={15} />
          </Button>
        </p>
      )}
      {all.length === 0 ? (
        <Empty icon={<Footprints size={26} />} title="No cardio yet">
          Log a run, ride or StairMaster session from Today or History{syncConfigured ? ", or import workouts from Settings → Connections" : ""}. Charts only use what you log or import.
        </Empty>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Cardio this week" value={`${thisWeek.sessions}`} note={`${fmtNum(thisWeek.durationSec / 60)} min`} />
            <Stat label="Running this week" value={fmtDistance(thisWeekRuns.distanceM, unit, 1)} note={`${thisWeekRuns.sessions} run${thisWeekRuns.sessions === 1 ? "" : "s"}`} />
            <Stat label="Running this month" value={fmtDistance(thisMonthRuns.distanceM, unit, 1)} />
            <Stat label="Longest run" value={rec.longest ? fmtDistance(rec.longest.distanceM, unit, 2) : "—"} note={rec.longest ? fmtDate(rec.longest.start) : undefined} />
          </div>

          {runs.length > 0 && (
            <>
              <SectionTitle>Running distance</SectionTitle>
              <Card className="space-y-4 p-4">
                <div>
                  <p className="mb-2 text-[13px] text-muted">Per week</p>
                  <BarChart title={`Running ${unit} per week`} unit={unit} format={(v) => fmtNum(v, 1)} bars={runWeeks.map((b) => ({ label: wk(b.start), value: fromMetres(b.distanceM, unit), detail: `${b.sessions} run${b.sessions === 1 ? "" : "s"}` }))} />
                </div>
                <div>
                  <p className="mb-2 text-[13px] text-muted">Per month</p>
                  <BarChart title={`Running ${unit} per month`} unit={unit} format={(v) => fmtNum(v, 1)} bars={runMonths.map((b) => ({ label: fmtDate(b.start, { month: "short" }), value: fromMetres(b.distanceM, unit), detail: `${b.sessions} runs` }))} />
                </div>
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
                      {fmtPace(b.secPerM * (unit === "mi" ? 1609.344 : 1000), unit)}
                      <span className="block text-[12px] text-muted">
                        {fmtDistance(b.run.distanceM, unit, 2)} · {fmtDate(b.run.start)}
                      </span>
                    </span>
                  </div>
                ))}
                <p className="px-4 py-2.5 text-[12px] leading-snug text-muted">Whole-run average pace, not a split or race time.</p>
              </Card>
            </>
          )}

          {paced.length > 1 && (
            <>
              <SectionTitle>Pace trend</SectionTitle>
              <Card className="p-4">
                <p className="mb-2 text-[13px] text-muted">Average pace per {unit} (lower is faster)</p>
                <LineChart title={`Running pace per ${unit}`} unit={`/${unit}`} format={fmtPaceValue} points={paced.map(({ r, p }) => ({ x: r.start, y: p!, label: wk(r.start) }))} />
              </Card>
            </>
          )}

          {hr.length > 1 && (
            <>
              <SectionTitle>Heart rate</SectionTitle>
              <Card className="p-4">
                <p className="mb-2 text-[13px] text-muted">Average heart rate per session</p>
                <LineChart title="Average heart rate" unit="bpm" points={hr.map((r) => ({ x: r.start, y: r.avgHr!, label: wk(r.start) }))} />
              </Card>
            </>
          )}

          {remote && remote.vo2max.length > 0 && (
            <>
              <SectionTitle>VO₂ max</SectionTitle>
              <Card className="p-4">
                <p className="tnum text-[26px] font-bold">
                  {fmtNum(remote.vo2max[remote.vo2max.length - 1].value, 1)} <span className="text-[14px] font-semibold text-muted">mL/kg/min · from Apple Health</span>
                </p>
                {remote.vo2max.length > 1 && (
                  <LineChart title="VO₂ max" unit="mL/kg/min" format={(v) => fmtNum(v, 1)} points={remote.vo2max.map((v) => ({ x: Date.parse(`${v.date}T12:00:00`), y: v.value, label: v.date }))} />
                )}
              </Card>
            </>
          )}

          <SectionTitle>Cardio minutes per week</SectionTitle>
          <Card className="p-4">
            <BarChart title="Cardio minutes per week" unit="min" bars={weeks.map((b) => ({ label: wk(b.start), value: Math.round(b.durationSec / 60), detail: `${b.sessions} sessions` }))} />
          </Card>

          <SectionTitle>Recent</SectionTitle>
          <Card className="divide-y divide-line/60" data-testid="cardio-recent">
            {all.slice(0, 15).map((r) => {
              const p = r.kind === "run" || r.kind === "walk" ? paceSecPer(r.distanceM, r.durationSec, unit) : null;
              const facts = [
                r.durationSec != null ? `${Math.round(r.durationSec / 60)} min` : null,
                r.distanceM != null ? fmtDistance(r.distanceM, unit) : null,
                p != null ? fmtPace(p, unit) : null,
                r.avgHr != null ? `${r.avgHr} bpm avg` : null,
                r.elevationM != null ? `${fmtElevation(r.elevationM, unit)} climb` : null,
              ].filter(Boolean);
              return (
                <div key={`${r.source}:${r.id}`} className="flex items-start gap-3 px-4 py-3">
                  {r.kind === "cycle" ? <Bike size={18} className="mt-0.5 shrink-0 text-ink-2" aria-hidden="true" /> : r.source === "onyx" ? <Footprints size={18} className="mt-0.5 shrink-0 text-ink-2" aria-hidden="true" /> : <HeartPulse size={18} className="mt-0.5 shrink-0 text-ink-2" aria-hidden="true" />}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[15px] font-semibold">{name(r)}</span>
                      <span className="shrink-0 text-[12px] text-muted">{SOURCE_LABEL[r.source] ?? r.source}</span>
                    </p>
                    <p className="text-[13px] text-muted">{fmtDate(r.start)}</p>
                    <p className="tnum text-[14px] text-ink-2">{facts.length ? facts.join(" · ") : "No metrics recorded"}</p>
                  </div>
                </div>
              );
            })}
          </Card>
        </>
      )}
    </div>
  );
}
