/**
 * Three-way merge of Paradox-script objects: the game's version is the base, each mod's version is compared with it,
 * and the changes are combined where they do not contradict each other.
 *
 * Inside a block, statements are matched like this:
 * - a key that occurs at most once in the base and in every version (cost = …, potential = { … }) is one slot:
 *   unchanged everywhere → kept; changed by one version (or by several the same way) → that change; changed
 *   differently by several → for blocks the merge goes one level down, for values it is a contradiction;
 * - a key that repeats (modifier = { … } in weights, has_trait = … in triggers) or bare list items are a multiset:
 *   each version's edit is what it takes out of the base's statements and what it puts in. Edits of different
 *   statements are all applied. Two versions that take out the SAME base statement and do not put in the same things
 *   contradict each other (one deleted what the other edited, or both edited it differently).
 * Contradictions (review 2026-11-20): with `prefer` the preferred version wins, else the last one; without it the
 * object is not merged.
 * - At the top of the object the statements are independent fields: only the contradicting field (or repeated key) is
 *   the winner's.
 * - A nested block is one unit: a version that loses a contradiction in it takes no part in that block at all – a
 *   condition or a list is never "the winner's value plus the loser's leftovers", a rule nobody wrote.
 * Base statements keep their position; a statement a version puts in follows the base statement it follows in that
 * version (an edited statement keeps its place); new keys come last.
 */
import { canonical, type Node } from "./paradox.ts";

export interface MergeOutcome {
  /** The merged object (undefined when there were conflicts). */
  node?: Node;
  /** Paths inside the object where versions contradict each other ("potential", "resources/cost/energy"). */
  conflicts: string[];
  /** With `prefer`: the paths where the versions contradicted each other and the preferred version was taken. */
  decided?: string[];
}

const CHAIN = "\u0000if-chain";
const canon = (n: Node) => `${n.key ?? "#"}${n.op ?? ""}${canonical(n.value)}`;
const canonOf = (n?: Node) => (n ? canon(n) : "<none>");
const groupOf = (n: Node) => n.key ?? "#";

function counts(nodes: Node[]): Map<string, number> {
  const c = new Map<string, number>();
  for (const n of nodes) c.set(groupOf(n), (c.get(groupOf(n)) ?? 0) + 1);
  return c;
}

/** What a version takes out of the base's repeated statements and what it puts in (canonical text → how many). */
type Edit = { removed: Map<string, { n: number; group: string }>; added: Map<string, number> };
function editOf(base: Node[], version: Node[], groups: Set<string>): Edit {
  const b = new Map<string, { n: number; group: string }>(), v = new Map<string, number>();
  for (const n of base) if (groups.has(groupOf(n))) { const c = canon(n); const e = b.get(c); if (e) e.n++; else b.set(c, { n: 1, group: groupOf(n) }); }
  for (const n of version) if (groups.has(groupOf(n))) v.set(canon(n), (v.get(canon(n)) ?? 0) + 1);
  const edit: Edit = { removed: new Map(), added: new Map() };
  for (const [c, e] of b) { const left = v.get(c) ?? 0; if (left < e.n) edit.removed.set(c, { n: e.n - left, group: e.group }); }
  for (const [c, n] of v) { const extra = n - (b.get(c)?.n ?? 0); if (extra > 0) edit.added.set(c, extra); }
  return edit;
}
/** Two edits contradict each other: both take out the same base statement, and they do not put in the same things. */
function collide(a: Edit, b: Edit): string | undefined {
  const shared = [...a.removed.keys()].find((c) => b.removed.has(c));
  if (shared === undefined) return undefined;
  const same = a.added.size === b.added.size && [...a.added].every(([c, n]) => b.added.get(c) === n);
  return same ? undefined : a.removed.get(shared)!.group;
}

/**
 * `prefer`: the index of the version that wins where versions contradict each other (the load order's winner) –
 * recorded in `decided` instead of `conflicts`. When that version did not change the contradicting part, the last
 * version that did wins.
 */
