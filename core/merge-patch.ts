/**
 * Merge patch for a playset (used by the app for the player's playset and by curator/merge-patch.ts): for game objects
 * that two or more mods redefine differently, their changes are combined with a three-way merge against the game's
 * version (merge.ts); contradictions are not merged but offered for a decision (`choices`). The result is written as a
 * small mod whose files the game reads last ("lios" folders) or first ("fios" folders). Reads files with node:fs, so it
 * runs in the curator and in the app's main process, not in the renderer.
 *
 * Never merged (see docs/DEVELOPMENT.md): objects a compatibility patch changes, objects an add-on changes together with
 * the mod it requires / loads after (both override on purpose), two versions of one mod, folders the game merges itself,
 * defines, folders with unknown or duplicate-keeping rules, objects without a game version.
 *
 * Outdated copies (a mod carrying a game object from an older game version): with the old game's objects at hand
 * (curator) such a copy is rebased – its own changes applied to the current object. The app has no old game; it gets
 * fingerprints of the old objects from the catalog (oldGameFingerprints: a hash and a hashed token bag per object the
 * game changed): an unchanged old copy is no change at all, an old copy the mod changed is a conflict to decide.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { canonical, definitions, parse, serialize, type Node } from "./paradox.ts";
import { mergeObject } from "./merge.ts";
import { bag, copyBasis, dice } from "./similarity.ts";
import { ruleFor, sortForLoad, type OverrideRule } from "./loadorder.ts";

/** local @variables: the file's own top-level "@x = …" outside common/scripted_variables – valid in that file only. */
export type Def = { file: string; node: Node; rule: "lios" | "fios"; locals: Map<string, string> };
export interface ModIndex {
  /** "<folder>|<object id>" → the definition this copy contributes (lios: its last, fios: its first). */
  defs: Map<string, Def>;
  /** folder → file names in it (for naming the patch files so they win). */
  names: Map<string, Set<string>>;
  /** @variables of common/scripted_variables: valid everywhere. */
  globals: Set<string>;
  /**
   * The names each file defines (path → names), in any folder: top-level keys of common/** files (also merged folders
   * like on_actions), an inline script by its path ("jobs/x"), event ids and namespaces. A file another mod replaces
   * (same path, loaded later) no longer counts – see effectiveNames.
   */
  fileNames: Map<string, string[]>;
  /** All names of this copy (any file). */
  known: Set<string>;
  /** Every key used anywhere in its script files (field names like ai_weight, triggers, effects, …). */
  keys: Set<string>;
  /**
   * "<folder>|<object id>" this copy defines more than once in ONE file: not one object but entries of a list that
   * carry no name of their own (war_name_format = { … } many times, terraform_link, part, …) – such ids are never
   * merged. (The same id in two files of a mod is an object the mod overrides itself, e.g. a dummy read first.)
   */
  multi: Set<string>;
  /** path → the objects ("<folder>|<object id>") that file defines, in folders with a lios / fios rule. */
  objects: Map<string, Set<string>>;
  /** the folder it was read from (to look into its files again, see restoreLost) */
  root?: string;
}

/** The names the game really has with these copies loaded in this order (a later copy's file replaces the same path). */
export function effectiveNames(indexes: ModIndex[]): Set<string> {
  const owner = new Map<string, string[]>();
  for (const i of indexes) for (const [rel, names] of i.fileNames) owner.set(rel, names);
  return new Set([...owner.values()].flat());
}

function walk(dir: string, out: string[] = [], root = dir): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out, root); else out.push(relative(root, p).replace(/\\/g, "/"));
  }
  return out;
}
const groupOf = (rel: string) => (rel.startsWith("events/") ? "events" : rel.slice(0, rel.lastIndexOf("/")));
const dirOf = (rel: string) => rel.slice(0, rel.lastIndexOf("/"));
const fileName = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);

/**
 * A stub of a game object: it leaves out at least half of the game version's top-level statements (at least 3 of them)
 * and adds or changes at most one (Gigastructures' `waystation_megastructure = { entity = "" }`). Mods write such stubs
 * in files read first, only to be overridden by the real definition – they are no change to merge.
 */
export function isPlaceholder(v: Node, base: Node): boolean {
  if (!Array.isArray(v.value) || !Array.isArray(base.value)) return false;
  const keyed = (ns: Node[]) => new Map(ns.filter((n) => n.key).map((n) => [n.key!, canonical(n.value)]));
  const b = keyed(base.value), m = keyed(v.value);
  const missing = [...b.keys()].filter((k) => !m.has(k)).length;
  const touched = [...m].filter(([k, x]) => b.get(k) !== x).length;
  return b.size >= 4 && missing >= 3 && missing * 2 >= b.size && touched <= 1;
}

/**
 * A version that switches the object off: a condition block at its top level that is only `always = no`, where the
 * game's version has no such block (Ancient Empire's `leader.1` with `trigger = { always = no }` and hide_window).
 * Switching off is a decision about the whole object – such objects are never merged, the load order decides.
 */
export function switchesOff(v: Node, base: Node): boolean {
  if (!Array.isArray(v.value)) return false;
  const off = (n: Node) => !!n.key && /^(trigger|potential|possible|allow|is_valid|can_build|show|playable|valid)$/.test(n.key) && Array.isArray(n.value) && n.value.length === 1 && n.value[0].key === "always" && n.value[0].value === "no";
  const baseOff = Array.isArray(base.value) && base.value.some(off);
  return !baseOff && v.value.some(off);
}

/** The script objects of a game or mod folder (common/ and events/, folders with a lios/fios rule). */
export function indexMod(root: string, rules: OverrideRule[]): ModIndex {
  const idx: ModIndex = { defs: new Map(), names: new Map(), globals: new Set(), fileNames: new Map(), known: new Set(), keys: new Set(), multi: new Set(), objects: new Map(), root };
  const addKeys = (nodes: Node[]) => { for (const n of nodes) { if (n.key) idx.keys.add(n.key); if (Array.isArray(n.value)) addKeys(n.value); } };
  const all = ["common", "events"].filter((d) => existsSync(join(root, d))).flatMap((d) => walk(join(root, d)).map((f) => `${d}/${f}`)).filter((f) => /\.txt$/i.test(f));
  for (const rel of all) if (rel.startsWith("common/inline_scripts/")) idx.fileNames.set(rel, [rel.slice("common/inline_scripts/".length, -4)]);
  const files = sortForLoad(all.filter((f) => !f.startsWith("common/inline_scripts/")));
  for (const rel of files) {
    const g = groupOf(rel);
    (idx.names.get(dirOf(rel)) ?? idx.names.set(dirOf(rel), new Set()).get(dirOf(rel))!).add(fileName(rel));
    const rule = ruleFor(rel, rules)?.objects;
    let nodes: Node[];
    try { nodes = parse(readFileSync(join(root, rel), "utf8")).nodes; } catch { continue; }
    const own: string[] = [];
    for (const n of nodes) {
      if (n.key === "namespace" && typeof n.value === "string") own.push(n.value);
      else if (n.key && /_event$/.test(n.key) && Array.isArray(n.value)) { const id = n.value.find((c) => c.key === "id")?.value; if (typeof id === "string") own.push(id); }
      else if (n.key && !n.key.startsWith("@")) own.push(n.key);
    }
    idx.fileNames.set(rel, own);
    addKeys(nodes);
    if (rule !== "lios" && rule !== "fios") continue;
    const locals = new Map<string, string>();
    for (const n of nodes) if (n.key?.startsWith("@") && typeof n.value === "string") {
      if (g === "common/scripted_variables") idx.globals.add(n.key); else locals.set(n.key, n.value);
    }
    const inFile = new Set<string>();
    idx.objects.set(rel, inFile);
    for (const d of definitions(nodes)) {
      // not objects: unnamed events, variables, and an inline script called at the top of a file (it makes objects)
      if (/@\d+$/.test(d.id) || d.id.startsWith("@") || d.node.key === "inline_script") continue;
      const k = `${g}|${d.id}`;
      if (inFile.has(k)) idx.multi.add(k);
      inFile.add(k);
      if (rule === "fios" && idx.defs.has(k)) continue;
      idx.defs.set(k, { file: rel, node: d.node, rule, locals });
    }
  }
  for (const names of idx.fileNames.values()) for (const n of names) idx.known.add(n);
  return idx;
}

