"use client";

import { useState, type ReactNode } from "react";
import { cx, fmtCompact, fmtNum } from "@/lib/utils";

const W = 340;

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}

/** Screen-reader / table view of every chart's data. */
function DataTable({ caption, rows, headers }: { caption: string; rows: (string | number)[][]; headers: string[] }) {
  return (
    <div className="sr-only">
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          {headers.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

function Readout({ children }: { children: ReactNode }) {
  return <div className="tnum mb-2 min-h-[22px] text-[14px] font-semibold text-ink">{children}</div>;
}

export interface LinePoint {
  x: number;
  y: number;
  label: string;
}

export function LineChart({
  points,
  unit,
  title,
  height = 170,
  format,
}: {
  points: LinePoint[];
  unit: string;
  title: string;
  height?: number;
  /** Formats values for ticks, the readout and the data table. Defaults to plain numbers. */
  format?: (v: number) => string;
}) {
  const [sel, setSel] = useState<number | null>(null);
  if (points.length === 0) return null;
  const pad = { l: 40, r: 12, t: 10, b: 24 };
  const ys = points.map((p) => p.y);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  const span = hi - lo || Math.max(1, hi * 0.1);
  lo = Math.max(0, lo - span * 0.15);
  hi = hi + span * 0.15;
  const x0 = points[0].x;
  const x1 = points[points.length - 1].x;
  const sx = (x: number) => (points.length === 1 ? (pad.l + W - pad.r) / 2 : pad.l + ((x - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r));
  const sy = (y: number) => pad.t + (1 - (y - lo) / (hi - lo || 1)) * (height - pad.t - pad.b);
  const d = points.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join("");
  const ticks = [lo, (lo + hi) / 2, hi];
  const active = sel !== null ? points[sel] : points[points.length - 1];

  const pick = (clientX: number, rect: DOMRect) => {
    const x = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(sx(points[i].x) - x) < Math.abs(sx(points[best].x) - x)) best = i;
    setSel(best);
  };

  return (
    <figure>
      <Readout>
        {active.label} · {format ? format(active.y) : fmtNum(active.y, 1)} {unit}
        {sel === null && <span className="ml-1 font-normal text-muted">(latest)</span>}
      </Readout>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="w-full touch-pan-y select-none"
        role="img"
        aria-label={`${title}. ${points.length} points.`}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerDown={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setSel(null)}
      >
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} stroke="var(--line)" strokeWidth={1} strokeDasharray={i === 0 ? undefined : "2 4"} />
            <text x={pad.l - 6} y={sy(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)" className="tnum">
              {format ? format(t) : fmtCompact(t)}
            </text>
          </g>
        ))}
        {sel !== null && <line x1={sx(active.x)} x2={sx(active.x)} y1={pad.t} y2={height - pad.b} stroke="var(--muted)" strokeWidth={1} />}
        <path d={d} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={sx(p.x)}
            cy={sy(p.y)}
            r={sel === i || (sel === null && i === points.length - 1) ? 5 : points.length > 24 ? 0 : 3.5}
            fill="var(--ink)"
            stroke="var(--card)"
            strokeWidth={2}
          />
        ))}
        <text x={pad.l} y={height - 6} fontSize={11} fill="var(--muted)">
          {points[0].label}
        </text>
        {points.length > 1 && (
          <text x={W - pad.r} y={height - 6} fontSize={11} fill="var(--muted)" textAnchor="end">
            {points[points.length - 1].label}
          </text>
        )}
      </svg>
      <DataTable caption={title} headers={["Date", unit]} rows={points.map((p) => [p.label, format ? format(p.y) : fmtNum(p.y, 1)])} />
    </figure>
  );
}

export interface Bar {
  label: string;
  value: number;
  detail?: string;
}

