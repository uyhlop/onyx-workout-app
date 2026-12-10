"use client";

/**
 * Optional account sync (Supabase). The app stays local-first: everything
 * works signed out and offline. When signed in, the whole document is kept in
 * one row per user (row-level security: only that user can read/write it).
 *
 * Merge rules, so two devices never lose each other's work:
 * - sessions, activities and custom exercises are unioned by id
 *   (same id on both sides: the side changed most recently wins);
 * - deletions are recorded as tombstones (id → time) and travel with the data;
 * - everything else (settings, program, notes, active workout, timer) comes
 *   from the side changed most recently.
 */

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";
import { migrate } from "./storage";
import { store } from "./store";
import type { AppData } from "./types";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SB_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
export const syncConfigured = Boolean(SB_URL && SB_KEY);

const META_KEY = "bo-ppl:sync";
const AUTH_KEY = "bo-ppl:auth";
const TABLE = "app_data";

type Tombstones = Record<string, number>;
interface Meta {
  tombstones: Tombstones;
  /** Last local change (ms). */
  changedAt: number;
  /** Local changes not yet uploaded. */
  dirty: boolean;
  syncedAt: number | null;
}

export type SyncState = "signed-out" | "idle" | "syncing" | "offline" | "error";
export interface SyncStatus {
  ready: boolean;
  email: string | null;
  state: SyncState;
  error: string | null;
  syncedAt: number | null;
}

// ---------- status store ----------
let status: SyncStatus = { ready: false, email: null, state: "signed-out", error: null, syncedAt: null };
const listeners = new Set<() => void>();
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  for (const l of listeners) l();
}
export function useSync(): SyncStatus {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => status,
    () => status,
  );
}

// ---------- meta ----------
function loadMeta(): Meta {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY) || "null");
    if (m && typeof m === "object") return { tombstones: m.tombstones ?? {}, changedAt: m.changedAt ?? 0, dirty: !!m.dirty, syncedAt: m.syncedAt ?? null };
  } catch {}
  return { tombstones: {}, changedAt: 0, dirty: true, syncedAt: null };
}
function saveMeta(m: Meta) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(m));
  } catch {}
}

// ---------- pure merge (exported for tests) ----------
/** JSON with sorted keys, so documents compare equal regardless of key order. */
export function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x,
  );
}

function mergeById<T extends { id: string }>(older: T[], newer: T[], tomb: Tombstones): T[] {
  const map = new Map<string, T>();
  for (const x of older) map.set(x.id, x);
  for (const x of newer) map.set(x.id, x);
  return [...map.values()].filter((x) => !(x.id in tomb));
}

export function mergeTombstones(a: Tombstones, b: Tombstones): Tombstones {
  const out: Tombstones = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

export function mergeDocs(local: AppData, localAt: number, remote: AppData, remoteAt: number, tomb: Tombstones): AppData {
  const localNewer = localAt >= remoteAt;
  const newer = localNewer ? local : remote;
  const older = localNewer ? remote : local;
  const sessions = mergeById(older.sessions, newer.sessions, tomb).sort((a, b) => a.startedAt - b.startedAt);
  const activities = mergeById(older.activities, newer.activities, tomb).sort((a, b) => a.at - b.at);
  const customExercises = mergeById(older.customExercises, newer.customExercises, tomb);
  let active = newer.active;
  if (active && (active.id in tomb || sessions.some((s) => s.id === active!.id))) active = null;
  return { ...newer, createdAt: Math.min(local.createdAt, remote.createdAt), sessions, activities, customExercises, active, timer: active ? newer.timer : null };
}

/** Ids present before a change and gone after it. */
function removedIds(prev: AppData, next: AppData): string[] {
  const out: string[] = [];
  const diff = <T extends { id: string }>(a: T[], b: T[]) => {
    if (a === b) return;
    const keep = new Set(b.map((x) => x.id));
    for (const x of a) if (!keep.has(x.id)) out.push(x.id);
  };
  diff(prev.sessions, next.sessions);
  diff(prev.activities, next.activities);
  diff(prev.customExercises, next.customExercises);
  return out;
}

// ---------- client ----------
let client: SupabaseClient | null = null;
let userId: string | null = null;
let channel: RealtimeChannel | null = null;
let changeSeq = 0;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let again = false;
let lastPushedAt = 0;
let initialized = false;

async function getClient(): Promise<SupabaseClient> {
  if (client) return client;
  const { createClient } = await import("@supabase/supabase-js");
  client = createClient(SB_URL, SB_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_KEY },
  });
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") onSignedOut();
    else if (session?.user && session.user.id !== userId) void onSignedIn(session.user.id, session.user.email ?? null);
  });
  return client;
}

function isOffline(e: unknown) {
  return (typeof navigator !== "undefined" && navigator.onLine === false) || (e instanceof TypeError && /fetch|network/i.test(e.message));
}

/** Call once on app start. Does nothing (and loads nothing) unless sync is configured. */
export function initSync() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  store.onChange((prev, next, fromSync) => {
    if (fromSync) return;
    const m = loadMeta();
    for (const id of removedIds(prev, next)) m.tombstones[id] = Date.now();
    m.changedAt = Date.now();
    m.dirty = true;
    saveMeta(m);
    changeSeq++;
    if (userId) schedulePush();
  });
  if (!syncConfigured) return setStatus({ ready: true });
  window.addEventListener("online", () => userId && void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (!userId) return;
    if (document.visibilityState === "visible") void syncNow();
    else if (loadMeta().dirty) void syncNow();
  });
  setInterval(() => {
    if (userId && document.visibilityState === "visible") void syncNow();
  }, 60_000);
  // Only load the Supabase library when this device has signed in before.
  if (!localStorage.getItem(AUTH_KEY)) return setStatus({ ready: true });
  void getClient()
    .then((c) => c.auth.getSession())
    .then(({ data }) => {
      const u = data.session?.user;
      if (u) void onSignedIn(u.id, u.email ?? null);
      else setStatus({ ready: true });
    })
    .catch(() => setStatus({ ready: true }));
}