function mergeBlock(base: Node[], versions: Node[][], path: string, conflicts: string[], prefer?: number, decided: string[] = [], depth = 0): Node[] {
  const baseCount = counts(base), verCounts = versions.map(counts);
  const isSlot = (g: string) => g !== "#" && (baseCount.get(g) ?? 0) <= 1 && verCounts.every((c) => (c.get(g) ?? 0) <= 1);
  const at = (p: string) => (path ? `${path}/${p}` : p);
  const repeated = (g: string) => at(g === "#" ? "(list items)" : `${g} (repeated)`);
  // who wins a contradiction: the preferred version, then the later ones before the earlier ones
  const priority = prefer !== undefined ? [prefer, ...versions.map((_, i) => i).filter((i) => i !== prefer).reverse()] : versions.map((_, i) => i);
  const groups = new Set<string>(), slots = new Set<string>();
  for (const n of [...base, ...versions.flat()]) (isSlot(groupOf(n)) ? slots : groups).add(groupOf(n));
  const slotOf = (nodes: Node[], g: string) => nodes.find((n) => groupOf(n) === g);
  /** A slot several versions changed differently: who changed it, and whether the merge can go one level down. */
  const slotState = (g: string) => {
    const b = slotOf(base, g), vs = versions.map((v) => slotOf(v, g));
    const changedBy = vs.map((v, i) => (canonOf(v) !== canonOf(b) ? i : -1)).filter((i) => i >= 0);
    const distinct = new Set(changedBy.map((i) => canonOf(vs[i])));
    // an if / else_if / else chain two versions changed differently is not merged branch by branch (the order of the
    // branches is the logic): it is a contradiction like two different values
    const down = g !== CHAIN && !!b && Array.isArray(b.value) && changedBy.every((i) => { const v = vs[i]; return !!v && Array.isArray(v.value) && v.op === b.op; });
    return { b, vs, changedBy, clash: distinct.size > 1 && !down, down: distinct.size > 1 && down };
  };

  // --- 1. who loses a contradiction in this block
  const lost = new Map<number, Set<string>>(); // version → the repeated keys in which its edit loses ("*": the whole block)
  const places: string[] = [];
  const lose = (i: number, where: Iterable<string>) => { const s = lost.get(i) ?? lost.set(i, new Set()).get(i)!; for (const g of where) s.add(g); };
  // repeated statements: at the top of the object each repeated key on its own, deeper down all of the block's together
  for (const scope of depth === 0 ? [...groups].map((g) => new Set([g])) : groups.size ? [groups] : []) {
    const edits = versions.map((v) => editOf(base, v, scope));
    const accepted: number[] = [];
    for (const i of priority) {
      if (!edits[i].removed.size && !edits[i].added.size) continue;
      const where = accepted.map((j) => collide(edits[i], edits[j])).find((g) => g !== undefined);
      if (where === undefined) { accepted.push(i); continue; }
      lose(i, depth === 0 ? scope : ["*"]);
      if (!places.includes(repeated(where))) places.push(repeated(where));
    }
  }
  // values: deeper down the loser of a contradiction takes no part in the block (at the top only that field is the winner's)
  if (depth > 0 && prefer !== undefined) for (const g of slots) {
    const s = slotState(g);
    if (!s.clash) continue;
    const pick = priority.find((i) => s.changedBy.includes(i))!;
    for (const i of s.changedBy) if (canonOf(s.vs[i]) !== canonOf(s.vs[pick])) lose(i, ["*"]);
    places.push(at(g));
  }
  if (lost.size && prefer === undefined) conflicts.push(...places.filter((p) => !conflicts.includes(p)));
  else if (lost.size) {
    decided.push(...places.filter((p) => !decided.includes(p)));
    // again, with the losers' part of this block as the base has it
    const adjusted = versions.map((v, i) => {
      const where = lost.get(i);
      if (!where) return v;
      if (where.has("*")) return base;
      return [...v.filter((n) => !where.has(groupOf(n))), ...base.filter((n) => where.has(groupOf(n)))];
    });
    return mergeBlock(base, adjusted, path, conflicts, prefer, decided, depth);
  }

  // --- 2. values
  const slotResult = new Map<string, Node | null>();
  const resolveSlot = (g: string) => {
    if (slotResult.has(g)) return;
    const s = slotState(g);
    if (!s.changedBy.length) return void slotResult.set(g, s.b ?? null);
    if (s.down) {
      const inner = mergeBlock(s.b!.value as Node[], s.vs.map((v) => (v && Array.isArray(v.value) ? v.value : (s.b!.value as Node[]))), at(g), conflicts, prefer, decided, depth + 1);
      return void slotResult.set(g, { ...s.b!, value: inner });
    }
    if (!s.clash) return void slotResult.set(g, s.vs[s.changedBy[0]] ?? null);
    if (prefer !== undefined) {
      decided.push(at(g));
      return void slotResult.set(g, s.vs[priority.find((i) => s.changedBy.includes(i))!] ?? null);
    }
    conflicts.push(at(g));
    slotResult.set(g, s.b ?? null);
  };

  // --- 3. repeated statements: what is taken out, and what is put in where
  const removed = new Map<string, number>(); // canon → how many base statements of it are taken out
  const before = new Map<number, Node[]>(), after = new Map<number, Node[]>(), fresh = new Map<string, Node[]>();
  const push = <K>(m: Map<K, Node[]>, k: K, n: Node) => void (m.get(k) ?? m.set(k, []).get(k)!).push(n);
  for (const g of groups) {
    const positions = base.map((n, i) => (groupOf(n) === g ? i : -1)).filter((i) => i >= 0);
    const have = new Map<string, number>(); // additions already placed (two versions adding the same statement: once)
    for (const v of versions) {
      const queue = new Map<string, number[]>();
      for (const i of positions) (queue.get(canon(base[i])) ?? queue.set(canon(base[i]), []).get(canon(base[i]))!).push(i);
      const mine = new Map<string, number>();
      let anchor = -1;
      for (const n of v) {
        if (groupOf(n) !== g) continue;
        const c = canon(n), q = queue.get(c);
        if (q?.length) { anchor = q.shift()!; continue; } // a base statement the version keeps
        const k = (mine.get(c) ?? 0) + 1;
        mine.set(c, k);
        if (k <= (have.get(c) ?? 0)) continue;
        if (anchor >= 0) push(after, anchor, n); else if (positions.length) push(before, positions[0], n); else push(fresh, g, n);
      }
      for (const [c, k] of mine) have.set(c, Math.max(have.get(c) ?? 0, k));
      for (const [c, q] of queue) if (q.length) removed.set(c, Math.max(removed.get(c) ?? 0, q.length));
    }
  }

  // --- 4. output in base order
  const out: Node[] = [];
  const emitted = new Set<string>();
  base.forEach((n, i) => {
    const g = groupOf(n);
    emitted.add(g);
    if (isSlot(g)) {
      resolveSlot(g);
      const r = slotResult.get(g);
      if (r) out.push(r);
      return;
    }
    out.push(...(before.get(i) ?? []));
    const c = canon(n), left = removed.get(c) ?? 0;
    if (left > 0) removed.set(c, left - 1); else out.push(n);
    out.push(...(after.get(i) ?? []));
  });
  // new keys and groups, in the order they first appear in the versions
  for (const n of versions.flat()) {
    const g = groupOf(n);
    if (emitted.has(g)) continue;
    emitted.add(g);
    if (isSlot(g)) { resolveSlot(g); const r = slotResult.get(g); if (r) out.push(r); }
    else out.push(...(fresh.get(g) ?? []));
  }
  return out;
}