// --- fingerprints of the old game's objects (no game text: a hash and a bag of hashed tokens)
/** FNV-1a, 32 bit, base 36. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
export function hashedBag(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const [t, n] of bag(text)) { const h = shortHash(t); m.set(h, (m.get(h) ?? 0) + n); }
  return m;
}
/** "<hash>:<count> …" */
export const bagText = (b: Map<string, number>) => [...b].map(([k, n]) => (n > 1 ? `${k}:${n}` : k)).join(" ");
export const bagFrom = (s: string) => new Map(s.split(" ").filter(Boolean).map((p) => { const [k, n] = p.split(":"); return [k, n ? Number(n) : 1] as [string, number]; }));
export interface OldFingerprint { h: string; b: string }

/** What is known about the old game's version of an object: the object itself (curator) or its fingerprint (app). */
export type OldGame = { node(key: string): Node | undefined; fingerprint(key: string): OldFingerprint | OldFingerprint[] | undefined };
export const oldGameFromIndex = (idx: ModIndex): OldGame => ({ node: (k) => idx.defs.get(k)?.node, fingerprint: () => undefined });
/**
 * The older game versions' objects as fingerprints (catalog/old-game-objects.json): `objects` one version's (what apps
 * before 0.5 read), `more` the other older versions' fingerprints of the same keys (a catalog for 4.6 knows 4.5.4 and
 * 4.0.23 – mods made for either are still around).
 */
export const oldGameFromFingerprints = (fp: Record<string, OldFingerprint>, more: Record<string, OldFingerprint[]> = {}): OldGame => ({
  node: () => undefined,
  fingerprint: (k) => (more[k]?.length ? [...(fp[k] ? [fp[k]] : []), ...more[k]] : fp[k]),
});

// --- planning
export interface PatchMod { id: string; label: string; isPatch: boolean; index: ModIndex }
export interface PatchOptions {
  /** "later|earlier" catalog ids: the first overrides the second on purpose (requires, patches, loadAfter, …). */
  meant: Set<string>;
  /** "a|b": two versions of one mod. */
  related: Set<string>;
  /** "a|b": mods the catalog says do not work together (conflicts, alternatives) – their objects are not merged. */
  apart?: Set<string>;
  /** "a|b": mods the catalog says are meant to be used together (compatible) – never kept apart for clashing. */
  together?: Set<string>;
  /**
   * Two mods that contradict each other in at least this many objects are treated as not working together (two
   * overhauls, two versions of one mod): their shared objects are not mixed (default 100; 0 = off).
   */
  clashLimit?: number;
  /** objects a launch test showed to break in the patch: left out, with the reason. */
  excluded?: Record<string, string>;
  /** the player's decisions for objects: a mod id (take that mod's version) or "order" (leave it to the load order). */
  choices?: Record<string, string>;
  /**
   * Also put back one mod's change that is lost because another mod ships its own copy of the same game file – when that
   * copy does not change the object and the two copies are independent (see replacedCopies). Off unless set.
   */
  samePath?: boolean;
  /**
   * The game's built-in names (engine: triggers, effects, scopes, modifiers) and the names it removed since the old
   * version (catalog/game-names.json): with them a merged object is checked for references to things that do not exist.
   */
  names?: { engine: Set<string>; removed: Set<string>; added?: Set<string> };
}
export type Outcome = "merged" | "chosen" | "restored" | "already the result" | "conflict" | "held back by a check" | "left to load order" | "broke in a launch test" |
  "left to patch" | "left to add-on" | "two versions of one mod" | "no winning file name";
export interface PatchResult {
  key: string; folder: string; id: string; mods: string[]; modIds: string[]; outcome: Outcome; detail?: string;
  node?: Node; rule?: string; rebased?: string[]; locals?: Map<string, string>; at?: { file: string; from: number; to: number };
  /** for a decision: the game's version and each mod's version as text (the mod's own file, not rebased). */
  versions?: { game: string; mods: { id: string; label: string; text: string }[] };
  /** which version the game uses without a patch (the load order's winner). */
  winner?: string;
  /** mods whose changes were left out of the merge (an outdated copy, or the merge broke a check with them) */
  without?: string[];
  /** paths where the mods contradict each other (open, or decided for the load order's winner) */
  contradictions?: string[];
}

// --- checks of a merged object (rules learned from launch tests, see docs/DEVELOPMENT.md "Merge patch rules")
/** Keys whose values are free names or texts, not references to the game's database. */
const FREE = /(^|_)(flag|flags|name|desc|description|text|title|tooltip|icon|picture|sound|variable|which|event_target|target_as|entity|animation|localization|loc|portrait)$|(flag|variable|event_target)/;
/** Script math: a block with these keys is computed in order. */
const MATH = new Set(["add", "subtract", "multiply", "divide", "modulo", "min", "max", "round", "floor", "ceiling", "abs", "round_to", "mult", "set"]);
/** Blocks that run in order (effects). */
const ORDERED = /^(effect|immediate|after|hidden_effect|init_effect|on_[a-z_]+|abort_effect|while|random_list|switch|option|if|else_if|else|planet|moon)$/;
/** Blocks of conditions: all of them must hold, so their order does not matter and a statement twice says nothing new. */
const TRIGGER = /^(pre_triggers|potential|possible|allow|trigger|limit|playable|ai_allow|show|visible|is_valid|valid|abort_trigger|destroy_if|can_build|can_use|condition|potential_[a-z_]+|[a-z_]+_trigger)$/;
/** Objects that are run from top to bottom as a whole. */
const ORDERED_FOLDER = /^common\/(scripted_effects|script_values)$/;
/** Objects whose repeated statements are positions (planets and the orbit steps between them). */
const SEQUENCE_FOLDER = /^common\/solar_system_initializers$/;
/** Objects that are conditions as a whole: the order of their statements does not matter. */
const CONDITION_FOLDER = /^common\/(scripted_triggers|game_rules)$/;

/** Words of an object: keys, identifier-like values (not of free names and texts) and inline script paths. */
function words(nodes: Node[], out = { keys: new Set<string>(), values: new Set<string>(), inline: new Set<string>() }, free = false) {
  for (const n of nodes) {
    const isFree = free || (n.key !== undefined && FREE.test(n.key));
    if (n.key && /^[a-z][a-z0-9_]*$/.test(n.key)) out.keys.add(n.key);
    if (n.key === "inline_script") {
      const path = typeof n.value === "string" ? n.value : n.value.find((c) => c.key === "script")?.value;
      if (typeof path === "string" && !path.includes("$")) out.inline.add(path);
    }
    if (Array.isArray(n.value)) words(n.value, out, isFree);
    else if (!isFree && !n.quoted && /^[a-z][a-z0-9_]*$/.test(n.value)) out.values.add(n.value);
  }
  return out;
}

/**
 * Repairs a merged object before it is checked: a statement repeated word for word in one block (has_x = yes twice)
 * where the game has it at most once is kept once – merging must not copy a mod's own duplicate ("specified more than
 * once" errors).
 */
