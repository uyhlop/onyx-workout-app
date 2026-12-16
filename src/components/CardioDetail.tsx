"use client";

import { Bike, ChevronRight, Footprints, HeartPulse, Pencil, Trash2, Trophy } from "lucide-react";
import { useMemo, useState } from "react";
import { activityInsights, speedPerHour, type CardioKind, type CardioRecord } from "@/lib/cardio";
import { store } from "@/lib/store";
import type { Activity, AppData } from "@/lib/types";
import { fmtDistance, fmtElevation, fmtPace, paceSecPer, type DistanceUnit } from "@/lib/units";
import { cx } from "@/lib/utils";
import { ActivitySheet } from "./ActivityLog";
import { Button, Confirm, Sheet, toast } from "./ui";

export const KIND_LABEL: Record<CardioKind, string> = { run: "Run", walk: "Walk", cycle: "Ride", stair: "Stair climber", row: "Row", elliptical: "Elliptical", other: "Cardio" };
export const SOURCE_LABEL: Record<string, string> = {
  onyx: "Logged in Onyx",
  apple_health: "Apple Health",
  health_export: "Health export",
  strava: "Strava",
  chatgpt: "ChatGPT",
  mcp: "Assistant",
  manual: "Manual",
  onyx_app: "Onyx",
};

export function cardioName(r: CardioRecord) {
  const base = r.label ?? KIND_LABEL[r.kind];
  return r.kind === "run" && r.indoor ? "Treadmill run" : base;
}

export function sourceLabel(r: CardioRecord) {
  return r.sourceName === "Strava export" ? r.sourceName : SOURCE_LABEL[r.source] ?? r.source;
}

/** "1:02:05" / "42:10" */
export function fmtClock(sec: number | null | undefined): string {
  if (sec == null) return "—";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export const distanceUnitOf = (d: AppData): DistanceUnit => d.settings.distanceUnit ?? (d.settings.unit === "kg" ? "km" : "mi");

/** Headline facts for a list row: time · distance · pace or speed · HR · climb. */
export function cardioFacts(r: CardioRecord, unit: DistanceUnit): string[] {
  const p = r.kind === "run" || r.kind === "walk" ? paceSecPer(r.distanceM, r.durationSec, unit) : null;
  const v = r.kind === "cycle" ? speedPerHour(r.distanceM, r.durationSec, unit) : null;
  return [
    r.distanceM != null ? fmtDistance(r.distanceM, unit) : null,
    r.durationSec != null ? fmtClock(r.durationSec) : null,
    p != null ? fmtPace(p, unit) : null,
    v != null ? `${v.toFixed(1)} ${unit === "mi" ? "mph" : "km/h"}` : null,
    r.avgHr != null ? `${r.avgHr} bpm` : null,
    r.elevationM != null ? `${fmtElevation(r.elevationM, unit)} climb` : null,
    r.calories != null ? `${r.source === "onyx" ? "~" : ""}${Math.round(r.calories).toLocaleString()} kcal` : null,
  ].filter((x): x is string => !!x);
}

const rowDate = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format;

/** One tappable cardio row: name, source, date and the headline numbers. */
export function CardioRow({ r, unit, onOpen }: { r: CardioRecord; unit: DistanceUnit; onOpen: (r: CardioRecord) => void }) {
  const facts = cardioFacts(r, unit);
  const Icon = r.kind === "cycle" ? Bike : r.source === "onyx" ? Footprints : HeartPulse;
  return (
    <button type="button" onClick={() => onOpen(r)} className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-field" data-testid="cardio-row">
      <Icon size={18} className="mt-0.5 shrink-0 text-ink-2" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[15px] font-semibold">{r.title ?? cardioName(r)}</span>
          <span className="shrink-0 text-[12px] text-muted">{sourceLabel(r)}</span>
        </span>
        <span className="block text-[13px] text-muted">{rowDate(r.start)}</span>
        <span className="tnum block text-[14px] text-ink-2">{facts.length ? facts.join(" · ") : "No metrics recorded"}</span>
      </span>
      <ChevronRight size={18} className="mt-3 shrink-0 text-muted" aria-hidden="true" />
    </button>
  );
}

const longDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format;
const timeOf = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format;

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl bg-field p-3">
      <p className="text-[12px] text-muted">{label}</p>
      <p className="tnum text-[20px] font-bold leading-tight">{value}</p>
      {note && <p className="mt-0.5 text-[12px] leading-snug text-muted">{note}</p>}
    </div>
  );
}

/**
 * Everything recorded for one cardio activity, plus how it compares with the
 * user's own history. Missing metrics are left out, never estimated.
 */
export function CardioDetailSheet({ record, all, data, onClose }: { record: CardioRecord | null; all: CardioRecord[]; data: AppData; onClose: () => void }) {
  return (
    <Sheet open={!!record} onClose={onClose} title={record ? (record.title ?? cardioName(record)) : ""} full>
      {record && <Detail key={`${record.source}:${record.id}`} r={record} all={all} data={data} onClose={onClose} />}
    </Sheet>
  );
}

