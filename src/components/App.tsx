"use client";

import { ChartLine, CalendarDays, Dumbbell, History, Settings as SettingsIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { haptic, installAudioUnlock } from "@/lib/feedback";
import { initSync } from "@/lib/sync";
import { needsSetup } from "@/lib/plan";
import { flush, store, useApp, useSaveError } from "@/lib/store";
import { usePrefetchCardio } from "@/lib/useCardio";
import { setWaitingUpdate } from "@/lib/update";
import type { Theme } from "@/lib/types";
import { cx } from "@/lib/utils";
import { HistoryScreen } from "./screens/History";
import { ProgramScreen } from "./screens/Program";
import { ProgressScreen } from "./screens/Progress";
import { SettingsScreen } from "./screens/Settings";
import { TodayScreen } from "./screens/Today";
import { AccountConflictSheet } from "./Account";
import { UpdateBanner, WhatsNewAfterUpdate } from "./WhatsNew";
import { markSeen, seenVersion } from "@/lib/releases";
import { RestTimerBar } from "./RestTimer";
import { SetupFlow } from "./Setup";
import { Toasts } from "./ui";

export type Tab = "today" | "program" | "history" | "progress" | "health" | "settings" | "setup";
// Connections & imports (formerly the Health tab) is opened from Settings and
// loaded on demand: most sessions never need its import parser.
const HealthScreen = lazy(() => import("./screens/Health").then((m) => ({ default: m.HealthScreen })));

const TABS: { id: Tab; label: string; Icon: typeof Dumbbell }[] = [
  { id: "today", label: "Today", Icon: Dumbbell },
  { id: "program", label: "Program", Icon: CalendarDays },
  { id: "history", label: "History", Icon: History },
  { id: "progress", label: "Progress", Icon: ChartLine },
  { id: "settings", label: "Settings", Icon: SettingsIcon },
];

function readTab(): Tab {
  const h = window.location.hash.replace("#", "") as Tab;
  // "health" is a screen without a tab (opened from Settings, and the target of import links).
  return h === "health" || h === "setup" || TABS.some((t) => t.id === h) ? h : "today";
}

function subscribeHash(fn: () => void) {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
}

let setupReturn: Tab = "settings";
/** Opens Goals & profile; closing it returns to the screen it was opened from. */
export function openSetup(from: Tab) {
  setupReturn = from;
  navigate("setup");
}

export function navigate(tab: Tab) {
  if (readTab() === tab) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  // replaceState keeps the back button from walking through every tab switch
  history.replaceState(null, "", tab === "today" ? window.location.pathname : `#${tab}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  window.scrollTo({ top: 0 });
}

function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#111110" : "#F5F2EB");
  // iOS reads this at launch: white status-bar text for dark, dark text for light.
  document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute("content", dark ? "black-translucent" : "default");
  try {
    localStorage.setItem("bo-ppl:theme", theme);
  } catch {
    /* ignore */
  }
}

function registerServiceWorker() {
  if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
  let reloading = false;
  // First install claims the page without a reload; only updates swap code under us.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading || !hadController) return;
    reloading = true;
    flush();
    window.location.reload();
  });
  navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .then((reg) => {
      // The banner explains the update and its notes before anyone taps Update.
      const offerUpdate = (w: ServiceWorker) => setWaitingUpdate(w);
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) offerUpdate(w);
        });
      });
      // Check for updates whenever the app comes back to the foreground.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
    })
    .catch((e) => console.warn("Service worker registration failed", e));
}

export function App() {
  const data = useApp();
  const [setupOnLaunch, setSetupOnLaunch] = useState<boolean | null>(null);
  const tab = useSyncExternalStore(subscribeHash, readTab, () => "today" as Tab);
  const saveError = useSaveError();
  const theme = data?.settings.theme;
  usePrefetchCardio();

  useEffect(() => {
    installAudioUnlock();
    registerServiceWorker();
    initSync();
    // Ask the browser not to evict our data under storage pressure.
    navigator.storage?.persist?.().catch(() => {});
  }, []);

  useEffect(() => {
    if (!theme) return;
    applyTheme(theme);
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const fn = () => applyTheme("system");
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [theme]);

  // Setting state during render (not in an effect) is React's pattern for deriving from a prop once.
  if (data && setupOnLaunch === null) {
    setSetupOnLaunch(needsSetup(data));
    // A fresh install starts on the current version, so finishing setup doesn't pop up release notes.
    if (!seenVersion() && !data.sessions.length && !data.activities.length && !data.profile.completedAt) markSeen();
  }

  if (!data) {
    return (
      <div className="flex min-h-dvh items-center justify-center" aria-busy="true">
        <Dumbbell className="animate-pulse text-muted" size={32} aria-label="Loading" />
      </div>
    );
  }

  // New users get the full-screen setup; anyone can reopen it from Settings → Goals & profile.
  // Decided once per launch, so clearing history mid-session doesn't throw someone into it.
  const firstRun = (setupOnLaunch ?? needsSetup(data)) && needsSetup(data);
  if (firstRun || tab === "setup") {
    return (
      <>
        <SetupFlow key={firstRun ? "new" : "edit"} data={data} mode={firstRun ? "new" : "edit"} onExit={() => navigate(firstRun ? "today" : setupReturn)} />
        <Toasts />
      </>
    );
  }

  const timerVisible = !!data.timer;

  return (
    <>
      <main
        className={cx("mx-auto w-full max-w-2xl", timerVisible ? "pb-[calc(env(safe-area-inset-bottom)+168px)]" : "pb-[calc(env(safe-area-inset-bottom)+96px)]")}
      >
        <UpdateBanner />
        {tab === "today" && <TodayScreen data={data} />}
        {tab === "program" && <ProgramScreen data={data} />}
        {tab === "history" && <HistoryScreen data={data} />}
        {tab === "progress" && <ProgressScreen data={data} />}
        {tab === "health" && (
          <Suspense fallback={<p className="py-16 text-center text-muted">Loading…</p>}>
            <HealthScreen data={data} />
          </Suspense>
        )}
        {tab === "settings" && <SettingsScreen data={data} />}
        {saveError && (
          <p role="alert" className="mx-5 mt-4 rounded-2xl bg-danger/15 p-3 text-sm text-danger">
            Saving failed ({saveError}). Export a backup from Settings now.
          </p>
        )}
      </main>
      <RestTimerBar data={data} />
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line/70 bg-card/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      >
        <ul className="mx-auto flex max-w-2xl">
          {TABS.map(({ id, label, Icon }) => {
            const active = tab === id || (tab === "health" && id === "settings");
            return (
              <li key={id} className="flex-1">
                <a
                  href={id === "today" ? "#" : `#${id}`}
                  aria-current={active ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    haptic(store.get().settings.vibration, 6);
                    navigate(id);
                  }}
                  className={cx(
                    "relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors",
                    active ? "text-ink" : "text-muted",
                  )}
                >
                  <Icon size={23} strokeWidth={active ? 2.3 : 1.8} aria-hidden="true" />
                  <span>{label}</span>
                  {id === "today" && data.active && !active && (
                    <span className="absolute right-[calc(50%-18px)] top-2 size-2 rounded-full bg-ink" aria-label="Workout in progress" />
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <AccountConflictSheet />
      <WhatsNewAfterUpdate />
      <Toasts />
    </>
  );
}
