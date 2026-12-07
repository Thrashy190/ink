// Lining a shape up as it is dragged: its left edge, middle or right edge with those of another shape (and the same
// down the page), when they come within a few pixels.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How far to nudge the shape to line it up (dx, dy), and where the lines it is on are (x, y; none when it is not). */
export function guideFor(at: Box, others: Box[], within: number): { dx: number; dy: number; x?: number; y?: number } {
  const xs = (b: Box) => [b.x, b.x + b.w / 2, b.x + b.w];
  const ys = (b: Box) => [b.y, b.y + b.h / 2, b.y + b.h];
  const best = (mine: number[], theirs: number[]) => {
    let out: { by: number; at: number } | null = null;
    for (const m of mine)
      for (const t of theirs) {
        const by = t - m;
        if (Math.abs(by) <= within && (!out || Math.abs(by) < Math.abs(out.by))) out = { by, at: t };
      }
    return out;
  };
  const gx = best(xs(at), others.flatMap(xs));
  const gy = best(ys(at), others.flatMap(ys));
  return { dx: gx?.by ?? 0, dy: gy?.by ?? 0, x: gx?.at, y: gy?.at };
}
