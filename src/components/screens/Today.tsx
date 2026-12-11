"use client";

import { Bike, Check, ChevronRight, Clock, Flame, Footprints, HeartPulse, MessageSquareText, Play, Plus, Repeat, Thermometer } from "lucide-react";
import { useMemo, useState } from "react";
import { startEmptyWorkout, startWorkout } from "@/lib/actions";
import { MuscleMap } from "../MuscleMap";
import { getExercise, MUSCLE_LABEL } from "@/lib/exercises";
import { RECOVERY_ITEMS } from "@/lib/program";
import { recoveryAdvice } from "@/lib/recovery";
import { store } from "@/lib/store";
import { useNow } from "@/lib/useNow";
import { currentStreak, dayMuscles, estimateMinutes, weekSummary, type PRHit } from "@/lib/training";
import type { AppData, CardioEntry, Muscle, ProgramDay, Session } from "@/lib/types";
import { fromLocal, isRun, mergeCardio, weeklyTotals } from "@/lib/cardio";
import { cachedImportedCardio } from "@/lib/cardioRemote";
import { useSync } from "@/lib/sync";
import { fmtDistance } from "@/lib/units";
import { navigate, openSetup } from "../App";
import { addDays, cx, dateKey, DAY_NAMES, DAY_SHORT, fmtDate, sameDay, weekdayIndex } from "@/lib/utils";
import { ActivitySheet, type ActivityKind } from "../ActivityLog";
import { CaloriesCard } from "../Calories";
import { TextLogSheet } from "../TextLog";
import { Button, Card, Chip, ProgressRing, ScreenHeader, SectionTitle, Sheet, Toggle } from "../ui";
import { SummarySheet, WorkoutView } from "../Workout";

export function TodayScreen({ data }: { data: AppData }) {
  const [summary, setSummary] = useState<{ s: Session; prs: PRHit[] } | null>(null);
  return (
    <>
      {data.active ? <WorkoutView data={data} session={data.active} onFinished={setSummary} /> : <Dashboard data={data} />}
      <SummarySheet data={data} summary={summary} onClose={() => setSummary(null)} />
    </>
  );
}

