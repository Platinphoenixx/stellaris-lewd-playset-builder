/** Token bags and their similarity – used to tell whether a mod's copy of a game object or file is based on the old or
 * the new game version (curator/mod-impact.ts, curator/merge-patch.ts). */

export function bag(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of s.slice(0, 200000).split(/[\s{}=<>!?"]+/)) if (t) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

/** Dice coefficient of two token bags (0 = nothing shared, 1 = the same tokens). */
export function dice(a: Map<string, number>, b: Map<string, number>): number {
  let inter = 0, total = 0;
  for (const [k, v] of a) { inter += Math.min(v, b.get(k) ?? 0); total += v; }
  for (const v of b.values()) total += v;
  return total ? (2 * inter) / total : 0;
}

export type Basis = "old" | "new" | "own";
/** Which game version a copy (`mine`, canonical or normalised text) is based on: "own" when it is close to neither. */
export function copyBasis(mine: string, before: string | undefined, after: string | undefined): Basis {
  if (after !== undefined && mine === after) return "new";
  if (before !== undefined && mine === before) return "old";
  const m = bag(mine);
  const so = before !== undefined ? dice(m, bag(before)) : 0, sn = after !== undefined ? dice(m, bag(after)) : 0;
  if (Math.max(so, sn) < 0.5) return "own";
  return so > sn + 0.02 ? "old" : sn > so + 0.02 ? "new" : "own";
}
