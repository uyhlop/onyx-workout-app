"use client";

import { useEffect, useMemo, useState } from "react";
import { fromLocal, mergeCardio, type CardioRecord } from "./cardio";
import { loadImportedCardio, type ImportedCardio } from "./cardioRemote";
import { syncConfigured, useSync } from "./sync";
import type { AppData, CardioEntry } from "./types";

// One load per account per app session, shared by History and Progress.
let cache: { email: string; data: ImportedCardio } | null = null;

export type ImportState = "off" | "idle" | "loading" | "error";

/**
 * Every cardio activity: logged in Onyx plus imported into the account
 * (Apple Health, Strava, assistants), newest first, de-duplicated.
 */
export function useCardio(data: AppData) {
  const { email: signedIn } = useSync();
  const email = syncConfigured ? signedIn : null;
  const cached = email && cache?.email === email ? cache.data : null;
  const [remote, setRemote] = useState<{ email: string; data: ImportedCardio } | null>(cached && email ? { email, data: cached } : null);
  const [state, setState] = useState<ImportState>(email ? (cached ? "idle" : "loading") : "off");
  const [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState<string | null>(cached ? email : null);

  // Account changed (or signed out): drop the other account's imports right away.
  if ((remote && remote.email !== email) || (!email && state !== "off") || (email && state === "off")) {
    setRemote(null);
    setState(email ? "loading" : "off");
    setLoaded(null);
  }

  useEffect(() => {
    if (!email) return;
    if (reload === 0 && loaded === email) return;
    const controller = new AbortController();
    loadImportedCardio(email, controller.signal).then(
      (r) => {
        if (controller.signal.aborted) return;
        cache = { email, data: r };
        setRemote({ email, data: r });
        setLoaded(email);
        setState("idle");
      },
      () => {
        if (!controller.signal.aborted) setState("error");
      },
    );
    return () => controller.abort();
  }, [email, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const imported = remote?.email === email ? remote.data : null;
  const local = useMemo(() => data.activities.filter((a): a is CardioEntry => a.kind === "cardio").map(fromLocal), [data.activities]);
  const all: CardioRecord[] = useMemo(() => mergeCardio(local, imported?.records ?? []), [local, imported]);
  return {
    email,
    all,
    imported,
    state,
    reload: () => {
      setState("loading");
      setReload((n) => n + 1);
    },
  };
}
