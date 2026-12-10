import { MUSCLE_LABEL } from "@/lib/exercises";
import type { Muscle } from "@/lib/types";
import { cx } from "@/lib/utils";

/**
 * Simplified front/back body figures drawn as muscle segments.
 * Primary muscles are filled solid, secondary muscles at half strength.
 * Shapes are drawn for the figure's right half (viewer's left) and mirrored.
 */

type Shape = { d: string; m?: Muscle; mirror?: boolean };

const ell = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`;

const COMMON: Shape[] = [
  { d: ell(60, 19, 11, 13) }, // head
  { d: "M55 31h10v8H55Z" }, // neck
  { d: ell(31, 99, 4.8, 13), m: "forearms", mirror: true },
  { d: ell(29.5, 117, 4, 4.5), mirror: true }, // hand
  { d: ell(46, 174, 5, 4.5), mirror: true }, // knee
  { d: ell(45, 224, 6.5, 4), mirror: true }, // foot
];

const FRONT: Shape[] = [
  ...COMMON,
  { d: "M55 38L45 44H55Z", m: "traps", mirror: true },
  { d: ell(33.5, 51, 4.5, 8.5), m: "side-delts", mirror: true },
  { d: ell(40.5, 50.5, 5.5, 8), m: "front-delts", mirror: true },
  { d: "M59 45C50 44 45 48 44 56C45 64 50 67 59 66Z", m: "chest", mirror: true },
  { d: ell(34, 73, 5.5, 11), m: "biceps", mirror: true },
  { d: "M53 69h14a2 2 0 0 1 2 2v36a3 3 0 0 1-3 3H54a3 3 0 0 1-3-3V71a2 2 0 0 1 2-2Z", m: "abs" },
  { d: "M50 70L45 72L45 100L50 108Z", m: "obliques", mirror: true },
  { d: "M46 112H59V124H52Z", m: "hip-flexors", mirror: true },
  { d: "M74 112H61V124H68Z", m: "hip-flexors" },
  { d: ell(47, 147, 8.5, 22.5), m: "quads", mirror: true },
  { d: "M58.5 127L55.5 129L56 158L58.5 154Z", m: "adductors", mirror: true },
  { d: ell(45, 198, 5, 18), m: "calves", mirror: true },
];

const BACK: Shape[] = [
  ...COMMON,
  { d: "M60 33L45 45L60 66L75 45Z", m: "traps" },
  { d: ell(33.5, 51, 4.5, 8.5), m: "side-delts", mirror: true },
  { d: ell(40.5, 50.5, 5.5, 8), m: "rear-delts", mirror: true },
  { d: "M58.5 66L47 56L46 60L49 74L58.5 80Z", m: "upper-back", mirror: true },
  { d: "M45.5 62L44 68L48 92L58.5 96V83L48 76Z", m: "lats", mirror: true },
  { d: ell(34, 73, 5.5, 11), m: "triceps", mirror: true },
  { d: "M51 98H69V110H51Z", m: "lower-back" },
  { d: ell(51.5, 122, 8.5, 9.5), m: "glutes", mirror: true },
  { d: ell(47, 153, 8.5, 19.5), m: "hamstrings", mirror: true },
  { d: ell(46, 196, 6.5, 15), m: "calves", mirror: true },
];

function Figure({ shapes, level, className, label }: { shapes: Shape[]; level: (m?: Muscle) => 0 | 1 | 2; className?: string; label?: string }) {
  const fill = (m?: Muscle) => {
    const l = level(m);
    return l === 2 ? "var(--ink)" : l === 1 ? "color-mix(in srgb, var(--ink) 45%, var(--line))" : "var(--line)";
  };
  const one = (s: Shape, key: string, mirrored: boolean) => (
    <path
      key={key}
      d={s.d}
      fill={fill(s.m)}
      stroke="var(--card)"
      strokeWidth={1.2}
      strokeLinejoin="round"
      transform={mirrored ? "translate(120 0) scale(-1 1)" : undefined}
      data-muscle={s.m}
      data-level={s.m ? level(s.m) : undefined}
    />
  );
  return (
    <svg viewBox="20 0 80 232" className={className} aria-hidden="true" data-view={label}>
      {shapes.flatMap((s, i) => [one(s, `${i}`, false), ...(s.mirror ? [one(s, `${i}m`, true)] : [])])}
    </svg>
  );
}

export function MuscleMap({
  primary,
  secondary = [],
  size = "lg",
  className,
}: {
  primary: Muscle[];
  secondary?: Muscle[];
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const p = new Set(primary);
  const s = new Set(secondary.filter((m) => !p.has(m)));
  const level = (m?: Muscle): 0 | 1 | 2 => (!m ? 0 : p.has(m) ? 2 : s.has(m) ? 1 : 0);
  const label =
    `Muscles worked: ${primary.map((m) => MUSCLE_LABEL[m]).join(", ") || "none listed"}` +
    (s.size ? `. Also works: ${[...s].map((m) => MUSCLE_LABEL[m]).join(", ")}` : "");
  const h = size === "sm" ? "h-14" : size === "md" ? "h-28" : "h-56";

  if (size === "sm") {
    // One figure: the side that shows more of the primary muscles.
    const score = (shapes: Shape[]) => new Set(shapes.filter((x) => x.m && p.has(x.m)).map((x) => x.m)).size;
    const back = score(BACK) > score(FRONT);
    return (
      <span role="img" aria-label={label} className={cx("flex shrink-0 items-center", className)} data-testid="muscle-map">
        <Figure shapes={back ? BACK : FRONT} level={level} className={h} label={back ? "back" : "front"} />
      </span>
    );
  }
  return (
    <figure role="img" aria-label={label} className={cx("flex flex-col items-center", className)} data-testid="muscle-map">
      <div className="flex items-end justify-center gap-6">
        <div className="flex flex-col items-center gap-1">
          <Figure shapes={FRONT} level={level} className={h} label="front" />
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Front</span>
        </div>
        <div className="flex flex-col items-center gap-1">
          <Figure shapes={BACK} level={level} className={h} label="back" />
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Back</span>
        </div>
      </div>
      {size === "lg" && (
        <figcaption className="mt-3 flex items-center gap-4 text-[12px] text-muted" aria-hidden="true">
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-full bg-ink" /> Primary
          </span>
          {s.size > 0 && (
            <span className="flex items-center gap-1.5">
              <span className="size-3 rounded-full" style={{ background: "color-mix(in srgb, var(--ink) 45%, var(--line))" }} /> Secondary
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}
