"use client";

import { Bell, ChevronRight, Download, FileJson, Info, Link2, Share, Target, Upload, Volume2 } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { ALL_EQUIPMENT, EQUIPMENT_LABEL, getExercise, HOME_EQUIPMENT } from "@/lib/exercises";
import { activitiesCsv, workoutsCsv } from "@/lib/export";
import { beep, canVibrate, unlockAudio, vibratePattern } from "@/lib/feedback";
import { convertUnits, defaultData, migrate, DataError, storageBytes } from "@/lib/storage";
import { store, updateProgram, updateSettings } from "@/lib/store";
import type { AppData, Equipment, GymProfile, Settings } from "@/lib/types";
import { dateKey, download, fmtNum, fmtRest } from "@/lib/utils";
import { syncConfigured } from "@/lib/sync";
import { AccountCard } from "../Account";
import { ChangelogSheet } from "../WhatsNew";
import { APP_VERSION } from "@/lib/releases";
import { navigate, openSetup } from "../App";
import { Button, Card, Chip, Confirm, Field, inputCls, ScreenHeader, SectionTitle, Segmented, Stepper, toast, Toggle } from "../ui";

const noop = () => () => {};
function useIsStandalone() {
  return useSyncExternalStore(
    noop,
    () => window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true,
    () => false,
  );
}


const GOAL_LABEL: Record<string, string> = { muscle: "Build muscle", strength: "Get stronger", fat_loss: "Lose fat", endurance: "Endurance", health: "General health" };

function profileSummary(d: AppData): string {
  const p = d.profile;
  if (!p.completedAt) return "Goals, health info, schedule and a plan built for you";
  const parts = [p.goals.map((g) => GOAL_LABEL[g]).join(", "), `${p.trainingDays.length} days a week`, `${p.sessionMinutes} min`];
  return parts.filter(Boolean).join(" · ");
}

