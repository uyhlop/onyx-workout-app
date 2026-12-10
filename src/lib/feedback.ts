"use client";

// Sound, vibration and haptics. Everything here is progressive enhancement:
// each call silently does nothing where the platform lacks support.

let ctx: AudioContext | null = null;

/** Must run inside a user gesture at least once (iOS requirement). */
export function unlockAudio() {
  if (typeof window === "undefined") return;
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    ctx = null;
  }
}

export function installAudioUnlock() {
  if (typeof window === "undefined") return;
  const handler = () => unlockAudio();
  window.addEventListener("pointerdown", handler, { passive: true });
  window.addEventListener("keydown", handler);
}

export function beep(pattern: number[] = [0, 0.28, 0.56]) {
  if (!ctx) return;
  try {
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    for (const offset of pattern) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.35, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.22);
    }
  } catch {
    /* ignore */
  }
}

export const canVibrate = () => typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

let switchEl: HTMLLabelElement | null = null;

/**
 * Light tap feedback. Uses the Vibration API (Android). On iOS 18+ Safari,
 * toggling a native `<input type="checkbox" switch>` produces a system haptic,
 * which is the only haptic available to web pages there.
 */
export function haptic(enabled: boolean, ms = 10) {
  if (!enabled || typeof window === "undefined") return;
  if (canVibrate()) {
    try {
      navigator.vibrate(ms);
      return;
    } catch {
      /* ignore */
    }
  }
  try {
    if (!switchEl) {
      switchEl = document.createElement("label");
      switchEl.setAttribute("aria-hidden", "true");
      switchEl.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.tabIndex = -1;
      switchEl.appendChild(input);
      document.body.appendChild(switchEl);
    }
    switchEl.click();
  } catch {
    /* ignore */
  }
}

export function vibratePattern(enabled: boolean, pattern: number[]) {
  if (enabled && canVibrate()) {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* ignore */
    }
  }
}

export async function notify(title: string, body: string) {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag: "rest-timer", icon: "/icons/icon-192.png", badge: "/icons/icon-192.png" });
    else new Notification(title, { body, tag: "rest-timer" });
  } catch {
    /* ignore */
  }
}
