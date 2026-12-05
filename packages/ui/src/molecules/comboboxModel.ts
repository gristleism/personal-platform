/** Pure parts of the Combobox: matching and ordering options for a typed query. */

export type ComboboxOption = { value: string; label: string; detail?: string; keywords?: string[] };

/** Lower case without accents, so "Amelie" finds "Amélie" and "max" finds "Max". */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/**
 * Options matching `query`, best first: the label starts with it, then a word of the label (or a keyword)
 * starts with it, then (for two letters or more) it appears anywhere. Each group keeps the given order (the app's own ranking, such as
 * a service's popularity). An empty query matches everything in the given order. Every word of a
 * several-word query must match ("prime vid" finds "Amazon Prime Video").
 */
export function matchOptions<O extends ComboboxOption>(options: readonly O[], query: string): O[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...options];
  const scored: { o: O; score: number; i: number }[] = [];
  options.forEach((o, i) => {
    const label = fold(o.label);
    const hay = [label, ...(o.keywords ?? []).map(fold)];
    const tokens = hay.flatMap((h) => h.split(/[^a-z0-9+]+/).filter(Boolean));
    let worst = 0;
    for (const w of words) {
      const score = label.startsWith(w) ? 0 : tokens.some((t) => t.startsWith(w)) ? 1 : w.length > 1 && hay.some((h) => h.includes(w)) ? 2 : 3;
      worst = Math.max(worst, score);
    }
    if (worst < 3) scored.push({ o, score: worst, i });
  });
  return scored.sort((a, b) => a.score - b.score || a.i - b.i).map((x) => x.o);
}

/**
 * What the list shows: with no query, the chosen options first and then the rest, up to `limit` rows
 * (the rest behind "Show all"); with a query, every match.
 */
export function visibleOptions<O extends ComboboxOption>(options: readonly O[], selected: readonly string[], query: string, limit: number, showAll: boolean) {
  if (fold(query)) {
    const matches = matchOptions(options, query);
    return { rows: matches, hidden: 0 };
  }
  const chosen = new Set(selected);
  const ordered = [...options.filter((o) => chosen.has(o.value)), ...options.filter((o) => !chosen.has(o.value))];
  const cap = showAll ? ordered.length : Math.max(limit, chosen.size);
  return { rows: ordered.slice(0, cap), hidden: ordered.length - Math.min(cap, ordered.length) };
}
