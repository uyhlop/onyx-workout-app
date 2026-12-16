"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { fromLocal, mergeCardio, type CardioRecord } from "./cardio";
import { loadImportedCardio, type ImportedCardio } from "./cardioRemote";
import { idbGet, idbSet } from "./idb";
import { sameJson, syncConfigured, useSync } from "./sync";
import type { AppData, CardioEntry } from "./types";

export type ImportState = "off" | "idle" | "loading" | "error";

interface Entry {
  email: string;
  data: ImportedCardio | null;
  state: Exclude<ImportState, "off">;
}

// One copy per account, shared by every screen. A saved copy on the device
// (IndexedDB, cleared on sign-out) shows at once; the account is then read
// again in the background and replaces it.
const SAVED_KEY = "imported-cardio:v1";
let entry: Entry | null = null;
let inflight: { email: string; controller: AbortController } | null = null;
const listeners = new Set<() => void>();

function set(next: Entry | null) {
  entry = next;
  for (const l of listeners) l();
}

/** Start (or, with force, restart) loading this account's imported cardio. */
export function loadCardio(email: string, force = false) {
  if (entry?.email !== email) {
    inflight?.controller.abort();
    inflight = null;
    set({ email, data: null, state: "loading" });
    void idbGet<ImportedCardio & { email: string }>(SAVED_KEY).then((saved) => {
      if (saved?.email === email && entry?.email === email && !entry.data && Array.isArray(saved.records))
        set({ email, data: { records: saved.records, vo2max: saved.vo2max ?? [] }, state: entry.state });
    });
  } else if (inflight?.email === email || (!force && entry.state !== "error")) return;
  if (force) set({ ...entry!, state: "loading" });
  const controller = new AbortController();
  inflight = { email, controller };
  loadImportedCardio(email, controller.signal).then(
    (data) => {
      if (controller.signal.aborted || entry?.email !== email) return;
      inflight = null;
      // Usually nothing changed since the saved copy: keep it, so no screen re-renders.
      if (entry.data && sameJson(entry.data, data)) return set({ ...entry, state: "idle" });
      set({ email, data, state: "idle" });
      void idbSet(SAVED_KEY, { email, records: data.records, vo2max: data.vo2max });
    },
    () => {
      if (controller.signal.aborted || entry?.email !== email) return;
      inflight = null;
      set({ email, data: entry.data, state: "error" });
    },
  );
}

function forget() {
  inflight?.controller.abort();
  inflight = null;
  if (entry) set(null);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => entry;

/** The signed-in account's email when sync is configured, else null. */
function useAccount() {
  const { email } = useSync();
  return syncConfigured ? email : null;
}

/** Warm the imported-cardio copy soon after start-up so History and Progress open instantly. */
export function usePrefetchCardio() {
  const email = useAccount();
  useEffect(() => {
    if (!email) return forget();
    const t = setTimeout(() => loadCardio(email), 1200);
    return () => clearTimeout(t);
  }, [email]);
}

/**
 * Every cardio activity: logged in Onyx plus imported into the account
 * (Apple Health, Strava, assistants), newest first, de-duplicated.
 */
export function useCardio(data: AppData) {
  const email = useAccount();
  const current = useSyncExternalStore(subscribe, snapshot, () => null);
  useEffect(() => {
    if (email) loadCardio(email);
    else forget();
  }, [email]);

  const mine = email && current?.email === email ? current : null;
  const imported = mine?.data ?? null;
  // While the first read is pending, show "loading" rather than an empty history.
  const state: ImportState = !email ? "off" : mine?.state ?? "loading";
  const local = useMemo(() => data.activities.filter((a): a is CardioEntry => a.kind === "cardio").map(fromLocal), [data.activities]);
  const all: CardioRecord[] = useMemo(() => mergeCardio(local, imported?.records ?? []), [local, imported]);
  return {
    email,
    all,
    imported,
    state,
    reload: () => {
      if (email) loadCardio(email, true);
    },
  };
}