function Dashboard({ data }: { data: AppData }) {
  const now = useNow();
  const todayIdx = weekdayIndex(new Date(now));
  const [chosen, setChosen] = useState<number | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [reduced, setReduced] = useState<boolean | null>(null);
  const [log, setLog] = useState<ActivityKind | null>(null);
  const day = data.program.days[chosen ?? todayIdx];
  const isWorkout = day.kind === "workout" && day.exercises.length > 0;
  const week = useMemo(() => weekSummary(data), [data]);
  const streak = useMemo(() => currentStreak(data), [data]);
  const advice = useMemo(() => recoveryAdvice(data), [data]);
  const reducedOn = reduced ?? (data.settings.reducedVolume || !!advice?.suggestReduced);
  const doneToday = data.sessions.filter((s) => sameDay(s.startedAt, now));
  const muscles = dayMuscles(day, data.customExercises) as Muscle[];
  const mins = estimateMinutes(day, reducedOn);

  return (
    <div>
      <ScreenHeader
        title={chosen === null ? "Today" : day.name}
        subtitle={fmtDate(now, { weekday: "long", month: "long", day: "numeric" })}
        right={
          streak > 0 ? (
            <span className="tnum inline-flex min-h-9 items-center gap-1 rounded-full bg-card px-3 text-[14px] font-semibold" aria-label={`${streak} day streak`}>
              <Flame size={16} aria-hidden="true" /> {streak}
            </span>
          ) : undefined
        }
      />
      <div className="px-4">
        {!data.profile.completedAt && !data.profile.skippedAt && (
          <Card className="mb-3 p-4" data-testid="setup-card">
            <p className="text-[16px] font-semibold">Set your goals</p>
            <p className="mt-0.5 text-[14px] leading-snug text-muted">Tell Onyx your goals, health info and schedule. It can build a plan around them; your current program stays unless you choose to replace it.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button size="sm" variant="primary" onClick={() => openSetup("today")}>
                Set up
              </Button>
              <Button size="sm" onClick={() => store.update((d) => ({ ...d, profile: { ...d.profile, skippedAt: Date.now() } }), true)}>
                Not now
              </Button>
            </div>
          </Card>
        )}
        <Card className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">{DAY_NAMES[day.weekday]}</p>
              <h2 className="mt-1 text-[28px] font-bold leading-tight tracking-tight" data-testid="today-workout-name">
                {day.name}
              </h2>
              <p className="mt-0.5 text-[16px] text-ink-2">{day.focus}</p>
            </div>
            {chosen !== null && (
              <Button size="sm" variant="ghost" onClick={() => setChosen(null)}>
                Reset
              </Button>
            )}
          </div>

          {isWorkout ? (
            <>
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-ink-2">
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={15} aria-hidden="true" /> ~{mins} min
                </span>
                <span>{day.exercises.length} exercises</span>
              </div>
              <MuscleMap primary={muscles} size="md" className="mt-4" />
              <div className="mt-3 flex flex-wrap gap-1.5">
                {muscles.map((m) => (
                  <Chip key={m}>{MUSCLE_LABEL[m]}</Chip>
                ))}
              </div>
              <ol className="mt-4 space-y-1.5 text-[15px] text-ink-2">
                {day.exercises.map((pe, i) => (
                  <li key={pe.uid} className="flex gap-3">
                    <span className="tnum w-4 shrink-0 text-muted">{i + 1}</span>
                    <span className="min-w-0 flex-1">{nameOf(data, pe.exerciseId)}</span>
                    <span className="tnum shrink-0 text-muted">
                      {pe.sets}×{pe.repNote ?? (pe.repMin === pe.repMax ? pe.repMin : `${pe.repMin}–${pe.repMax}`)}
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-3 border-t border-line/60">
                <Toggle checked={reducedOn} onChange={setReduced} label="Reduced volume" description="About one-third fewer working sets. For beginners or when fatigued." />
              </div>
              {doneToday.length > 0 && (
                <p className="mb-2 flex items-center gap-2 text-[14px] text-ok">
                  <Check size={16} /> Completed {doneToday.map((s) => s.dayName).join(", ")} today
                </p>
              )}
              <Button variant="primary" size="lg" className="mt-2 w-full" onClick={() => {
                  startWorkout(day, reducedOn);
                  window.scrollTo({ top: 0 });
                }} data-testid="start-workout">
                <Play size={20} fill="currentColor" /> {doneToday.length ? "Start another workout" : "Start workout"}
              </Button>
            </>
          ) : (
            <RecoveryDay data={data} />
          )}
          <div className="mt-2 grid grid-cols-2 gap-1">
            <Button variant="ghost" className="px-1" onClick={() => setPickOpen(true)}>
              <Repeat size={18} /> Other day
            </Button>
            <Button
              variant="ghost"
              className="px-1"
              data-testid="start-empty"
              onClick={() => {
                startEmptyWorkout();
                window.scrollTo({ top: 0 });
              }}
            >
              <Plus size={18} /> Empty workout
            </Button>
          </div>
          <Button variant="ghost" className="w-full" onClick={() => setTextOpen(true)} data-testid="text-log">
            <MessageSquareText size={18} /> Already trained? Tell it what you did
          </Button>
        </Card>
        <TextLogSheet data={data} open={textOpen} onClose={() => setTextOpen(false)} />

        <SectionTitle>This week</SectionTitle>
        <Card className="p-4">
          <div className="flex items-center gap-4">
            <ProgressRing value={week.pct / 100} size={64} stroke={6}>
              <span className="tnum text-[15px] font-bold">{week.pct}%</span>
            </ProgressRing>
            <div className="min-w-0 flex-1">
              <p className="tnum text-[17px] font-semibold">
                {week.completed} of {week.planned} training days
              </p>
              <p className="text-[14px] text-muted">
                {streak > 0 ? `${streak}-day training streak` : "Log a workout to start a streak"}
              </p>
            </div>
          </div>
          <WeekStrip data={data} weekStart={week.weekStart} todayIdx={todayIdx} />
          <CardioWeek data={data} now={now} />
        </Card>

        <SectionTitle>Calories</SectionTitle>
        <CaloriesCard data={data} now={now} />

        <SectionTitle>Recovery &amp; cardio</SectionTitle>
        {advice && (
          <Card className="mb-3 p-4" data-testid="recovery-advice">
            <p className="flex items-center gap-2 text-[16px] font-semibold">
              <span className={cx("size-2.5 rounded-full", advice.level === "good" ? "bg-ok" : advice.level === "moderate" ? "bg-ink-2" : "bg-danger")} aria-hidden="true" />
              {advice.title}
            </p>
            <ul className="mt-2 space-y-1 text-[14px] leading-relaxed text-ink-2">
              {advice.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-muted">Based on your check-in and recent training volume. General guidance, not medical advice.</p>
          </Card>
        )}
        <div className="grid grid-cols-3 gap-2">
          {[
            { k: "cardio" as const, label: "Cardio", Icon: Bike },
            { k: "sauna" as const, label: "Sauna", Icon: Thermometer },
            { k: "checkin" as const, label: "Check-in", Icon: HeartPulse },
          ].map(({ k, label, Icon }) => (
            <button
              key={k}
              type="button"
              onClick={() => setLog(k)}
              className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-3xl border border-line/60 bg-card text-[14px] font-semibold active:scale-[0.98]"
            >
              <Icon size={22} className="text-ink-2" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <Sheet open={pickOpen} onClose={() => setPickOpen(false)} title="Choose a workout">
        <ul className="space-y-2 pb-2">
          {data.program.days.map((d) => (
            <li key={d.weekday}>
              <button
                type="button"
                onClick={() => {
                  setChosen(d.weekday === todayIdx ? null : d.weekday);
                  setPickOpen(false);
                }}
                className={cx(
                  "flex min-h-16 w-full items-center gap-3 rounded-2xl border px-4 text-left",
                  d.weekday === (chosen ?? todayIdx) ? "border-ink" : "border-line",
                )}
              >
                <span className="w-10 text-[13px] font-semibold text-muted">{DAY_SHORT[d.weekday]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold">{d.name}</span>
                  <span className="block truncate text-[13px] text-muted">{d.focus}</span>
                </span>
                <ChevronRight size={18} className="text-muted" />
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
      <ActivitySheet data={data} kind={log} onClose={() => setLog(null)} />
    </div>
  );
}

/** One line answering "did I do cardio this week?" from logged and (cached) imported sessions. */
function CardioWeek({ data, now }: { data: AppData; now: number }) {
  const email = useSync().email;
  const unit = data.settings.distanceUnit ?? (data.settings.unit === "kg" ? "km" : "mi");
  const w = useMemo(() => {
    const local = data.activities.filter((a): a is CardioEntry => a.kind === "cardio").map(fromLocal);
    const all = mergeCardio(local, cachedImportedCardio(email));
    return { all: weeklyTotals(all, 1, now)[0], runs: weeklyTotals(all, 1, now, isRun)[0] };
  }, [data.activities, email, now]);
  return (
    <button
      type="button"
      onClick={() => {
        try {
          sessionStorage.setItem("onyx:progress-view", "cardio");
        } catch {}
        navigate("progress");
      }}
      className="mt-3 flex min-h-11 w-full items-center gap-2 border-t border-line/60 pt-3 text-left text-[14px] text-ink-2"
      data-testid="cardio-week"
    >
      <Footprints size={16} className="shrink-0 text-muted" aria-hidden="true" />
      <span className="tnum min-w-0 flex-1">
        {w.all.sessions === 0
          ? "No cardio logged this week"
          : `Cardio: ${w.all.sessions} session${w.all.sessions === 1 ? "" : "s"} · ${Math.round(w.all.durationSec / 60)} min${w.runs.distanceM > 0 ? ` · ${fmtDistance(w.runs.distanceM, unit, 1)} run` : ""}`}
      </span>
      <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden="true" />
    </button>
  );
}

function nameOf(data: AppData, id: string) {
  return getExercise(id, data.customExercises).name;
}

function WeekStrip({ data, weekStart, todayIdx }: { data: AppData; weekStart: number; todayIdx: number }) {
  return (
    <ol className="mt-4 grid grid-cols-7 gap-1" aria-label="Weekly training calendar">
      {data.program.days.map((d: ProgramDay, i) => {
        const dayStart = addDays(weekStart, i);
        const done = data.sessions.some((s) => sameDay(s.startedAt, dayStart));
        const rest = d.kind !== "workout" || d.exercises.length === 0;
        const isToday = i === todayIdx;
        return (
          <li
            key={i}
            className={cx("flex flex-col items-center gap-1 rounded-2xl py-2", isToday && "bg-field")}
            aria-label={`${DAY_NAMES[i]}: ${rest ? "rest" : d.name}${done ? ", completed" : ""}${isToday ? ", today" : ""}`}
          >
            <span className={cx("text-[11px] font-semibold", isToday ? "text-ink" : "text-muted")}>{DAY_SHORT[i].slice(0, 1)}</span>
            <span
              className={cx(
                "flex size-8 items-center justify-center rounded-full text-[10px] font-bold",
                done ? "bg-ink text-on-ink" : rest ? "text-muted" : "border border-line text-ink-2",
              )}
            >
              {done ? <Check size={15} strokeWidth={3} /> : rest ? "–" : abbreviate(d.name)}
            </span>
            <span className="tnum text-[10px] text-muted">{new Date(dayStart).getDate()}</span>
          </li>
        );
      })}
    </ol>
  );
}

function abbreviate(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function RecoveryDay({ data }: { data: AppData }) {
  const key = dateKey();
  const checked = data.recoveryChecks[key] ?? [];
  const toggle = (id: string) => {
    const next = checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id];
    store.update((d) => ({ ...d, recoveryChecks: { ...d.recoveryChecks, [key]: next } }), true);
  };
  return (
    <div className="mt-4">
      <p className="text-[15px] leading-relaxed text-ink-2">Recovery day. Keep it easy: everything below is optional.</p>
      <ul className="mt-3 space-y-2">
        {RECOVERY_ITEMS.map((it) => {
          const on = checked.includes(it.id);
          return (
            <li key={it.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(it.id)}
                className="flex min-h-14 w-full items-start gap-3 rounded-2xl bg-field px-3 py-3 text-left"
              >
                <span className={cx("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border", on ? "border-ink bg-ink text-on-ink" : "border-line")}>
                  {on && <Check size={14} strokeWidth={3} />}
                </span>
                <span className="min-w-0">
                  <span className={cx("block text-[16px] font-semibold", on && "text-ink-2 line-through")}>{it.title}</span>
                  <span className="block text-[13px] leading-snug text-muted">{it.detail}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
