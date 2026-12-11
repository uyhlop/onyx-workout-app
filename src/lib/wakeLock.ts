"use client";

import { useEffect } from "react";

interface Sentinel {
  release(): Promise<void>;
  addEventListener(type: "release", fn: () => void): void;
}

/**
 * Keeps the screen on while `enabled` (Screen Wake Lock API). The browser drops
 * the lock when the page is hidden, so it's requested again when it comes back.
 * Does nothing where the API isn't available.
 */
export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    const api = (navigator as unknown as { wakeLock?: { request(type: "screen"): Promise<Sentinel> } }).wakeLock;
    if (!enabled || !api) return;
    let lock: Sentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (cancelled || lock || document.visibilityState !== "visible") return;
      try {
        lock = await api.request("screen");
        if (cancelled) {
          void lock.release();
          lock = null;
          return;
        }
        lock.addEventListener("release", () => {
          lock = null;
        });
      } catch {
        // Denied (e.g. battery saver): the workout still works, the screen may dim.
      }
    };
    const onVisible = () => void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (lock) void lock.release();
      lock = null;
    };
  }, [enabled]);
}