/**
 * if / else_if / else chains are one statement: an else_if or else belongs to the if before it, and moving one of them
 * changes the script's meaning (or breaks it). Each chain becomes one pseudo-node "if-chain" for the merge.
 */
function bindChains(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const n of nodes) {
    const v = Array.isArray(n.value) ? { ...n, value: bindChains(n.value) } : n;
    const prev = out[out.length - 1];
    if ((n.key === "else_if" || n.key === "else") && prev && (prev.key === CHAIN || prev.key === "if")) {
      if (prev.key === "if") out[out.length - 1] = { key: CHAIN, op: "=", value: [prev, v], line: prev.line };
      else (prev.value as Node[]).push(v);
      continue;
    }
    out.push(v);
  }
  return out;
}
function unbindChains(nodes: Node[]): Node[] {
  return nodes.flatMap((n) => {
    if (n.key === CHAIN) return unbindChains(n.value as Node[]);
    return [Array.isArray(n.value) ? { ...n, value: unbindChains(n.value) } : n];
  });
}

/**
 * Merges the versions of one object (same key) against the game's version. With `prefer` (an index into `versions`)
 * contradictions are decided for that version instead of failing (MergeOutcome.decided).
 */
export function mergeObject(base: Node, versions: Node[], prefer?: number): MergeOutcome {
  const conflicts: string[] = [], decided: string[] = [];
  if (!Array.isArray(base.value) || versions.some((v) => !Array.isArray(v.value) || v.op !== base.op)) {
    const distinct = new Set(versions.map(canon).filter((c) => c !== canon(base)));
    if (distinct.size <= 1) return { node: versions.find((v) => canon(v) !== canon(base)) ?? base, conflicts };
    if (prefer !== undefined) {
      const changedBy = versions.map((v, i) => (canon(v) !== canon(base) ? i : -1)).filter((i) => i >= 0);
      return { node: versions[changedBy.includes(prefer) ? prefer : changedBy[changedBy.length - 1]], conflicts, decided: ["(value)"] };
    }
    return { conflicts: ["(value)"] };
  }
  const value = mergeBlock(bindChains(base.value), versions.map((v) => bindChains(v.value as Node[])), "", conflicts, prefer, decided);
  if (conflicts.length) return { conflicts: conflicts.map((c) => c.replaceAll(CHAIN, "if-chain")) };
  return { node: { ...base, value: unbindChains(value) }, conflicts, ...(decided.length ? { decided: decided.map((c) => c.replaceAll(CHAIN, "if-chain")) } : {}) };
}
