"use client";

import { Minus, Pause, Play, Plus, SkipForward, Timer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { beep, notify, vibratePattern } from "@/lib/feedback";
import { adjustRest, markAlerted, pauseRest, remainingMs, resumeRest, skipRest } from "@/lib/timer";
import type { AppData } from "@/lib/types";
import { fmtClock } from "@/lib/utils";
import { IconButton } from "./ui";

/** Re-render on a short interval; the displayed value always comes from timestamps. */
function useNow(active: boolean, ms = 250) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), ms);
    const onVis = () => setNow(Date.now());
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [active, ms]);
  return now;
}

export function RestTimerBar({ data }: { data: AppData }) {
  const t = data.timer;
  const now = useNow(!!t);
  const settingsRef = useRef(data.settings);
  useEffect(() => {
    settingsRef.current = data.settings;
  });

  // Completion feedback, fired exactly once per timer (persisted `alerted` flag).
  const endsAt = t?.endsAt ?? null;
  const alerted = t?.alerted ?? true;
  useEffect(() => {
    if (endsAt === null || alerted) return;
    const fire = () => {
      const s = settingsRef.current;
      if (s.sound) beep();
      vibratePattern(s.vibration, [200, 100, 200, 100, 300]);
      if (document.visibilityState === "hidden" && s.notifications) void notify("Rest complete", "Time for your next set.");
      markAlerted();
    };
    const delay = endsAt - Date.now();
    if (delay < -60_000) {
      // Finished long ago (app was closed): don't beep out of context.
      markAlerted();
      return;
    }
    if (delay <= 0) {
      fire();
      return;
    }
    const id = setTimeout(fire, delay);
    return () => clearTimeout(id);
  }, [endsAt, alerted]);

  // Auto-dismiss a finished timer after 30 s.
  useEffect(() => {
    if (endsAt === null) return;
    const id = setTimeout(() => skipRest(), Math.max(0, endsAt - Date.now()) + 30_000);
    return () => clearTimeout(id);
  }, [endsAt]);

  if (!t) return null;
  const rem = remainingMs(t, now);
  const paused = t.pausedRemaining !== null;
  const done = !paused && rem <= 0;
  const pct = t.durationMs ? 1 - rem / t.durationMs : 1;

  return (
    <div
      className="fixed inset-x-0 z-40 px-3 bottom-[calc(env(safe-area-inset-bottom)+66px)]"
      role="timer"
      aria-label={done ? "Rest complete" : `Rest timer ${fmtClock(rem)} remaining${paused ? ", paused" : ""}`}
      data-testid="rest-timer"
    >
      <div className="relative mx-auto flex max-w-2xl items-center gap-1 overflow-hidden rounded-[22px] border border-line bg-card py-1.5 pl-4 pr-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.35)]">
        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-line" aria-hidden="true">
          <div className="h-full bg-ink transition-[width] duration-200 ease-linear" style={{ width: `${Math.min(100, pct * 100)}%` }} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted">
            <Timer size={13} aria-hidden="true" />
            <span className="truncate">{done ? "Rest complete" : paused ? "Paused" : t.label}</span>
          </div>
          <div className="tnum text-[26px] font-bold leading-tight" data-testid="rest-remaining">
            {done ? "Go" : fmtClock(rem)}
          </div>
        </div>
        {!done && (
          <>
            <IconButton label="Subtract 15 seconds" onClick={() => adjustRest(-15)}>
              <span className="flex items-center text-[13px] font-bold">
                <Minus size={14} />
                15
              </span>
            </IconButton>
            <IconButton label="Add 15 seconds" onClick={() => adjustRest(15)}>
              <span className="flex items-center text-[13px] font-bold">
                <Plus size={14} />
                15
              </span>
            </IconButton>
            <IconButton label={paused ? "Resume timer" : "Pause timer"} onClick={() => (paused ? resumeRest() : pauseRest())} className="bg-field text-ink">
              {paused ? <Play size={20} /> : <Pause size={20} />}
            </IconButton>
          </>
        )}
        <IconButton label={done ? "Dismiss timer" : "Skip rest"} onClick={() => skipRest()} className={done ? "bg-ink text-on-ink" : ""}>
          <SkipForward size={20} />
        </IconButton>
      </div>
    </div>
  );
}
