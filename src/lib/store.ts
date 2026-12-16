"use client";

import { useSyncExternalStore } from "react";
import { loadData, saveData, STORAGE_KEY } from "./storage";
import type { AppData, Program, Session, Settings } from "./types";

let state: AppData | null = null;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastSaveError: string | null = null;
let listenersInstalled = false;
// Unsaved changes. Saving rewrites the whole document (and its backup), so
// leaving the app or reloading must not do it when nothing changed.
let dirty = false;

function ensure(): AppData {
  if (!state) {
    state = loadData();
    installGlobalListeners();
    // Persist once after load so a migrated document is written back in the new
    // schema; saveData skips the write when it is already stored as-is.
    if (typeof window !== "undefined") {
      dirty = true;
      const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 200));
      idle(() => flush());
    }
  }
  return state;
}

function installGlobalListeners() {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  const flushNow = () => flush();
  window.addEventListener("pagehide", flushNow);
  window.addEventListener("beforeunload", flushNow);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  // Another tab changed the data: adopt it.
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      const prev = state;
      state = loadData();
      dirty = false;
      if (prev) for (const h of changeHooks) h(prev, state, true);
      emit();
    }
  });
}

function emit() {
  for (const l of listeners) l();
}

export function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!state || !dirty) return;
  const r = saveData(state);
  if (r.ok) dirty = false;
  const err = r.ok ? null : r.error;
  if (err !== lastSaveError) {
    lastSaveError = err;
    emit();
  }
}

export function getSaveError() {
  return lastSaveError;
}

function schedule(immediate: boolean) {
  if (immediate) return flush();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 250);
}

type ChangeHook = (prev: AppData, next: AppData, fromSync: boolean) => void;
const changeHooks = new Set<ChangeHook>();

export const store = {
  get: ensure,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Replace the whole document. */
  set(next: AppData, immediate = false, fromSync = false) {
    const prev = ensure();
    state = next;
    dirty = true;
    schedule(immediate);
    for (const h of changeHooks) h(prev, next, fromSync);
    emit();
  },
  /** Called for every change; fromSync marks changes that came from the cloud. */
  onChange(h: ChangeHook) {
    changeHooks.add(h);
    return () => changeHooks.delete(h);
  },
  update(fn: (d: AppData) => AppData, immediate = false) {
    store.set(fn(ensure()), immediate);
  },
};

/** Mutate a deep copy of the active session. */
export function updateActive(fn: (s: Session) => void, immediate = false) {
  const d = ensure();
  if (!d.active) return;
  const copy = structuredClone(d.active);
  fn(copy);
  store.set({ ...d, active: copy }, immediate);
}

export function updateSettings(patch: Partial<Settings>) {
  store.update((d) => ({ ...d, settings: { ...d.settings, ...patch } }), true);
}

export function updateProgram(fn: (p: Program) => void) {
  store.update((d) => {
    const p = structuredClone(d.program);
    fn(p);
    return { ...d, program: p };
  }, true);
}

export function useApp(): AppData | null {
  return useSyncExternalStore(store.subscribe, store.get, () => null);
}

export function useSaveError(): string | null {
  return useSyncExternalStore(store.subscribe, getSaveError, () => null);
}
