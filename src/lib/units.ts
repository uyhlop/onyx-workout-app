/**
 * One place for distance units. Metres are canonical internally; values are
 * converted only for display. Weight units stay in settings.unit (lb/kg).
 */
export type DistanceUnit = "mi" | "km";

export const M_PER_MI = 1609.344;
export const M_PER_KM = 1000;
export const FT_PER_M = 3.28084;

export const metresPer = (u: DistanceUnit) => (u === "mi" ? M_PER_MI : M_PER_KM);

export function toMetres(value: number, u: DistanceUnit): number {
  return value * metresPer(u);
}

export function fromMetres(m: number, u: DistanceUnit): number {
  return m / metresPer(u);
}

export function fmtDistance(m: number | null | undefined, u: DistanceUnit, digits = 2): string {
  if (m == null) return "—";
  const v = fromMetres(m, u);
  return `${v.toLocaleString(undefined, { maximumFractionDigits: v >= 100 ? 0 : digits })} ${u}`;
}

/** Seconds per mile/km from metres + seconds; null when either is missing or implausible. */
export function paceSecPer(distanceM: number | null | undefined, durationSec: number | null | undefined, u: DistanceUnit): number | null {
  if (!distanceM || !durationSec || distanceM < 50 || durationSec <= 0) return null;
  // Same plausibility range the server applies: 1:00–2:00:00 per mile.
  const perMile = durationSec / fromMetres(distanceM, "mi");
  if (perMile < 60 || perMile > 7200) return null;
  return durationSec / fromMetres(distanceM, u);
}

/** "8:05" */
export function fmtPaceValue(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtPace(sec: number | null | undefined, u: DistanceUnit): string {
  return sec == null ? "—" : `${fmtPaceValue(sec)}/${u}`;
}

export function fmtElevation(m: number | null | undefined, u: DistanceUnit): string {
  if (m == null) return "—";
  return u === "mi" ? `${Math.round(m * FT_PER_M).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`;
}
