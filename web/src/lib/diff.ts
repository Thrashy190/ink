// Line-by-line differences between two texts, for comparing a note with an earlier version of it.

export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/** The lines of b compared with a: kept, added (only in b) or removed (only in a), in order. Texts too long to compare
 * line by line (over four million line pairs) come back as all of a removed and all of b added. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split("\n");
  const y = b.split("\n");
  // What the two share at the start and the end needs no table
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let endX = x.length;
  let endY = y.length;
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
    endX--;
    endY--;
  }
  const head = x.slice(0, start).map((text): DiffLine => ({ kind: "same", text }));
  const tail = x.slice(endX).map((text): DiffLine => ({ kind: "same", text }));
  const mx = x.slice(start, endX);
  const my = y.slice(start, endY);
  const n = mx.length;
  const m = my.length;
  if (n * m > 4_000_000) {
    return [...head, ...mx.map((text): DiffLine => ({ kind: "removed", text })), ...my.map((text): DiffLine => ({ kind: "added", text })), ...tail];
  }
  // Longest common subsequence, from the end, so the walk below goes forwards
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = mx[i] === my[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const middle: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && mx[i] === my[j]) {
      middle.push({ kind: "same", text: mx[i] });
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      middle.push({ kind: "added", text: my[j++] });
    } else {
      middle.push({ kind: "removed", text: mx[i++] });
    }
  }
  return [...head, ...middle, ...tail];
}