export function dedupe(merged: Node, base: Node): Node {
  const baseCounts = new Map<string, number>();
  const count = (nodes: Node[], path: string, out: Map<string, number>) => {
    const c = new Map<string, number>();
    for (const n of nodes) {
      if (!Array.isArray(n.value) && n.key !== undefined) { const k = `${path}|${n.key}${n.op}${n.value}`; c.set(k, (c.get(k) ?? 0) + 1); }
      if (Array.isArray(n.value)) count(n.value, `${path}/${n.key ?? "#"}`, out);
    }
    for (const [k, v] of c) out.set(k, Math.max(out.get(k) ?? 0, v));
  };
  if (Array.isArray(base.value)) count(base.value, "", baseCounts);
  // only inside blocks of conditions (pre_triggers, potential, limit, …): elsewhere a repeated statement is meant –
  // change_orbit = 45 twice moves two steps, add_building twice adds two, required_component_set four times is four slots
  const fix = (nodes: Node[], path: string, conditions: boolean): Node[] => {
    const seen = new Set<string>();
    const out: Node[] = [];
    for (const n of nodes) {
      if (!Array.isArray(n.value) && n.key !== undefined) {
        const k = `${path}|${n.key}${n.op}${n.value}`;
        if (conditions && seen.has(k) && (baseCounts.get(k) ?? 0) <= 1) continue;
        seen.add(k);
        out.push(n);
      } else if (Array.isArray(n.value)) {
        const inside = n.key !== undefined && ORDERED.test(n.key) ? false : n.key !== undefined && TRIGGER.test(n.key) ? true : conditions;
        out.push({ ...n, value: fix(n.value, `${path}/${n.key ?? "#"}`, inside) });
      } else out.push(n);
    }
    return out;
  };
  return Array.isArray(merged.value) ? { ...merged, value: fix(merged.value, "", merged.key !== undefined && TRIGGER.test(merged.key)) } : merged;
}
/** For every block path: how often each key occurs in one block (the most of all blocks at that path). */
function keyCounts(nodes: Node[], path: string, out: Map<string, number>): Map<string, number> {
  const c = new Map<string, number>();
  for (const n of nodes) {
    if (n.key !== undefined) c.set(n.key, (c.get(n.key) ?? 0) + 1);
    if (Array.isArray(n.value)) keyCounts(n.value, `${path}/${n.key ?? "#"}`, out);
  }
  for (const [k, v] of c) out.set(`${path}|${k}`, Math.max(out.get(`${path}|${k}`) ?? 0, v));
  return out;
}
/** For every block path: the blocks found there (canonical text). */
function blocksAt(nodes: Node[], path: string, out: Map<string, Set<string>>): Map<string, Set<string>> {
  for (const n of nodes) if (Array.isArray(n.value)) {
    const p = `${path}/${n.key ?? "#"}`;
    (out.get(p) ?? out.set(p, new Set()).get(p)!).add(canonical(n.value));
    blocksAt(n.value, p, out);
  }
  return out;
}
/** Holds an effect block somewhere inside. */
const holdsEffects = (n: Node): boolean => Array.isArray(n.value) && n.value.some((c) => (c.key !== undefined && ORDERED.test(c.key)) || holdsEffects(c));
/**
 * Rule 4 / 8: statements whose key repeats in a block are positions when they run in order – the planets of a solar
 * system initializer with their init_effect, the orbit steps between them. Their sequence (key and content, one after
 * the other) must be the sequence one version has; the merge may not interleave two versions or move a statement.
 * `always`: every repeated key counts (solar system initializers); else only repeated blocks that hold effects.
 */
function sequenceBroken(merged: Node[], versions: Node[][], path: string, always: boolean): string[] {
  const out: string[] = [];
  const repeated = new Set<string>();
  for (const list of [merged, ...versions]) {
    const c = new Map<string, number>();
    for (const n of list) if (n.key !== undefined) c.set(n.key, (c.get(n.key) ?? 0) + 1);
    for (const [k, v] of c) if (v > 1) repeated.add(k);
  }
  const keys = new Set([...repeated].filter((k) => always || [merged, ...versions].some((l) => l.some((n) => n.key === k && holdsEffects(n)))));
  if (keys.size) {
    const seq = (list: Node[]) => list.filter((n) => n.key !== undefined && keys.has(n.key)).map((n) => `${n.key}${n.op}${canonical(n.value)}`).join("\n");
    const mine = seq(merged);
    if (!versions.some((v) => seq(v) === mine)) out.push(`${path}${[...keys].slice(0, 2).join(" / ")}`);
  }
  // one level down, for blocks that are single in the merge (e.g. a system's planets inside a wrapper) – not into
  // conditions: all of them must hold, in whatever order (an "if" inside a trigger is a condition, not an effect)
  for (const n of merged) if (Array.isArray(n.value) && n.key !== undefined && !TRIGGER.test(n.key) && merged.filter((m) => m.key === n.key).length === 1) {
    const sub = versions.map((v) => v.find((m) => m.key === n.key)?.value).filter(Array.isArray) as Node[][];
    if (sub.length) out.push(...sequenceBroken(n.value, sub, `${path}${n.key}/`, always));
  }
  return out;
}
/** A parameter block of an inline script or scripted effect ("[[PARAM] … ]") – read as loose words, so it cannot be combined. */
const hasParamBlock = (nodes: Node[]): boolean => nodes.some((n) => (n.key === undefined && typeof n.value === "string" && n.value.startsWith("[[")) || (Array.isArray(n.value) && hasParamBlock(n.value)));
const isOrdered = (n: Node) => Array.isArray(n.value) && ((n.key !== undefined && ORDERED.test(n.key)) || n.value.some((c) => c.key !== undefined && MATH.has(c.key)));

/**
 * What is wrong with a merged object (empty: nothing found):
 * 1. it refers to a name that came in from a losing version and that the game with this playset does not have
 *    (a name the game removed, or one no file of the game and the playset defines – files replaced by a later mod do
 *    not count);
 * 2. a key appears more than once where no version had it more than once ("specified more than once");
 * 3. an order-sensitive block (effects, script values and weights with add/multiply/…) is a mix of versions instead of
 *    one version's block;
 * 4. a list of repeated blocks that hold effects (the planets of a solar system initializer, each with its init_effect)
 *    is no longer in a version's order: at every position the merged block must be the block one of the versions has
 *    at that position (test game 2026-11-17: marauder_2_1 merged from two mods created the marauders' fleet in a
 *    planet block placed before the one that creates their country – an ownerless fleet, 400+ error lines).
 */