function schedulePush() {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void syncNow(), 1500);
}

async function onSignedIn(id: string, email: string | null) {
  if (userId === id) return;
  userId = id;
  setStatus({ ready: true, email, state: "idle", error: null, syncedAt: loadMeta().syncedAt });
  await syncNow();
  subscribe();
}

function onSignedOut() {
  userId = null;
  if (channel && client) void client.removeChannel(channel);
  channel = null;
  setStatus({ ready: true, email: null, state: "signed-out", error: null });
}

function subscribe() {
  if (!client || !userId || channel) return;
  channel = client
    .channel(`app_data:${userId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: TABLE, filter: `user_id=eq.${userId}` }, (payload) => {
      const at = (payload.new as { changed_at?: number } | undefined)?.changed_at;
      if (at !== undefined && at === lastPushedAt) return; // our own write
      void syncNow();
    })
    .subscribe();
}

/** Pull, merge, and push if anything differs. Safe to call often. */
export function syncNow(): Promise<void> {
  if (!userId) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again && userId);
  })().finally(() => {
    running = null;
  });
  return running;
}

async function syncOnce() {
  const uid = userId;
  if (!uid) return;
  const c = await getClient();
  const seqAtStart = changeSeq;
  setStatus({ state: "syncing", error: null });
  try {
    const { data: row, error } = await c.from(TABLE).select("data, tombstones, changed_at").eq("user_id", uid).maybeSingle();
    if (error) throw error;
    const meta = loadMeta();
    const local = store.get();
    let merged = local;
    let tomb = meta.tombstones;
    let changedAt = meta.changedAt;
    let remote: AppData | null = null;
    if (row) {
      remote = migrate(row.data);
      tomb = mergeTombstones(meta.tombstones, (row.tombstones as Tombstones) ?? {});
      merged = mergeDocs(local, meta.changedAt, remote, Number(row.changed_at) || 0, tomb);
      changedAt = Math.max(meta.changedAt, Number(row.changed_at) || 0);
    }
    if (userId !== uid) return;
    // Don't clobber edits made while the request was in flight; the next round merges them.
    if (changeSeq !== seqAtStart) {
      again = true;
      return;
    }
    if (stable(merged) !== stable(local)) store.set(merged, true, true);
    const needPush = !row || stable(merged) !== stable(remote) || stable(tomb) !== stable(row.tombstones ?? {});
    if (needPush) {
      lastPushedAt = changedAt;
      const { error: upErr } = await c
        .from(TABLE)
        .upsert({ user_id: uid, data: merged, tombstones: tomb, changed_at: changedAt, updated_at: new Date().toISOString() });
      if (upErr) throw upErr;
    }
    const now = Date.now();
    saveMeta({ tombstones: tomb, changedAt, dirty: changeSeq !== seqAtStart, syncedAt: now });
    setStatus({ state: "idle", syncedAt: now, error: null });
  } catch (e) {
    if (isOffline(e)) return setStatus({ state: "offline", error: null });
    const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
    setStatus({ state: "error", error: /relation .* does not exist|schema cache/i.test(msg) ? "Sync isn't set up on the server yet." : msg });
  }
}

// ---------- account actions ----------
function friendly(msg: string) {
  if (/email not confirmed/i.test(msg)) return "Email not confirmed.";
  if (/invalid login credentials/i.test(msg)) return "Wrong email or password.";
  if (/already registered|already exists/i.test(msg)) return "That email already has an account. Sign in instead.";
  if (/password should be at least/i.test(msg)) return "Use a password of at least 6 characters.";
  if (/rate limit/i.test(msg)) return "Too many attempts. Wait a few minutes and try again.";
  if (/failed to fetch|network/i.test(msg)) return "You're offline. Connect to the internet to sign in.";
  return msg;
}

export async function signIn(email: string, password: string): Promise<string | null> {
  try {
    const c = await getClient();
    const { data, error } = await c.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return friendly(error.message);
    if (data.user) await onSignedIn(data.user.id, data.user.email ?? null);
    return null;
  } catch (e) {
    return friendly(e instanceof Error ? e.message : String(e));
  }
}

export async function signUp(email: string, password: string): Promise<string | null> {
  try {
    const c = await getClient();
    const { data, error } = await c.auth.signUp({ email: email.trim(), password });
    if (error) return friendly(error.message);
    if (data.session?.user) {
      await onSignedIn(data.session.user.id, data.session.user.email ?? null);
      return null;
    }
    // Email confirmation is turned on in Supabase: try signing in anyway, and explain if it's blocked.
    const r = await signIn(email, password);
    return r && /not confirmed/i.test(r) ? "Account created. Confirm it from the email Supabase sent, then sign in." : r;
  } catch (e) {
    return friendly(e instanceof Error ? e.message : String(e));
  }
}

export async function signOut() {
  if (userId && loadMeta().dirty) await syncNow().catch(() => {});
  const c = await getClient();
  await c.auth.signOut().catch(() => {});
  onSignedOut();
}
