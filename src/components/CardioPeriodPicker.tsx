"use client";

import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { periodStart, shiftPeriod, type CardioRange } from "@/lib/cardio";
import { addDays, fmtDate } from "@/lib/utils";
import { Button, IconButton, Segmented } from "./ui";

interface Props {
  range: CardioRange;
  start: number;
  today: number;
  oldest: number;
  onRange: (range: CardioRange) => void;
  onDate: (date: number | null) => void;
}

export function CardioPeriodPicker({ range, start, today, oldest, onRange, onDate }: Props) {
  const dates = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

  function navigation() {
    if (range === "all" || range === "recent") {
      return <p className="py-3 text-center text-sm text-ink-2">{dates.formatRange(start, today)}</p>;
    }
    const first = periodStart(oldest, range);
    const latest = periodStart(today, range);
    const select = (t: number) => onDate(t === latest ? null : t);
    const periods = [];
    for (let t = latest; t >= first; t = shiftPeriod(t, range, -1)) {
      const label = range === "week" ? dates.formatRange(t, addDays(t, 6))
        : fmtDate(t, { year: "numeric", month: range === "month" ? "long" : undefined });
      periods.push({ t, label });
    }
    return (
      <div className="my-1 flex items-center">
        <IconButton label={`Previous ${range}`} disabled={start <= first} onClick={() => select(shiftPeriod(start, range, -1))}>
          <ChevronLeft size={21} />
        </IconButton>
        <label className="relative flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl px-1 text-center text-[15px] font-semibold focus-within:outline-2">
          <span aria-live="polite">{periods.find((p) => p.t === start)?.label}</span>
          <ChevronDown size={15} className="shrink-0" aria-hidden="true" />
          <select
            aria-label={`Choose ${range}`}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            value={start}
            onChange={(e) => select(Number(e.target.value))}
          >
            {periods.map(({ t, label }) => <option key={t} value={t}>{label}</option>)}
          </select>
        </label>
        <IconButton label={`Next ${range}`} disabled={start >= latest} onClick={() => select(shiftPeriod(start, range, 1))}>
          <ChevronRight size={21} />
        </IconButton>
        {start < latest && <Button variant="ghost" size="sm" onClick={() => onDate(null)}>Today</Button>}
      </div>
    );
  }

  return (
    <div className="mt-3">
      <Segmented
        label="Cardio time range"
        className="[&_button]:px-1"
        value={range}
        onChange={onRange}
        options={[
          { value: "recent", label: "Recent" },
          { value: "week", label: "Week" },
          { value: "month", label: "Month" },
          { value: "year", label: "Year" },
          { value: "all", label: "All" },
        ]}
      />
      {navigation()}
    </div>
  );
}