export function checkMerged(merged: Node, base: Node, winner: Node, inputs: Node[], known: { names: Set<string>; keys: Set<string> } | undefined, names?: PatchOptions["names"], folder = ""): string[] {
  const problems: string[] = [];
  const mergedBlock = Array.isArray(merged.value) ? merged.value : [];
  // is the merge simply one of the versions? Then nothing was combined and the checks of combining do not apply
  const isOneVersion = [base, ...inputs].some((v) => v.op === merged.op && canonical(v.value) === canonical(merged.value));
  // 0. never worse than the load order (2026-11-20): a whole statement the load order's winner has
  //    is never dropped by the merge – nor one the winner added itself (the patch never takes away what the winner changed). Only a version the load order overrides can take it out (Gigastructures' stub
  //    emptied the waystation; MLD's old scripted_loc copies dropped `default`; Undercoat moves district planet_modifier
  //    elsewhere – kept next to its move it would count twice). The fallback ladder then merges without that version.
  if (Array.isArray(winner.value) && Array.isArray(base.value)) {
    const have = new Set(mergedBlock.filter((n) => n.key).map((n) => n.key));
    const dropped = [...new Set(winner.value.filter((n) => n.key && !have.has(n.key)).map((n) => n.key!))];
    if (dropped.length) problems.push(`drops ${dropped.join(", ")}, which the load order's winner keeps`);
  }
  // 5. an object that runs from top to bottom as a whole (a scripted effect, a script value) is never a mix
  if (!isOneVersion && (ORDERED_FOLDER.test(folder) || isOrdered(merged))) problems.push("mixes the versions of an object that runs in order");
  // 6. parameter blocks ("[[PARAM] … ]") are read as loose words: an object with one is taken whole or not at all
  if (!isOneVersion && [merged, base, ...inputs].some((v) => Array.isArray(v.value) && hasParamBlock(v.value))) problems.push("holds a parameter block ([[…] … ]) that cannot be combined");
  if (names && known) {
    // only what the merge brings in: words the load order's winner or the game's version already have are no change
    const had = words([winner, base]), w = words(mergedBlock);
    const generated = (x: string) => /_(add|mult|max|min|reduction|chance|speed|cost|upkeep|produces)$/.test(x);
    const bad = [
      ...[...w.values].filter((x) => !had.values.has(x) && !had.keys.has(x) && x.includes("_") && (names.removed.has(x) || (!known.names.has(x) && !names.engine.has(x) && !known.keys.has(x) && !generated(x)))),
      ...[...w.keys].filter((x) => !had.keys.has(x) && x.includes("_") && (names.removed.has(x) || (!known.keys.has(x) && !known.names.has(x) && !names.engine.has(x) && !generated(x)))),
      ...[...w.inline].filter((x) => !had.inline.has(x) && !known.names.has(x)).map((x) => `inline script ${x}`)
    ];
    if (bad.length) problems.push(`refers to what does not exist with this playset: ${[...new Set(bad)].slice(0, 5).join(", ")}`);
  }
  const most = new Map<string, number>();
  for (const v of [base, ...inputs]) if (Array.isArray(v.value)) keyCounts(v.value, "", most);
  const dup = [...keyCounts(mergedBlock, "", new Map())].filter(([k, n]) => n > 1 && (most.get(k) ?? 0) <= 1).map(([k]) => k.slice(1).replace("|", ": "));
  if (dup.length) problems.push(`a key twice that must stay single: ${dup.slice(0, 3).join(", ")}`);
  const seen = new Map<string, Set<string>>();
  for (const v of [base, ...inputs]) if (Array.isArray(v.value)) blocksAt(v.value, "", seen);
  const mixed: string[] = [];
  const visit = (nodes: Node[], path: string) => {
    for (const n of nodes) if (Array.isArray(n.value)) {
      const p = `${path}/${n.key ?? "#"}`;
      if (isOrdered(n) && !seen.get(p)?.has(canonical(n.value))) { mixed.push(p.slice(1)); continue; }
      visit(n.value, p);
    }
  };
  visit(mergedBlock, "");
  if (mixed.length) problems.push(`mixes the versions of an order-sensitive block: ${mixed.slice(0, 3).join(", ")}`);
  const moved = isOneVersion || CONDITION_FOLDER.test(folder) ? [] : sequenceBroken(mergedBlock, [base, ...inputs].filter((v) => Array.isArray(v.value)).map((v) => v.value as Node[]), "", SEQUENCE_FOLDER.test(folder));
  if (moved.length) problems.push(`changes the order of blocks that run in order: ${moved.slice(0, 3).join(", ")}`);
  return problems;
}

/** The mod's version brought to the current game: unchanged if it is based on the current game, else rebased. */
function current(key: string, v: Node, base: Node, old?: OldGame): { node?: Node; rebased: boolean; conflicts?: string[] } {
  const oldNode = old?.node(key);
  if (oldNode) {
    if (canonical(oldNode.value) === canonical(base.value) || copyBasis(canonical(v.value), canonical(oldNode.value), canonical(base.value)) !== "old") return { node: v, rebased: false };
    const m = mergeObject(oldNode, [base, v]);
    return m.node ? { node: m.node, rebased: true } : { rebased: true, conflicts: m.conflicts };
  }
  const fps = ([] as OldFingerprint[]).concat(old?.fingerprint(key) ?? []);
  if (!fps.length) return { node: v, rebased: false };
  const mine = canonical(v.value);
  const h = shortHash(mine);
  if (fps.some((fp) => fp.h === h)) return { node: base, rebased: true }; // an old game's object, unchanged: no change of the mod
  const mb = hashedBag(mine), so = Math.max(...fps.map((fp) => dice(mb, bagFrom(fp.b)))), sn = dice(mb, hashedBag(canonical(base.value)));
  if (Math.max(so, sn) >= 0.5 && so > sn + 0.02) return { rebased: true, conflicts: ["an outdated copy (older game version) the mod changed"] };
  return { node: v, rebased: false };
}

const TEXT_LIMIT = 6000;
const textOf = (n: Node) => { const t = serialize([n]); return t.length > TEXT_LIMIT ? t.slice(0, TEXT_LIMIT) + "\n# … (cut)" : t; };

/** Pairs of mods ("a|b", both ways) that contradict each other in at least `limit` objects. */
export function clashingPairs(results: PatchResult[], limit: number): Map<string, number> {
  const n = new Map<string, number>();
  for (const r of results) if (r.outcome === "conflict" || r.contradictions?.length) for (const a of r.modIds) for (const b of r.modIds) if (a !== b) n.set(`${a}|${b}`, (n.get(`${a}|${b}`) ?? 0) + 1);
  return new Map([...n].filter(([, c]) => c >= limit));
}

/**
 * Every game object two or more mods change differently, with what to do about it. Mods in load order. Mods that
 * clash heavily (options.clashLimit) are found in a first pass and kept apart in the second.
 */
export function planMergePatch(game: ModIndex, mods: PatchMod[], options: PatchOptions, old?: OldGame): PatchResult[] {
  const limit = options.clashLimit ?? 100;
  const first = planOnce(game, mods, options, old);
  const clash = limit ? new Map([...clashingPairs(first, limit)].filter(([k]) => !options.together?.has(k))) : new Map<string, number>();
  const results = clash.size ? planOnce(game, mods, { ...options, apart: new Set([...(options.apart ?? []), ...clash.keys()]), clashes: clash }, old) : first;
  return [...results, ...restoreLost(game, mods, options, new Set(results.map((r) => r.key)), old)];
}

/**
 * A definition that never wins, even with only its mod and the game loaded: the game's own file is read after it (lios)
 * or before it (fios). Mods write such definitions as defaults or dummies (BPVR's 000_… files, Gigastructures'
 * 000_a_…_dummy.txt), or they are what is left of a copy of an older game file whose objects the game has since moved
 * to a file read later. Their author never saw them in effect – they are no change to merge (review 2026-11-20:
 * merged with another mod's change, BPVR's default put a value into the game that no playset ever had).
 */
export function deadAlone(index: ModIndex, d: Def, base: Def): boolean {
  if (index.fileNames.has(base.file)) return false; // the mod replaces the game's file: its definitions stand in for the game's
  const a = fileName(d.file), b = fileName(base.file);
  if (a === b) return false; // same name in another folder: which is read first is not known
  return base.rule === "fios" ? a > b : a < b;
}

/**
 * Whether what `later` does to `earlier`'s version is meant, as far as the catalog knows: it patches it, requires it or
 * loads after it, is another version of it – or it is a patch and what it is for is not known. A patch whose targets are
 * known and that has nothing to do with `earlier` is like any other mod (MLD 4.5.x Fixes ships the game's trigger file
 * for MLD's sake; that Undercoat's copy of the file is replaced with it is an accident). "" = not known to be meant.
 */
function onPurpose(options: PatchOptions): (later: PatchMod, earlier: PatchMod) => string {
  const { meant, related } = options;
  const targetsKnown = new Set([...meant].map((m) => m.slice(0, m.indexOf("|"))));
  return (later, earlier) =>
    meant.has(`${later.id}|${earlier.id}`) || related.has(`${later.id}|${earlier.id}`) || related.has(`${earlier.id}|${later.id}`) ? `${later.label} overrides ${earlier.label} on purpose`
      : later.isPatch && !targetsKnown.has(later.id) ? `${later.label} is a patch (what it is for is not known)` : "";
}

