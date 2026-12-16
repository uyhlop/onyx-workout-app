export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().slice(0, 12);
  return Math.random().toString(36).slice(2, 14);
}

export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** 0 = Monday … 6 = Sunday */
export function weekdayIndex(d: Date = new Date()): number {
  return (d.getDay() + 6) % 7;
}

export function startOfDay(t: number | Date): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function startOfWeek(t: number | Date = Date.now()): number {
  const d = new Date(startOfDay(t));
  d.setDate(d.getDate() - weekdayIndex(d));
  return d.getTime();
}

export function addDays(t: number, n: number): number {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export function dateKey(t: number | Date = Date.now()): string {
  const d = new Date(t);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function sameDay(a: number, b: number): boolean {
  return startOfDay(a) === startOfDay(b);
}

export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtDuration(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function fmtRest(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s}s`;
  return s ? `${m}:${String(s).padStart(2, "0")}` : `${m} min`;
}

// Building an Intl formatter is far slower than using one, and lists format
// hundreds of dates and numbers per render: keep one per set of options.
const dateFmts = new Map<string, Intl.DateTimeFormat>();
const numFmts = new Map<string, Intl.NumberFormat>();

/** A shared Intl.DateTimeFormat for these options (device locale). */
export function dateFormat(opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = JSON.stringify(opts);
  let f = dateFmts.get(k);
  if (!f) dateFmts.set(k, (f = new Intl.DateTimeFormat(undefined, opts)));
  return f;
}

/** A shared Intl.NumberFormat for these options (device locale). */
export function numberFormat(opts: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const k = JSON.stringify(opts);
  let f = numFmts.get(k);
  if (!f) numFmts.set(k, (f = new Intl.NumberFormat(undefined, opts)));
  return f;
}

const DEFAULT_DATE: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };

export function fmtDate(t: number, opts: Intl.DateTimeFormatOptions = DEFAULT_DATE): string {
  return dateFormat(opts).format(t);
}

/** Clock time, e.g. "7:05 PM". */
export function fmtTime(t: number): string {
  return dateFormat({ hour: "numeric", minute: "2-digit" }).format(t);
}

export function fmtNum(n: number, digits = 0): string {
  return numberFormat({ maximumFractionDigits: digits }).format(n);
}

/** Compact large numbers: 12,400 → 12.4k */
export function fmtCompact(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (Math.abs(n) >= 10_000) return `${Math.round(n / 1000)}k`;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return fmtNum(n);
}

export function fmtWeight(w: number | null | undefined): string {
  if (w === null || w === undefined) return "—";
  return fmtNum(w, 2);
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function roundTo(n: number, step: number): number {
  return Math.round(n / step) * step;
}

export function repRange(min: number, max: number, note?: string): string {
  if (note) return note;
  return min === max ? `${min}` : `${min}–${max}`;
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export function download(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