export function BarChart({ bars, unit, title, height = 160, format = (v: number) => fmtNum(v) }: { bars: Bar[]; unit: string; title: string; height?: number; format?: (v: number) => string }) {
  const [sel, setSel] = useState<number | null>(null);
  if (bars.length === 0) return null;
  const pad = { l: 36, r: 4, t: 8, b: 22 };
  const max = niceMax(Math.max(...bars.map((b) => b.value)));
  const inner = W - pad.l - pad.r;
  const slot = inner / bars.length;
  const bw = Math.max(2, Math.min(28, slot - 2)); // 2px surface gap between bars
  const sy = (v: number) => pad.t + (1 - v / max) * (height - pad.t - pad.b);
  const labelEvery = Math.ceil(bars.length / 7);
  const active = sel !== null ? bars[sel] : null;
  return (
    <figure>
      <Readout>
        {active ? (
          <>
            {active.label} · {format(active.value)} {unit}
            {active.detail && <span className="ml-1 font-normal text-muted">{active.detail}</span>}
          </>
        ) : (
          <span className="font-normal text-muted">Tap a bar for details</span>
        )}
      </Readout>
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full select-none" role="img" aria-label={`${title}. ${bars.length} bars.`} onPointerLeave={() => setSel(null)}>
        {[0, max / 2, max].map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} stroke="var(--line)" strokeWidth={1} strokeDasharray={i === 0 ? undefined : "2 4"} />
            <text x={pad.l - 6} y={sy(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)" className="tnum">
              {fmtCompact(t)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const cx0 = pad.l + slot * i + slot / 2;
          const y = sy(b.value);
          const h = height - pad.b - y;
          const r = Math.min(4, bw / 2, h);
          // Rounded data end, square at the baseline.
          const path =
            h > 0
              ? `M${cx0 - bw / 2},${height - pad.b} V${y + r} Q${cx0 - bw / 2},${y} ${cx0 - bw / 2 + r},${y} H${cx0 + bw / 2 - r} Q${cx0 + bw / 2},${y} ${cx0 + bw / 2},${y + r} V${height - pad.b} Z`
              : "";
          return (
            <g key={i} onPointerEnter={() => setSel(i)} onPointerDown={() => setSel(i)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={height - pad.t - pad.b} fill="transparent" />
              {path && <path d={path} fill="var(--ink)" opacity={sel === null || sel === i ? 1 : 0.45} />}
              {i % labelEvery === 0 && (
                <text x={cx0} y={height - 6} fontSize={10.5} fill="var(--muted)" textAnchor="middle">
                  {b.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <DataTable caption={title} headers={["Period", unit]} rows={bars.map((b) => [b.label, format(b.value)])} />
    </figure>
  );
}

export function HBars({ rows, unit, title }: { rows: { label: string; value: number }[]; unit: string; title: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure>
      <ul className="space-y-2.5" aria-label={title}>
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[96px_1fr_40px] items-center gap-2 text-[14px]">
            <span className="truncate text-ink-2">{r.label}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-field" aria-hidden="true">
              <span className="block h-full rounded-full bg-ink" style={{ width: `${(r.value / max) * 100}%` }} />
            </span>
            <span className="tnum text-right font-semibold" aria-label={`${fmtNum(r.value, 1)} ${unit}`}>
              {fmtNum(r.value, 1)}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** GitHub-style consistency grid: columns are weeks (Mon→Sun rows). */
export function Heatmap({ weeks, title }: { weeks: { start: number; days: { t: number; workouts: number; activity: boolean; future: boolean }[] }[]; title: string }) {
  const [sel, setSel] = useState<string | null>(null);
  return (
    <figure>
      <Readout>{sel ?? <span className="font-normal text-muted">Tap a day</span>}</Readout>
      <div className="flex gap-[3px] overflow-hidden" role="img" aria-label={title}>
        {weeks.map((w) => (
          <div key={w.start} className="flex min-w-0 flex-1 flex-col gap-[3px]">
            {w.days.map((d) => {
              const label = `${new Date(d.t).toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${d.workouts ? `${d.workouts} workout${d.workouts > 1 ? "s" : ""}` : "no workout"}${d.activity ? " + cardio/recovery" : ""}`;
              return (
                <button
                  type="button"
                  key={d.t}
                  aria-label={label}
                  onClick={() => setSel(label)}
                  className={cx(
                    "aspect-square w-full max-w-7 rounded-[4px]",
                    d.future ? "bg-transparent" : d.workouts ? "bg-ink" : d.activity ? "bg-ink-2/45" : "bg-field",
                  )}
                  disabled={d.future}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-3 text-[12px] text-muted">
        <span className="flex items-center gap-1">
          <span className="size-3 rounded-[3px] bg-ink" /> Workout
        </span>
        <span className="flex items-center gap-1">
          <span className="size-3 rounded-[3px] bg-ink-2/45" /> Cardio / recovery
        </span>
        <span className="flex items-center gap-1">
          <span className="size-3 rounded-[3px] bg-field" /> None
        </span>
      </div>
    </figure>
  );
}