/**
 * Copies of a file that a later mod replaces (same path). The game reads only the last copy of a path; what the earlier
 * copies changed is lost. That is an accident when two mods each ship a game file with their own changes and know
 * nothing of each other. It is meant when
 * - the copy the game reads holds no objects (a file emptied to switch the other one off),
 * - the path is another mod's own file (who overrides it knows that mod),
 * - the catalog says the later mod overrides the earlier one on purpose (a patch for it, an add-on, another version),
 *   or it is a patch and what it is for is not known,
 * - the copy the game reads is built on the earlier copy (it carries one of that copy's own changes): it knows that
 *   version, and what it leaves out it leaves out on purpose.
 * Returns why the copy of mod `i` (index into `mods`) takes no part – "" when its changes were lost by accident (and for
 * a copy that is read).
 */
export function replacedCopies(game: ModIndex, mods: PatchMod[], options: PatchOptions, old?: OldGame): (i: number, file: string) => string {
  const owner = new Map<string, number>();
  mods.forEach((m, i) => { for (const rel of m.index.fileNames.keys()) owner.set(rel, i); });
  const purpose = onPurpose(options);
  const memo = new Map<string, string>();
  const changed = (key: string, d: Def, base: Def) => { const c = current(key, d.node, base.node, old); return !c.node || canonical(c.node.value) !== canonical(base.node.value); };
  return (i, file) => {
    const z = owner.get(file);
    if (z === undefined || z <= i) return "";
    const k = `${i}|${file}`;
    const hit = memo.get(k);
    if (hit !== undefined) return hit;
    const a = mods[i], last = mods[z];
    let why = "";
    if (!last.index.objects.get(file)?.size) why = `${last.label} empties ${file}`;
    else if (!game.fileNames.has(file)) why = `${last.label} overrides ${a.label}'s own file ${file}`;
    else if (purpose(last, a)) why = purpose(last, a);
    else for (const key of a.index.objects.get(file) ?? []) {
      const mine = a.index.defs.get(key), theirs = last.index.defs.get(key), base = game.defs.get(key);
      if (!mine || !theirs || !base || mine.file !== file || theirs.file !== file) continue;
      if (canonical(mine.node.value) === canonical(theirs.node.value) && changed(key, mine, base)) { why = `${last.label}'s copy of ${file} is built on ${a.label}'s`; break; }
    }
    memo.set(k, why);
    return why;
  };
}

/**
 * Objects lost because a whole file was replaced (2026-11-18, found with Mango's Lewd Diplomacy and Vassals Expanded): a
 * mod that ships a game file at its path replaces it completely, and everything in the replaced file that the new copy
 * lacks is gone from the game. Put back into the patch – only what was lost by accident (review 2026-11-20):
 * - game objects the current game added since the old version (`names.added`), into a copy of the OLDER file (it still
 *   has at least half of what that file held then – of a file the old game did not have: of what it holds now; MLD 4.5.x's 00_scripted_triggers.txt misses is_multiple_star …:
 *   "Cannot build in a multi star system"). Objects the old game had too are left out on purpose and stay out – also
 *   when another mod's copy of the file still has them (measured: ten of Real Space's removed Sol neighbours came back
 *   "from Undercoat"); a copy that keeps only a small part of the file is a deliberate cut;
 * - a mod's own objects in its copy of a game file that another mod's independent copy replaces (VE's eight agreement
 *   terms, dropped when MLD's 00_agreement_terms.txt replaces VE's) – see replacedCopies for what counts as independent;
 * - a mod's own objects in a file of its own that another mod's file replaces only because both chose the same name
 *   (no object in common). A mod that overrides another mod's file knows it.
 * Nothing is ever put back into a file a mod emptied. Only where no file the game really reads defines the object.
 */
