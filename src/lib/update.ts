"use client";
/** A downloaded app update waiting to be applied (the service worker's "waiting" state). */
import { useSyncExternalStore } from "react";
import { flush } from "./store";

let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();

export function setWaitingUpdate(w: ServiceWorker | null) {
  waiting = w;
  for (const l of listeners) l();
}

export function useWaitingUpdate(): ServiceWorker | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => waiting,
    () => null,
  );
}

/** Save everything, then switch to the new version (the page reloads when it takes over). */
export function applyUpdate() {
  flush();
  waiting?.postMessage("skip-waiting");
}
