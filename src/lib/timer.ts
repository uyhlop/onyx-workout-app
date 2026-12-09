"use client";

import { store } from "./store";
import type { RestTimer } from "./types";

/** Remaining ms computed from wall-clock timestamps, never from tick counts. */
export function remainingMs(t: RestTimer, now = Date.now()): number {
  if (t.pausedRemaining !== null) return t.pausedRemaining;
  if (t.endsAt === null) return 0;
  return Math.max(0, t.endsAt - now);
}

export function startRest(seconds: number, label: string) {
  const ms = seconds * 1000;
  store.update((d) => ({ ...d, timer: { endsAt: Date.now() + ms, pausedRemaining: null, durationMs: ms, label, alerted: false } }), true);
}

function patch(fn: (t: RestTimer) => RestTimer | null) {
  store.update((d) => (d.timer ? { ...d, timer: fn(d.timer) } : d), true);
}

export function pauseRest() {
  patch((t) => (t.endsAt === null ? t : { ...t, pausedRemaining: Math.max(0, t.endsAt - Date.now()), endsAt: null }));
}

export function resumeRest() {
  patch((t) => (t.pausedRemaining === null ? t : { ...t, endsAt: Date.now() + t.pausedRemaining, pausedRemaining: null }));
}

export function adjustRest(deltaSec: number) {
  const delta = deltaSec * 1000;
  patch((t) => {
    const rem = remainingMs(t);
    const next = Math.max(0, rem + delta);
    const durationMs = Math.max(next, t.durationMs + delta);
    if (t.pausedRemaining !== null) return { ...t, pausedRemaining: next, durationMs };
    return { ...t, endsAt: Date.now() + next, durationMs, alerted: next > 0 ? false : t.alerted };
  });
}

export function skipRest() {
  store.update((d) => ({ ...d, timer: null }), true);
}

export function markAlerted() {
  patch((t) => ({ ...t, alerted: true }));
}