function restoreLost(game: ModIndex, mods: PatchMod[], options: PatchOptions, planned: Set<string>, old?: OldGame): PatchResult[] {
  const all = [{ id: "game", label: "the game", index: game, isPatch: false }, ...mods];
  // the copy of each path the game reads: the last one in the order
  const owner = new Map<string, number>();
  all.forEach((m, i) => { for (const rel of m.index.fileNames.keys()) owner.set(rel, i); });
  const live = new Set<string>();
  all.forEach((m, i) => { for (const [k, d] of m.index.defs) if (owner.get(d.file) === i) live.add(k); });
  const replaced = replacedCopies(game, mods, options, old);
  const added = options.names?.added;
  const out: PatchResult[] = [];
  const seen = new Set<string>();
  const needed = new Map<string, { d: Def; replacer: (typeof all)[number] }>();
  all.forEach((m, i) => {
    for (const [k, d] of m.index.defs) {
      // (objects defined twice in one of the mods' own files are list entries, not objects – see ModIndex.multi)
      if (live.has(k) || seen.has(k) || planned.has(k) || m.index.multi.has(k)) continue;
      const by = owner.get(d.file)!;
      if (by === i) continue; // its file is read – lost for another reason (another object of the same key won)
      const replacer = all[by];
      const theirs = replacer.index.objects.get(d.file);
      if (!theirs?.size) continue; // a file emptied on purpose
      if (i === 0) {
        // an object the old game had too is left out on purpose – unless something the game reads still refers to it (below)
        if (!added?.has(k)) { if (passive(k, d.node)) needed.set(k, { d, replacer }); continue; }
        // (a file that is new since the old versions has no older state – every object in it is "added"; it is measured as
        // it is now: Undercoat's copies of 4.6.0's Willpower files lack the events 4.6.1 / 4.6.2 added, which the game's
        // on_actions fire – 38 objects stayed lost, 2026-12-12)
        const now = [...(game.objects.get(d.file) ?? [])], then = now.filter((x) => !added.has(x));
        const before = then.length ? then : now;
        if (!before.length || before.filter((x) => theirs.has(x)).length * 2 < before.length) continue;
      } else {
        if (game.defs.has(k)) continue; // a mod's copy of a game object is not its own object: the game's rule above decides
        if (game.fileNames.has(d.file)) { if (replaced(i - 1, d.file)) continue; }
        else if ([...(m.index.objects.get(d.file) ?? [])].some((x) => theirs.has(x))) continue; // overrides this mod's own file
        else if (replacer.isPatch || options.meant.has(`${replacer.id}|${m.id}`) || options.related.has(`${replacer.id}|${m.id}`)) continue;
      }
      if (options.excluded?.[k]) continue;
      seen.add(k);
      const [folder, id] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1).replace(/^event:/, "")];
      out.push({
        key: k, folder, id, mods: [m.label], modIds: [m.id], outcome: "restored", rule: d.rule, node: d.node, locals: d.locals, winner: replacer.id,
        detail: `${replacer.label} replaces ${d.file} as a whole and lacks it – put back from ${m.label}`,
      });
    }
  });
  // Game objects a mod took out on purpose that another mod still uses (launch test 2026-11-20: Real Space replaces the
  // game's Sol neighbour systems with real stars; Planetary Diversity's and More Events Mod's start systems still name
  // sol_neighbor_t1 / t2 – "Invalid initializer", a Sol start without its neighbours). A name something the game reads
  // refers to must exist: such objects are put back in the game's version, and what they refer to in turn.
  const idOf = (k: string) => k.slice(k.indexOf("|") + 1).replace(/^event:/, "");
  for (const k of [...needed.keys()]) if (seen.has(k) || planned.has(k) || options.excluded?.[k] || !/^[\w.:-]+$/.test(idOf(k))) needed.delete(k);
  if (needed.size) {
    const byId = new Map<string, string[]>();
    for (const k of needed.keys()) (byId.get(idOf(k)) ?? byId.set(idOf(k), []).get(idOf(k))!).push(k);
    const escaped = [...byId.keys()].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const re = new RegExp(`(?<![\\w.:@])(${escaped.join("|")})(?![\\w.:])(?!\\s*[=<>])`, "g");
    const users = new Map<string, string>(); // id → who refers to it
    const scan = (text: string, who: string) => { for (const m of text.replace(/#.*$/gm, "").matchAll(re)) if (!users.has(m[1])) users.set(m[1], who); };
    all.forEach((m, i) => {
      if (!m.index.root) return;
      for (const rel of m.index.fileNames.keys()) {
        if (owner.get(rel) !== i || users.size === byId.size) continue;
        try { scan(readFileSync(join(m.index.root, rel), "utf8"), m.label); } catch { /* unreadable: no reference */ }
      }
    });
    const done = new Set<string>();
    for (let again = true; again; ) {
      again = false;
      for (const [id, who] of users) for (const k of byId.get(id) ?? []) {
        if (done.has(k)) continue;
        done.add(k); again = true;
        const { d, replacer } = needed.get(k)!;
        out.push({
          key: k, folder: k.slice(0, k.indexOf("|")), id, mods: ["the game"], modIds: ["game"], outcome: "restored", rule: d.rule, node: d.node, locals: d.locals, winner: replacer.id,
          detail: `${replacer.label} replaces ${d.file} as a whole and lacks it, but ${who} still refers to it – put back from the game`,
        });
        scan(serialize([d.node]), `${id} (put back)`); // what it refers to in turn
      }
    }
  }
  return out;
}

/**
 * An object that does nothing unless something refers to it by name: a scripted trigger, effect or value, a static
 * modifier, a solar system that is not placed at random. Putting one back changes nothing but the references that would
 * otherwise point at nothing. (A ship component, a building or an event is content of its own: NSC3 takes the game's
 * battleship cloaking out on purpose although two mods still name it – that stays out.)
 */
function passive(key: string, node: Node): boolean {
  const folder = key.slice(0, key.indexOf("|"));
  if (/^common\/(scripted_triggers|scripted_effects|script_values|static_modifiers)$/.test(folder)) return true;
  if (folder === "common/solar_system_initializers") return Array.isArray(node.value) && !node.value.some((c) => c.key === "usage" || c.key === "usage_odds");
  return false;
}

/** All ways to pick `size` of the items, the earlier items first. */
function* combinations<T>(items: T[], size: number, from = 0): Generator<T[]> {
  if (size === 0) { yield []; return; }
  for (let i = from; i <= items.length - size; i++) for (const rest of combinations(items, size - 1, i + 1)) yield [items[i], ...rest];
}

function planOnce(game: ModIndex, mods: PatchMod[], options: PatchOptions & { clashes?: Map<string, number> }, old?: OldGame): PatchResult[] {
  const { meant, related, excluded = {}, choices = {}, names } = options;
  const globals = new Set([...game.globals, ...mods.flatMap((m) => [...m.index.globals])]);
  const known = names ? { names: effectiveNames([game, ...mods.map((m) => m.index)]), keys: new Set([game, ...mods.map((m) => m.index)].flatMap((i) => [...i.keys])) } : undefined;
  const replaced = replacedCopies(game, mods, options, old);
  const purpose = onPurpose(options);
  // the copy of each path the game reads: the last mod in the order that ships it
  const owner = new Map<string, number>();
  mods.forEach((m, i) => { for (const rel of m.index.fileNames.keys()) owner.set(rel, i); });
  const results: PatchResult[] = [];
  for (const [key, base] of game.defs) {
    const holders = mods.map((c, i) => ({ c, i, d: c.index.defs.get(key) })).filter((x) => x.d);
    if (holders.length < 2) continue;
    // an id the game or a mod has more than once is not one object (nameless entries of a list): never merged
    if (game.multi.has(key) || holders.some((x) => x.c.index.multi.has(key))) continue;
    const versions = holders.map((x) => ({ ...x, cur: current(key, x.d!.node, base.node, old) }));
    // the same text with another value of a file's own @variable is a change too (it then needs a decision, see below)
    const localsDiffer = (d: Def) => d.locals.size > 0 && (canonical(d.node.value).match(/@[A-Za-z_]\w*/g) ?? []).some((v) => d.locals.has(v) && base.locals.has(v) && d.locals.get(v) !== base.locals.get(v));
    const allChangers = versions.filter((x) => !x.cur.node || canonical(x.cur.node.value) !== canonical(base.node.value) || x.cur.node.op !== base.node.op || localsDiffer(x.d!));
    if (!allChangers.length) continue;
    const [folder, id] = [key.slice(0, key.indexOf("|")), key.slice(key.indexOf("|") + 1).replace(/^event:/, "")];
    // what the game uses without a patch: files read in ASCII order of their names (same name: playset order)
    const all = [{ order: -1, d: base, c: undefined as PatchMod | undefined }, ...holders.map((x) => ({ order: x.i, d: x.d!, c: x.c as PatchMod | undefined }))]
      .sort((a, b) => (fileName(a.d.file) < fileName(b.d.file) ? -1 : fileName(a.d.file) > fileName(b.d.file) ? 1 : a.order - b.order));
    // a file a later mod ships at the same path is replaced as a whole: its definitions do not take part (the game's
    // own file too – a mod that replaces 00_traits.txt takes the game's version of it out)
    const isLive = (order: number, file: string) => (owner.get(file) ?? -1) <= order;
    const live = all.filter((e) => isLive(e.order, e.d.file));
    const pool = live.length ? live : all;
    const win = base.rule === "fios" ? pool[0] : pool[pool.length - 1];
    const winLabel = win.c?.label ?? "the game";
    // What is no change to merge – a definition the load order overrides anyway and that
    // - is a placeholder (2026-11-20: Gigastructures' "# Irony this is a placeholder file please ignore it" –
    //   waystation_megastructure = { entity = "" } in a file read first; merged with Undercoat's ai_weight it emptied the
    //   waystation: no placement rules, no one-per-system block, seven waystations in one system),
    // - never wins even with its mod alone (deadAlone),
    // - sits in a file a later mod replaces on purpose (replacedCopies).
    const changers = allChangers.filter((x) => !(x.d !== win.d && (isPlaceholder(x.d!.node, base.node) || deadAlone(x.c.index, x.d!, base) || replaced(x.i, x.d!.file) !== "")));
    if (!changers.length) continue;
    const versionsText = () => ({ game: textOf(base.node), mods: changers.map((x) => ({ id: x.c.id, label: x.c.label, text: textOf(x.d!.node) })) });
    // what the load order's winner is for the checks: its version brought to the current game (an unchanged copy of an
    // older game version counts as the game's object – replacing it with the current one takes nothing away)
    const winNode = versions.find((x) => x.d === win.d)?.cur.node ?? win.d.node;
    let node: Node | undefined;
    let r: PatchResult;
    let took = changers; // the versions the written object comes from
    if (changers.length < 2 || new Set(changers.map((x) => (x.cur.node ? canonical(x.cur.node.value) : `conflict:${x.i}`))).size < 2) {
      // One change only (one mod, or several that say the same). There is nothing to combine – but when the game does
      // not use it, because an unchanged copy of the object is read later (review 2026-11-20: Better Performance ships
      // vanilla megastructures and events unchanged in files read last and first; Gigastructures' and Undercoat's changes
      // to them were lost), the change is put back. The same for a copy lost to an independent copy of the same game
      // file (options.samePath).
      const only = changers[changers.length - 1];
      if (changers.some((x) => x.d === win.d) || allChangers.some((x) => x.d === win.d) || !only.cur.node) continue;
      // a patch, an add-on or another version of the mod that carries the game's object unchanged may reset it on purpose
      if (win.c && changers.some((x) => purpose(win.c!, x.c))) continue;
      const read = changers.filter((x) => isLive(x.i, x.d!.file));
      if (!read.length && !options.samePath) continue;
      if (excluded[key] || choices[key] === "order") continue;
      r = { key, folder, id, mods: changers.map((x) => x.c.label), modIds: changers.map((x) => x.c.id), outcome: "restored", rule: base.rule, winner: win.c?.id ?? "game" };
      results.push(r);
      // its own design may leave statements out (it was in effect like this with its mod alone); what it refers to must exist
      const problems = checkMerged(only.cur.node, base.node, base.node, [only.cur.node], known, names, folder).filter((p) => !p.startsWith("drops "));
      if (problems.length) { r.outcome = "held back by a check"; r.detail = problems.join("; "); r.versions = versionsText(); continue; }
      r.detail = read.length
        ? `${winLabel} has an unchanged copy of it that is read ${base.rule === "fios" ? "first" : "later"} – ${only.c.label}'s change is put back`
        : `${mods[owner.get(only.d!.file)!].label} replaces ${only.d!.file} with a copy that does not change it – ${only.c.label}'s change is put back`;
      node = only.cur.node;
    } else {
      r = { key, folder, id, mods: changers.map((x) => x.c.label), modIds: changers.map((x) => x.c.id), outcome: "conflict", rule: base.rule, winner: win.c?.id ?? "game" };
      results.push(r);
      const ids = changers.map((x) => x.c.id);
      const patch = changers.find((x) => x.c.isPatch);
      const addOn = ids.flatMap((a) => ids.filter((b) => meant.has(`${a}|${b}`)).map((b) => [a, b]))[0];
      let set = changers;
      let note = "";
      if (patch || addOn) {
        // Objects a compatibility patch or an add-on overrides on purpose are theirs: never merged while the game uses
        // their version (or the version of a mod they override). When a third mod's version wins by load order instead,
        // their work is lost in the game (review 2026-11-20: Ancient Empire's "~~~" file is read after the MLD + Vassals
        // Expanded patch – 16 agreement terms). Then the winner's version is combined with theirs; the mods they override
        // on purpose do not take part again – the overriding version stands for them.
        const purposeful = new Set([...changers.filter((x) => x.c.isPatch).map((x) => x.c.id), ...ids.filter((a) => ids.some((b) => meant.has(`${a}|${b}`)))]);
        const superseded = new Set(ids.filter((b) => ids.some((a) => a !== b && meant.has(`${a}|${b}`) && !meant.has(`${b}|${a}`))));
        const third = !!win.c && ids.includes(win.c.id) && !purposeful.has(win.c.id) && !superseded.has(win.c.id);
        if (!third || choices[key] === "order") {
          if (patch) { r.outcome = "left to patch"; r.detail = patch.c.label; }
          else { r.outcome = "left to add-on"; r.detail = `${mods.find((m) => m.id === addOn[0])?.label} overrides ${mods.find((m) => m.id === addOn[1])?.label} on purpose`; }
          continue;
        }
        set = changers.filter((x) => !superseded.has(x.c.id));
        const theirs = changers.filter((x) => purposeful.has(x.c.id) && !superseded.has(x.c.id)).map((x) => x.c.label).join(", ");
        note = `${winLabel} wins by load order over ${theirs} – combined with it`;
      }
      const off = set.find((x) => switchesOff(x.d!.node, base.node));
      if (off && !choices[key]) { r.outcome = "left to load order"; r.detail = `${off.c.label} switches it off – not mixed with other versions`; continue; }
      const setIds = set.map((x) => x.c.id);
      if (setIds.some((a) => setIds.some((b) => related.has(`${a}|${b}`)))) { r.outcome = "two versions of one mod"; continue; }
      const apart = setIds.flatMap((a) => setIds.filter((b) => options.apart?.has(`${a}|${b}`)).map((b) => [a, b]))[0];
      if (apart && !choices[key]) {
        const n = options.clashes?.get(`${apart[0]}|${apart[1]}`);
        r.outcome = "left to load order";
        r.detail = `${mods.find((m) => m.id === apart[0])?.label} and ${mods.find((m) => m.id === apart[1])?.label} ${n ? `contradict each other in ${n} objects (probably alternatives)` : "do not work together (catalog)"} – not mixed`;
        r.versions = versionsText();
        continue;
      }
      if (excluded[key]) { r.outcome = "broke in a launch test"; r.detail = excluded[key]; continue; }
      const choice = choices[key];
      if (choice === "order") { r.outcome = "left to load order"; continue; }
      const picked = choice ? changers.find((x) => x.c.id === choice) : undefined;
      if (picked) {
        node = picked.cur.node ?? picked.d!.node;
        r.outcome = "chosen"; r.detail = picked.c.label;
        took = [picked];
      } else {
        // an outdated copy the mod changed (it cannot be brought to the current game here) is left out: the others are
        // merged on the current game's object – without the patch the game might use that old copy
        const usable = set.filter((x) => x.cur.node);
        const stuck = set.filter((x) => !x.cur.node);
        type Try = { node?: Node; conflicts?: string[]; problems?: string[]; decided?: string[]; preferred?: string };
        // contradictions are decided for the load order's winner (or the last mod in the playset's order) – what the game
        // would use anyway for those parts – and the rest of the changes are still combined; the player may override
        const attempt = (group: typeof usable): Try => {
          const pi = group.findIndex((x) => x.c.id === win.c?.id);
          const prefer = pi >= 0 ? pi : group.length - 1;
          const m = group.length === 1 ? { node: group[0].cur.node!, conflicts: [] as string[] } as ReturnType<typeof mergeObject> : mergeObject(base.node, group.map((x) => x.cur.node!), prefer);
          if (!m.node) return { conflicts: m.conflicts };
          const fixed = group.length === 1 ? m.node : dedupe(m.node, base.node);
          const problems = checkMerged(fixed, base.node, winNode, group.map((x) => x.cur.node!), known, names, folder);
          return problems.length ? { problems } : { node: fixed, decided: m.decided, preferred: group[prefer].c.label };
        };
        if (!usable.length) { r.outcome = "conflict"; r.detail = `${stuck.map((x) => x.c.label).join(", ")}: ${stuck[0].cur.conflicts!.join(", ")}`; r.versions = versionsText(); continue; }
        // The patch never takes away what the load order's winner changed: the game uses its version today, and a merge
        // without it would put another mod's version (or the game's) in its place. When the winner cannot take part –
        // an outdated copy it changed, or the merge only passes the checks without it – the load order stays as it is.
        const winnerChanges = set.some((x) => x.c.id === win.c?.id);
        if (stuck.some((x) => x.c.id === win.c?.id)) {
          r.outcome = "left to load order"; r.detail = `${win.c!.label} wins by load order with an outdated copy it changed – its version is kept`; r.versions = versionsText(); continue;
        }
        let t = attempt(usable);
        let without = stuck;
        if (t.conflicts) { r.outcome = "conflict"; r.detail = t.conflicts.join(", "); r.contradictions = t.conflicts; r.versions = versionsText(); continue; }
        if (t.problems) {
          // Fall back step by step: the merge without the fewest of the changes that passes the checks (the load order's
          // winner is never left out). One mod at a time was not enough (review 2026-11-20: six districts where one mod
          // drops planet_modifier and another zone_slots were held back, and with them every other mod's change).
          const first = t.problems;
          const others = usable.filter((x) => !(winnerChanges && x.c.id === win.c?.id));
          search: for (let size = 1; size <= (others.length <= 8 ? others.length : 2); size++) for (const leave of combinations(others, size)) {
            const rest = usable.filter((x) => !leave.includes(x));
            if (!rest.length) continue;
            const u = attempt(rest);
            if (u.node) { t = u; without = [...stuck, ...leave]; break search; }
          }
          if (!t.node) { r.outcome = "held back by a check"; r.detail = first.join("; "); r.versions = versionsText(); continue; }
          r.detail = `without ${without.map((x) => x.c.label).join(", ")}: ${first.join("; ")}`;
        } else if (stuck.length) r.detail = `without ${stuck.map((x) => x.c.label).join(", ")} (an outdated copy it changed)`;
        if (note) r.detail = [note, r.detail].filter(Boolean).join("; ");
        if (t.decided?.length) r.contradictions = t.decided;
        if (t.decided?.length) r.detail = [r.detail, `where they contradict each other (${t.decided.slice(0, 3).join(", ")}) ${t.preferred}'s version is kept`].filter(Boolean).join("; ");
        if (without.length || t.decided?.length) r.versions = versionsText(); // decided automatically – the player may still pick a version
        node = t.node!;
        took = set.filter((x) => !without.includes(x));
        if (without.length) r.without = without.map((x) => x.c.label);
        r.rebased = changers.filter((x) => x.cur.rebased).map((x) => x.c.label);
        if (canonical(win.d.node.value) === canonical(node.value)) { r.outcome = "already the result"; continue; }
        r.outcome = "merged";
      }
    }
    // @variables the object uses that only the files it came from define: copied along (they must agree)
    const sources = [base, ...took.map((x) => x.d!)];
    const text = serialize([node]);
    // inside "@[ a * 2 ]" variables are written without their @
    const inCalc = (text.match(/@\[[^\]]*\]/g) ?? []).flatMap((c) => c.match(/[A-Za-z_]\w*/g) ?? []).map((v) => `@${v}`).filter((v) => sources.some((d) => d.locals.has(v)));
    const used = [...new Set([...(text.match(/@[A-Za-z_]\w*/g) ?? []), ...inCalc])].filter((v) => !globals.has(v));
    const locals = new Map<string, string>(), clash: string[] = [];
    for (const v of used) {
      const vals = new Set(sources.map((d) => d.locals.get(v)).filter((x): x is string => x !== undefined));
      if (vals.size > 1) clash.push(v); else if (vals.size === 1) locals.set(v, [...vals][0]);
    }
    if (clash.length) {
      r.outcome = "conflict"; r.detail = `local variables defined differently in the files it comes from: ${clash.join(", ")}`;
      r.versions = versionsText();
      continue;
    }
    r.node = node; r.locals = locals;
  }
  return results;
}

// --- writing
const bytes = (s: string) => Buffer.from(s, "utf8");
/** A file name read after (lios) or before (fios) every file name in that folder, or undefined if none is possible. */
function patchFileName(names: string[], rule: string): string | undefined {
  // ASCII first; past mods that start their names with non-ASCII characters (Ancient Empire "���_",
  // Better Performance "伞") only with U+FFFD, which sorts after them by bytes and by code points alike – how the
  // game sorts non-ASCII names is not documented
  const prefixes = rule === "fios" ? ["!"] : ["~", "�"];
  for (const p of prefixes) for (let k = 3; k < 12; k++) {
    const n = p.repeat(k) + "_app_merge_patch.txt";
    if (names.every((x) => (rule === "fios" ? Buffer.compare(bytes(n), bytes(x)) < 0 : Buffer.compare(bytes(n), bytes(x)) > 0))) return n;
  }
  return undefined;
}

export interface PatchFiles { files: { path: string; text: string }[]; descriptor: string; reparsed: number; parseErrors: number }
/**
 * The patch mod's files for the merged and chosen objects (results get `at`; unplaceable ones change their outcome).
 * `gameCompat`: the game's major.minor the patch is made for ("4.6") – its descriptor declares it (until 2026-12-06 it
 * said "v4.5.*" always, so on 4.6 the launcher marked the app's own patch as made for an older game).
 */
export function writeMergePatch(results: PatchResult[], indexes: ModIndex[], playsetName: string, gameCompat?: string): PatchFiles {
  const names = new Map<string, Set<string>>();
  for (const i of indexes) for (const [d, s] of i.names) { const t = names.get(d) ?? names.set(d, new Set()).get(d)!; for (const n of s) t.add(n); }
  const byFile = new Map<string, PatchResult[]>();
  const fileLocals = new Map<string, Map<string, string>>();
  for (const r of results.filter((x) => x.node && (x.outcome === "merged" || x.outcome === "chosen" || x.outcome === "restored"))) {
    const dir = r.folder;
    const name = patchFileName([...(names.get(dir) ?? [])], r.rule!);
    if (!name) { r.outcome = "no winning file name"; r.detail = `every name in ${dir} is read ${r.rule === "fios" ? "earlier" : "later"}`; continue; }
    const path = `${dir}/${name}`;
    const fl = fileLocals.get(path) ?? fileLocals.set(path, new Map()).get(path)!;
    const clash = [...r.locals!].filter(([k, v]) => fl.has(k) && fl.get(k) !== v).map(([k]) => k);
    if (clash.length) { r.outcome = "conflict"; r.detail = `needs local variables another merged object of ${path} defines differently: ${clash.join(", ")}`; continue; }
    for (const [k, v] of r.locals!) fl.set(k, v);
    (byFile.get(path) ?? byFile.set(path, []).get(path)!).push(r);
  }
  const files: { path: string; text: string }[] = [];
  // comments in plain ASCII, the file in UTF-8 without BOM: the game rejects script files with one
  const ascii = (s: string) => s.replace(/[^\x20-\x7E]/g, "?").trim();
  for (const [path, rs] of byFile) {
    const head = `# Generated by Stellaris Lewd Playset Builder (merge patch for "${ascii(playsetName)}"): game objects several mods change,\n# their changes combined against the game's version. Do not edit by hand - regenerate.\n\n`;
    const ns = path.startsWith("events/") ? [...new Set(rs.filter((r) => r.id.includes(".")).map((r) => r.id.slice(0, r.id.lastIndexOf("."))))].map((n) => `namespace = ${n}\n`).join("") + "\n" : "";
    const vars = [...(fileLocals.get(path) ?? [])].map(([k, v]) => `${k} = ${v}\n`).join("");
    let text = head + ns + (vars ? `# local variables of the files the objects come from\n${vars}\n` : "");
    for (const r of rs) {
      text += `# ${r.id}: ${ascii(r.outcome === "chosen" ? `${r.detail} (chosen)` : r.mods.join(" + "))}\n`;
      const from = text.split("\n").length;
      text += serialize([r.node!]) + "\n";
      r.at = { file: path, from, to: text.split("\n").length - 2 };
    }
    files.push({ path, text });
  }
  // check: the written files parse again and give the same objects
  let reparsed = 0, parseErrors = 0;
  for (const f of files) {
    const p = parse(f.text);
    parseErrors += p.errors.length;
    const defs = new Map(definitions(p.nodes).map((d) => [d.id.replace(/^event:/, ""), d.node]));
    for (const r of byFile.get(f.path)!) if (defs.has(r.id) && canonical(defs.get(r.id)!.value) === canonical(r.node!.value)) reparsed++;
  }
  const descriptor = `version="0.1"\ntags={\n\t"Fixes"\n}\nname="App Merge Patch (${playsetName.replace(/"/g, "'")})"\nsupported_version="${gameCompat ? `v${gameCompat}.*` : "*"}"\n`;
  return { files, descriptor, reparsed, parseErrors };
}

/** Intended overrides and versions of one mod, from the catalog's relations (for PatchOptions). */
export function catalogRelations(mods: { id: string; relations: { type: string; target: string | string[] }[]; verdict?: { use?: string } }[]): { meant: Set<string>; related: Set<string>; apart: Set<string>; together: Set<string> } {
  const meant = new Set<string>(), related = new Set<string>(), apart = new Set<string>(), together = new Set<string>();
  for (const m of mods) {
    for (const r of m.relations) for (const t of [r.target].flat()) {
      if (["requires", "patches", "loadAfter"].includes(r.type)) meant.add(`${m.id}|${t}`);
      if (r.type === "loadBefore") meant.add(`${t}|${m.id}`);
      if (["continues", "includes", "alternative"].includes(r.type)) { related.add(`${m.id}|${t}`); related.add(`${t}|${m.id}`); }
      if (r.type === "conflicts") { apart.add(`${m.id}|${t}`); apart.add(`${t}|${m.id}`); }
      if (r.type === "compatible") { together.add(`${m.id}|${t}`); together.add(`${t}|${m.id}`); }
    }
    if (m.verdict?.use) { related.add(`${m.id}|${m.verdict.use}`); related.add(`${m.verdict.use}|${m.id}`); }
  }
  return { meant, related, apart, together };
}

export const OUTCOMES: Outcome[] = ["merged", "chosen", "restored", "already the result", "conflict", "held back by a check", "left to load order", "broke in a launch test", "left to patch", "left to add-on", "two versions of one mod", "no winning file name"];
