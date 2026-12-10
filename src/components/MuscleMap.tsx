import { MUSCLE_LABEL } from "@/lib/exercises";
import type { Muscle } from "@/lib/types";
import { cx } from "@/lib/utils";

/**
 * Stick-figure front/back views. Each limb or torso stroke is a muscle group:
 * primary muscles are drawn solid, secondary at half strength, the rest faint.
 * Shapes are drawn for the figure's right side (viewer's left) and mirrored.
 */

/** w = stroke width for a line; no w = filled shape. */
type Shape = { d: string; m?: Muscle; mirror?: boolean; w?: number };

const dot = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
const line = (x1: number, y1: number, x2: number, y2: number) => `M${x1} ${y1}L${x2} ${y2}`;

const LIMBS = (arm: Muscle, thigh: Muscle): Shape[] => [
  { d: line(39, 52, 34, 78), m: arm, mirror: true, w: 7 },
  { d: line(33, 85, 30, 110), m: "forearms", mirror: true, w: 6 },
  { d: dot(29.5, 117, 3.5), mirror: true },
  { d: line(53, 122, 48, 164), m: thigh, mirror: true, w: 9 },
  { d: line(47, 173, 45, 210), m: "calves", mirror: true, w: 7 },
  { d: line(44.5, 219, 38, 220), mirror: true, w: 4 },
];

const HEAD: Shape[] = [{ d: dot(60, 18, 11) }];

const FRONT: Shape[] = [
  ...HEAD,
  { d: line(56, 36, 47, 41), m: "traps", mirror: true, w: 4 },
  { d: dot(43, 45, 5), m: "front-delts", mirror: true },
  { d: dot(36.5, 47, 3.2), m: "side-delts", mirror: true },
  { d: line(48, 52, 56.5, 53), m: "chest", mirror: true, w: 8 },
  { d: line(60, 64, 60, 100), m: "abs", w: 8 },
  { d: line(52, 68, 53, 96), m: "obliques", mirror: true, w: 4 },
  { d: line(56, 107, 51, 114), m: "hip-flexors", mirror: true, w: 4 },
  { d: line(58, 125, 55, 150), m: "adductors", mirror: true, w: 3.5 },
  ...LIMBS("biceps", "quads"),
];

const BACK: Shape[] = [
  ...HEAD,
  { d: line(60, 33, 60, 54), m: "traps", w: 5 },
  { d: line(56, 37, 47, 42), m: "traps", mirror: true, w: 4 },
  { d: dot(43, 45, 5), m: "rear-delts", mirror: true },
  { d: dot(36.5, 47, 3.2), m: "side-delts", mirror: true },
  { d: line(48, 58, 56, 60), m: "upper-back", mirror: true, w: 6 },
  { d: line(48, 67, 56, 92), m: "lats", mirror: true, w: 6 },
  { d: line(60, 61, 60, 92), w: 3 },
  { d: line(60, 98, 60, 108), m: "lower-back", w: 8 },
  { d: dot(52.5, 116, 6.5), m: "glutes", mirror: true },
  ...LIMBS("triceps", "hamstrings"),
];

function Figure({ shapes, level, className, label }: { shapes: Shape[]; level: (m?: Muscle) => 0 | 1 | 2; className?: string; label?: string }) {
  const color = (m?: Muscle) => {
    const l = level(m);
    return l === 2 ? "var(--ink)" : l === 1 ? "color-mix(in srgb, var(--ink) 50%, var(--line))" : "color-mix(in srgb, var(--ink) 14%, var(--line))";
  };
  const one = (s: Shape, key: string, mirrored: boolean) => (
    <path
      key={key}
      d={s.d}
      fill={s.w ? "none" : color(s.m)}
      stroke={s.w ? color(s.m) : "none"}
      strokeWidth={s.w}
      strokeLinecap="round"
      transform={mirrored ? "translate(120 0) scale(-1 1)" : undefined}
      data-muscle={s.m}
      data-level={s.m ? level(s.m) : undefined}
    />
  );
  return (
    <svg viewBox="22 2 76 226" className={className} aria-hidden="true" data-view={label}>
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
              <span className="size-3 rounded-full" style={{ background: "color-mix(in srgb, var(--ink) 50%, var(--line))" }} /> Secondary
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}