function Detail({ r, all, data, onClose }: { r: CardioRecord; all: CardioRecord[]; data: AppData; onClose: () => void }) {
  const unit = distanceUnitOf(data);
  const [edit, setEdit] = useState<Activity | null>(null);
  const [del, setDel] = useState(false);
  const insights = useMemo(() => activityInsights(r, all, unit), [r, all, unit]);
  const pace = r.kind === "cycle" ? null : paceSecPer(r.distanceM, r.durationSec, unit);
  const speed = speedPerHour(r.distanceM, r.durationSec, unit);
  const elapsed = r.endedAt && r.endedAt > r.start ? (r.endedAt - r.start) / 1000 : null;
  const showElapsed = elapsed != null && r.durationSec != null && elapsed - r.durationSec >= 60;
  const local = r.source === "onyx" ? data.activities.find((a) => a.id === r.id) ?? null : null;
  const climbRate = r.elevationM && r.distanceM ? fmtElevation((r.elevationM / r.distanceM) * (unit === "mi" ? 1609.344 : 1000), unit) : null;

  const stats: { label: string; value: string; note?: string }[] = [];
  if (r.distanceM != null) stats.push({ label: "Distance", value: fmtDistance(r.distanceM, unit) });
  if (r.durationSec != null) stats.push({ label: showElapsed ? "Moving time" : "Time", value: fmtClock(r.durationSec) });
  if (showElapsed) stats.push({ label: "Elapsed time", value: fmtClock(elapsed), note: "Start to finish, including stops" });
  if (pace != null) stats.push({ label: "Average pace", value: fmtPace(pace, unit), note: r.paceDerived ? "From time and distance" : undefined });
  if (speed != null && (r.kind === "cycle" || r.kind === "run")) stats.push({ label: "Average speed", value: `${speed.toFixed(1)} ${unit === "mi" ? "mph" : "km/h"}` });
  if (r.avgHr != null) stats.push({ label: "Average heart rate", value: `${r.avgHr} bpm` });
  if (r.maxHr != null) stats.push({ label: "Max heart rate", value: `${r.maxHr} bpm` });
  if (r.elevationM != null) stats.push({ label: "Elevation gain", value: fmtElevation(r.elevationM, unit), note: climbRate ? `${climbRate} per ${unit}` : undefined });
  if (r.calories != null) stats.push({ label: "Calories", value: `${r.source === "onyx" ? "~" : ""}${Math.round(r.calories).toLocaleString()} kcal`, note: r.source === "onyx" ? "Estimate" : undefined });
  if (r.cadence != null) stats.push({ label: "Cadence", value: `${Math.round(r.cadence)} ${r.cadenceUnit ?? (r.kind === "cycle" ? "rpm" : "spm")}` });
  if (r.intensity) stats.push({ label: "Effort", value: r.intensity[0].toUpperCase() + r.intensity.slice(1) });

  return (
    <div data-testid="cardio-detail">
      <p className="text-[15px] text-ink-2">
        {longDate(r.start)} · {timeOf(r.start)}
      </p>
      <p className="mt-0.5 text-[13px] text-muted">
        {r.title ? `${cardioName(r)} · ` : ""}
        {r.indoor === true && r.kind !== "run" ? "Indoor · " : ""}
        {sourceLabel(r)}
      </p>

      {stats.length ? (
        <div className="mt-4 grid grid-cols-2 gap-2" data-testid="cardio-detail-stats">
          {stats.map((s) => (
            <Stat key={s.label} {...s} />
          ))}
        </div>
      ) : (
        <p className="mt-4 text-[15px] text-muted">No metrics were recorded for this activity.</p>
      )}

      {insights.length > 0 && (
        <section className="mt-6" data-testid="cardio-insights">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Compared with your history</h3>
          <ul className="space-y-2">
            {insights.map((i) => (
              <li key={i.title} className={cx("flex gap-3 rounded-2xl p-3", i.best ? "bg-ok/12" : "bg-field")}>
                {i.best && <Trophy size={18} className="mt-0.5 shrink-0 text-ok" aria-label="Personal best" />}
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">{i.title}</p>
                  {i.detail && <p className="text-[13px] leading-snug text-muted">{i.detail}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.notes && (
        <section className="mt-6">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Notes</h3>
          <p className="whitespace-pre-wrap text-[15px]">{r.notes}</p>
        </section>
      )}

      {local ? (
        <div className="mt-6 flex gap-2">
          <Button className="flex-1" onClick={() => setEdit(local)}>
            <Pencil size={18} /> Edit
          </Button>
          <Button variant="danger" className="flex-1" onClick={() => setDel(true)}>
            <Trash2 size={18} /> Delete
          </Button>
        </div>
      ) : (
        <p className="mt-6 text-[13px] leading-snug text-muted">Imported from {sourceLabel(r)}. Change or remove it where it came from, or from Settings → Connections.</p>
      )}
      <ActivitySheet data={data} kind={edit && edit.kind === "cardio" ? "cardio" : null} editing={edit ?? undefined} onClose={() => setEdit(null)} />
      <Confirm
        open={del}
        title="Delete activity?"
        message="This activity will be permanently removed."
        confirmLabel="Delete"
        danger
        onCancel={() => setDel(false)}
        onConfirm={() => {
          store.update((d) => ({ ...d, activities: d.activities.filter((x) => x.id !== r.id) }), true);
          setDel(false);
          onClose();
          toast("Activity deleted");
        }}
      />
    </div>
  );
}
