/**
 * Scores how well `query` matches `text`: higher is better, null means no match.
 * A contiguous match beats a scattered one, and an early match beats a late one.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;

  const at = t.indexOf(q);
  if (at !== -1) {
    const wordStart = at === 0 || /[\s\-_/([]/.test(t[at - 1]);
    return 1000 - at * 4 - (t.length - q.length) + (at === 0 ? 300 : 0) + (wordStart ? 100 : 0);
  }

  let score = 0;
  let from = 0;
  let streak = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const found = t.indexOf(ch, from);
    if (found === -1) return null;
    streak = found === from ? streak + 1 : 0;
    score += 10 + streak * 6 - Math.min(found - from, 10);
    from = found + 1;
  }
  return score;
}

/** Keeps the items that match, best first. */
export function fuzzyFilter<T>(items: T[], query: string, text: (item: T) => string): T[] {
  return items
    .map((item) => ({ item, score: fuzzyScore(query, text(item)) }))
    .filter((x): x is { item: T; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}