export function SettingsScreen({ data }: { data: AppData }) {
  const s = data.settings;
  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<AppData | null>(null);
  const [unitChange, setUnitChange] = useState<Settings["unit"] | null>(null);
  const [clearHistory, setClearHistory] = useState(false);
  const [resetAll, setResetAll] = useState(false);
  const [changelog, setChangelog] = useState(false);
  const [perm, setPerm] = useState<string>(() => (typeof Notification !== "undefined" ? Notification.permission : "unsupported"));
  const standalone = useIsStandalone();
  const bytes = storageBytes();

  const setProfile = (p: GymProfile) => {
    if (p === "commercial") updateSettings({ gymProfile: p, equipment: [...ALL_EQUIPMENT] });
    else if (p === "home") updateSettings({ gymProfile: p, equipment: [...HOME_EQUIPMENT] });
    else updateSettings({ gymProfile: p });
  };
  const toggleEq = (e: Equipment) => {
    const has = s.equipment.includes(e);
    updateSettings({ gymProfile: "custom", equipment: has ? s.equipment.filter((x) => x !== e) : [...s.equipment, e] });
  };

  const applyRestToProgram = () => {
    updateProgram((p) => {
      for (const d of p.days)
        for (const pe of d.exercises) {
          const lc = getExercise(pe.exerciseId, data.customExercises).loadClass;
          pe.restSec = lc === "heavy" ? s.restHeavy : lc === "moderate" ? s.restModerate : s.restIsolation;
        }
    });
    toast("Rest times applied to every exercise in your program");
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const text = await f.text();
      setPendingImport(migrate(JSON.parse(text)));
    } catch (e) {
      toast(e instanceof DataError ? e.message : "That file isn't a valid backup.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const enableNotifications = async (on: boolean) => {
    if (!on) return updateSettings({ notifications: false });
    if (typeof Notification === "undefined") {
      toast("Notifications aren't available here. On iPhone, install to the Home Screen first (iOS 16.4+).");
      return;
    }
    const p = await Notification.requestPermission();
    setPerm(p);
    updateSettings({ notifications: p === "granted" });
    if (p !== "granted") toast("Notification permission was not granted.");
  };

  return (
    <div>
      <ScreenHeader title="Settings" />
      <div className="px-4">
        <SectionTitle>Goals &amp; profile</SectionTitle>
        <a
          href="#setup"
          onClick={(e) => {
            e.preventDefault();
            openSetup("settings");
          }}
          className="flex min-h-14 items-center gap-3 rounded-3xl border border-line/60 bg-card px-4 py-3 text-[16px] font-semibold active:scale-[0.99]"
          data-testid="open-setup"
        >
          <Target size={20} className="text-ink-2" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {data.profile.completedAt ? "Goals, health info & schedule" : "Set up your goals & plan"}
            <span className="block text-[13px] font-normal text-muted">{profileSummary(data)}</span>
          </span>
          <ChevronRight size={18} className="text-muted" aria-hidden="true" />
        </a>
        {syncConfigured && (
          <>
            <SectionTitle>Account</SectionTitle>
            <AccountCard />
            <a
              href="#health"
              onClick={(e) => {
                e.preventDefault();
                navigate("health");
              }}
              className="mt-2 flex min-h-14 items-center gap-3 rounded-3xl border border-line/60 bg-card px-4 text-[16px] font-semibold active:scale-[0.99]"
              data-testid="open-connections"
            >
              <Link2 size={20} className="text-ink-2" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                Connections &amp; imports
                <span className="block text-[13px] font-normal text-muted">Apple Health, Strava, ChatGPT and Claude</span>
              </span>
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            </a>
          </>
        )}
        <SectionTitle>Appearance</SectionTitle>
        <Card className="p-4">
          <Segmented
            label="Theme"
            value={s.theme}
            onChange={(theme) => updateSettings({ theme })}
            options={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "system", label: "System" },
            ]}
          />
        </Card>

        <SectionTitle>Units &amp; progression</SectionTitle>
        <Card className="space-y-1 px-4 py-3">
          <div className="flex items-center justify-between gap-3 py-1">
            <span className="text-[16px]">Weight unit</span>
            <Segmented
              className="w-36"
              label="Weight unit"
              value={s.unit}
              onChange={(u) => u !== s.unit && setUnitChange(u)}
              options={[
                { value: "lb", label: "lb" },
                { value: "kg", label: "kg" },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-3 py-1">
            <span className="text-[16px]">Distance unit</span>
            <Segmented
              className="w-36"
              label="Distance unit"
              value={s.distanceUnit}
              onChange={(u) => updateSettings({ distanceUnit: u })}
              options={[
                { value: "mi", label: "mi" },
                { value: "km", label: "km" },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-3 py-1">
            <span className="text-[16px]">Effort scale</span>
            <Segmented
              className="w-36"
              label="Effort scale"
              value={s.effort}
              onChange={(v) => updateSettings({ effort: v })}
              options={[
                { value: "rir", label: "RIR" },
                { value: "rpe", label: "RPE" },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-2 py-1">
            <span className="text-[16px]">Upper-body increment</span>
            <Stepper label="upper-body increment" value={s.incUpper} min={0.5} max={20} step={s.unit === "kg" ? 0.5 : 2.5} onChange={(v) => updateSettings({ incUpper: v })} format={(v) => `${v} ${s.unit}`} />
          </div>
          <div className="flex items-center justify-between gap-2 py-1">
            <span className="text-[16px]">Lower-body increment</span>
            <Stepper label="lower-body increment" value={s.incLower} min={0.5} max={40} step={s.unit === "kg" ? 0.5 : 2.5} onChange={(v) => updateSettings({ incLower: v })} format={(v) => `${v} ${s.unit}`} />
          </div>
          <Field label={`Body weight (${s.unit}) — optional, for calorie estimates`}>
            <input
              className={inputCls}
              inputMode="decimal"
              defaultValue={s.bodyweight ?? ""}
              placeholder="Not set"
              onBlur={(e) => {
                const n = Number(e.target.value.replace(",", "."));
                updateSettings({ bodyweight: e.target.value.trim() && Number.isFinite(n) && n > 0 ? n : null });
              }}
            />
          </Field>
          <Field label="Daily calorie goal (kcal eaten) — optional">
            <input
              className={inputCls}
              inputMode="numeric"
              defaultValue={s.calorieGoal ?? ""}
              placeholder="Not set"
              aria-label="Daily calorie goal"
              onBlur={(e) => {
                const n = Number(e.target.value);
                updateSettings({ calorieGoal: e.target.value.trim() && Number.isFinite(n) && n > 0 ? Math.round(n) : null });
              }}
            />
          </Field>
          <Toggle checked={s.reducedVolume} onChange={(v) => updateSettings({ reducedVolume: v })} label="Reduced volume by default" description="About one-third fewer working sets per exercise." />
        </Card>

        <SectionTitle>Rest timer</SectionTitle>
        <Card className="px-4 py-3">
          {(
            [
              ["Heavy compound", "restHeavy", "120–180 s recommended"],
              ["Moderate compound", "restModerate", "90–120 s recommended"],
              ["Isolation", "restIsolation", "60–90 s recommended"],
            ] as const
          ).map(([label, key, hint]) => (
            <div key={key} className="flex items-center justify-between gap-2 py-1.5">
              <span className="min-w-0">
                <span className="block text-[16px]">{label}</span>
                <span className="block text-[12px] text-muted">{hint}</span>
              </span>
              <Stepper label={`${label} rest`} value={s[key]} min={15} max={600} step={15} onChange={(v) => updateSettings({ [key]: v })} format={fmtRest} />
            </div>
          ))}
          <Button size="sm" variant="secondary" className="my-2 w-full" onClick={applyRestToProgram}>
            Apply these rest times to my program
          </Button>
          <Toggle checked={s.autoRest} onChange={(v) => updateSettings({ autoRest: v })} label="Auto-start after working sets" />
          <Toggle checked={s.sound} onChange={(v) => updateSettings({ sound: v })} label="Sound when rest ends" />
          <Toggle
            checked={s.keepAwake}
            onChange={(v) => updateSettings({ keepAwake: v })}
            label="Keep screen on during workouts"
            description="Stops the phone from dimming between sets. Uses a little more battery."
          />
          <Toggle
            checked={s.vibration}
            onChange={(v) => updateSettings({ vibration: v })}
            label="Vibration & haptics"
            description={canVibrate() ? "Supported on this device." : "This browser has no vibration API. iPhone gets light taps on iOS 18+ only; rest-end vibration isn't possible on iOS."}
          />
          <Toggle
            checked={s.notifications && perm === "granted"}
            onChange={(v) => void enableNotifications(v)}
            label="Notification when rest ends"
            description="Best effort only — see limitations below."
          />
          <Button
            size="sm"
            variant="ghost"
            className="w-full"
            onClick={() => {
              unlockAudio();
              setTimeout(() => beep(), 50);
              vibratePattern(s.vibration, [200, 100, 200]);
            }}
          >
            <Volume2 size={18} /> Test alert
          </Button>
          <p className="mt-2 flex gap-2 rounded-2xl bg-field p-3 text-[13px] leading-relaxed text-ink-2">
            <Bell size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              The timer counts from timestamps, so it&apos;s always correct when you return to the app — even after locking the phone. But browsers pause web apps in the
              background: iPhone can&apos;t play the sound or vibrate while the app is closed or the screen is locked, and background notifications from an offline
              timer aren&apos;t guaranteed on any platform. Keep the app open on screen during rest for an audible alert.
            </span>
          </p>
        </Card>

        <SectionTitle>Gym equipment</SectionTitle>
        <Card className="p-4">
          <Segmented
            label="Gym profile"
            value={s.gymProfile}
            onChange={setProfile}
            options={[
              { value: "commercial", label: "Commercial" },
              { value: "home", label: "Home" },
              { value: "custom", label: "Custom" },
            ]}
          />
          <p className="mt-2 text-[13px] text-muted">
            Commercial assumes a full big-box gym (e.g. Crunch Fitness): racks, barbells, dumbbells, cables, plate-loaded and selectorized machines. Used to filter
            the library and substitutions.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {ALL_EQUIPMENT.map((e) => (
              <Chip key={e} active={s.equipment.includes(e)} onClick={() => toggleEq(e)}>
                {EQUIPMENT_LABEL[e]}
              </Chip>
            ))}
          </div>
        </Card>

        <SectionTitle>Your data</SectionTitle>
        <Card className="space-y-2 p-4">
          <p className="text-[13px] leading-relaxed text-muted">
            Everything is stored only on this device ({fmtNum(bytes / 1024, 0)} KB used) and saved automatically. There is no account and no cloud sync — export a
            backup regularly, and use it to move to a new phone.
          </p>
          <Button className="w-full" onClick={() => download(`onyx-backup-${dateKey()}.json`, JSON.stringify(store.get(), null, 1), "application/json")}>
            <FileJson size={18} /> Export backup (JSON)
          </Button>
          <Button className="w-full" onClick={() => fileRef.current?.click()}>
            <Upload size={18} /> Restore from backup
          </Button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} data-testid="import-file" />
          <Button className="w-full" onClick={() => download(`onyx-workouts-${dateKey()}.csv`, workoutsCsv(data), "text/csv")}>
            <Download size={18} /> Export workout history (CSV)
          </Button>
          <Button className="w-full" onClick={() => download(`onyx-activity-${dateKey()}.csv`, activitiesCsv(data), "text/csv")}>
            <Download size={18} /> Export cardio, recovery &amp; calories (CSV)
          </Button>
          <Button variant="danger" className="w-full" onClick={() => setClearHistory(true)}>
            Delete workout history
          </Button>
          <Button variant="ghost" className="w-full text-danger" onClick={() => setResetAll(true)}>
            Reset app to defaults
          </Button>
        </Card>

        <SectionTitle>Install on iPhone</SectionTitle>
        <Card className="p-4 text-[15px] leading-relaxed text-ink-2">
          {standalone ? (
            <p>Installed — running as a Home Screen app. It works fully offline.</p>
          ) : (
            <ol className="list-decimal space-y-1 pl-5">
              <li>Open this page in Safari.</li>
              <li>
                Tap the Share button <Share size={14} className="inline align-[-2px]" aria-label="Share icon" />.
              </li>
              <li>Choose “Add to Home Screen”, then “Add”.</li>
              <li>Launch Onyx from the Home Screen. It opens full-screen and works offline.</li>
            </ol>
          )}
          <p className="mt-2 text-[13px] text-muted">On Android Chrome: menu ⋮ → “Install app”.</p>
        </Card>

        <SectionTitle>About</SectionTitle>
        <Button className="mb-3 w-full justify-between" onClick={() => setChangelog(true)}>
          <span>What&apos;s new</span>
          <span className="text-[14px] font-normal text-muted">Version {APP_VERSION}</span>
        </Button>
        <ChangelogSheet open={changelog} onClose={() => setChangelog(false)} />
        <Card className="mb-4 p-4 text-[13px] leading-relaxed text-muted">
          <p className="flex gap-2">
            <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Onyx stores data in this browser only. Clearing Safari website data or uninstalling the Home Screen app deletes it. It doesn&apos;t read Apple Health — no
              ordinary web app can. Estimated 1RM uses the Epley formula; calorie estimates use published MET values. Neither is a measurement. Not medical advice.
            </span>
          </p>
          <p className="mt-2">Data format version {data.schemaVersion}.</p>
          <p className="mt-2" data-testid="copyright">
            © 2026 uyhlop. All rights reserved. Onyx, its code and its design may not be copied or reused without permission.
          </p>
        </Card>
      </div>

      <Confirm
        open={!!unitChange}
        title={`Switch to ${unitChange}?`}
        message={`All recorded weights will be converted to ${unitChange} and rounded (${unitChange === "kg" ? "0.5 kg" : "1 lb"}). Increments reset to ${unitChange === "kg" ? "2.5 / 5 kg" : "5 / 10 lb"}.`}
        confirmLabel="Convert"
        onCancel={() => setUnitChange(null)}
        onConfirm={() => {
          const u = unitChange!;
          store.update((d) => convertUnits(d, u === "kg" ? 0.45359237 : 1 / 0.45359237, u), true);
          setUnitChange(null);
          toast(`Weights converted to ${u}`);
        }}
      />
      <Confirm
        open={!!pendingImport}
        title="Restore this backup?"
        message={
          pendingImport
            ? `It contains ${pendingImport.sessions.length} workouts and ${pendingImport.activities.length} activity entries. Everything currently on this device will be replaced.`
            : ""
        }
        confirmLabel="Replace data"
        danger
        onCancel={() => setPendingImport(null)}
        onConfirm={() => {
          store.set(pendingImport!, true);
          setPendingImport(null);
          toast("Backup restored");
        }}
      />
      <Confirm
        open={clearHistory}
        title="Delete all workout history?"
        message={`This permanently deletes ${data.sessions.length} workouts and ${data.activities.length} activity entries, plus all records and charts. Your program and settings are kept. Export a backup first if you might want it back.`}
        confirmLabel="Delete history"
        danger
        onCancel={() => setClearHistory(false)}
        onConfirm={() => {
          store.update((d) => ({ ...d, sessions: [], activities: [], active: null, timer: null, recoveryChecks: {} }), true);
          setClearHistory(false);
          toast("Workout history deleted");
        }}
      />
      <Confirm
        open={resetAll}
        title="Reset everything?"
        message="Deletes all history, your customized program, custom exercises, notes and settings. This cannot be undone."
        confirmLabel="Reset"
        danger
        onCancel={() => setResetAll(false)}
        onConfirm={() => {
          store.set(defaultData(), true);
          setResetAll(false);
          toast("App reset");
        }}
      />
    </div>
  );
}
