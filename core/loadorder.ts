/**
 * How the game resolves duplicates – the rules from curator/data/override-rules.json (researched 2026-11-16 from the
 * Stellaris wiki "Modding" page, dev diaries, and Irony Mod Manager's source; see that file for sources and
 * confidence).
 *
 * 1. Same relative path (folder + file name): the whole file is replaced, the mod loaded later (lower in the playset) wins.
 * 2. All other files of a folder – game and all mods together – are read in ASCII order of their FILE NAME
 *    (case-sensitive, byte order: "!" < "0-9" < "A-Z" < "_" < "a-z" < "~"); the playset order only breaks ties.
 * 3. A key defined twice: per folder "lios" (the one read last wins), "fios" (the first wins), "merge" (lists are
 *    appended), "per-key" (defines: each key on its own), "duplicate-error" (both kept or only whole-file overrides
 *    work), "unknown".
 */
export type ObjectRule = "lios" | "fios" | "merge" | "per-key" | "duplicate-error" | "unknown";

export interface OverrideRule {
  /** A folder ("common/on_actions"), a pattern ("interface/*.gui", "common/*", "**\/*") or several folders joined by ", ". */
  path: string;
  objects: ObjectRule;
  wholeFile: "replace" | "unknown";
  notes?: string;
  sources?: string[];
  confidence: "high" | "medium" | "low";
}

function matches(pattern: string, rel: string): number {
  // returns a specificity score (0 = no match)
  const folder = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  if (pattern === "**/*") return 1;
  if (pattern.endsWith("/*") && !pattern.includes("*.")) {
    const base = pattern.slice(0, -2);
    return folder === base || folder.startsWith(base + "/") ? 10 + base.length : 0;
  }
  const star = pattern.match(/^(.*)\/\*(\.\w+)/); // "interface/*.gui (guiTypes)" → folder interface, extension .gui
  if (star) {
    const [, base, ext] = star;
    return (folder === base || folder.startsWith(base + "/")) && rel.endsWith(ext) ? 100 + base.length : 0;
  }
  const base = pattern.replace(/\s*\(.*\)$/, "");
  if (base.includes("*")) {
    // "localisation/*/replace": "*" stands for one folder name
    const re = new RegExp("^" + base.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+") + "(/|$)");
    return re.test(folder) ? 100 + base.length : 0;
  }
  return folder === base || folder.startsWith(base + "/") ? 100 + base.length : 0;
}

/** The rule for a file at `rel` (relative to the game or mod root): the most specific matching entry. */
export function ruleFor(rel: string, rules: OverrideRule[]): OverrideRule | undefined {
  let best: OverrideRule | undefined, score = 0;
  for (const r of rules)
    // explanations in brackets ("common/* (default …)", "localisation (normal folders, incl. …)") are not part of the path
    for (const p of r.path.replace(/\s*\([^)]*\)/g, "").split(/,\s*/)) {
      const s = matches(p.trim(), rel);
      if (s > score) { score = s; best = r; }
    }
  return best;
}

const fileName = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);
/** ASCII (ordinal, case-sensitive) order of file names, as the game reads the files of a folder. */
export function compareLoadOrder(a: string, b: string): number {
  const x = fileName(a), y = fileName(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Paths sorted folder by folder, inside a folder by file name in ASCII order (see compareLoadOrder). */
export function sortForLoad(rels: string[]): string[] {
  const folder = (r: string) => (r.includes("/") ? r.slice(0, r.lastIndexOf("/")) : "");
  return [...rels].sort((a, b) => {
    const fa = folder(a), fb = folder(b);
    return fa < fb ? -1 : fa > fb ? 1 : compareLoadOrder(a, b);
  });
}

/**
 * Which of several definitions of the same key the game uses, given them in load order (see compareLoadOrder; for
 * the same file name, playset order). "merge", "per-key", "duplicate-error" and "unknown" are answered like "lios"
 * (the last one) – callers that care check the rule themselves.
 */
export function winnerIndex(count: number, rule: ObjectRule): number {
  return rule === "fios" ? 0 : count - 1;
}

/** An overlap group as in the catalog (catalog/schema.ts OverlapGroup), repeated here so core stays dependency-free. */
export interface OverlapGroupLike { kind: "file" | "object"; folder: string; rule: string; a?: string; b?: string; count: number; examples: string[] }

export interface ResolvedGroup extends OverlapGroupLike {
  /** "a" or "b": whose version the game uses; undefined when the rule does not say (duplicate-error, unknown). */
  winner?: "a" | "b";
  /** Why: "loaded later", "file name read later", "file name read first", … */
  why: string;
}

/**
 * Applies a playset's order to one overlap: `aFirst` = mod a is earlier in the playset than mod b.
 * Whole files: the later mod wins. Objects: the game reads the files of a folder in ASCII order of their names (same
 * name: playset order); "lios"/"per-key" → the one read last wins, "fios" → the one read first wins.
 */
export function resolveOverlap(groups: OverlapGroupLike[], aFirst: boolean): ResolvedGroup[] {
  return groups.map((g) => {
    if (g.kind === "file") return { ...g, winner: aFirst ? "b" : "a", why: "loaded later replaces the whole file" };
    const c = compareLoadOrder(g.a ?? "", g.b ?? "");
    const aRead = c < 0 ? true : c > 0 ? false : aFirst; // is a's definition read first?
    const sameName = c === 0;
    if (g.rule === "fios") return { ...g, winner: aRead ? "a" : "b", why: sameName ? "loaded earlier (first read wins here)" : "its file name is read first (first read wins here)" };
    if (g.rule === "lios" || g.rule === "per-key") return { ...g, winner: aRead ? "b" : "a", why: sameName ? "loaded later (last read wins here)" : "its file name is read later (last read wins here)" };
    return { ...g, why: g.rule === "duplicate-error" ? "defined twice – the game may keep both or report an error" : "the game's rule for this folder is not known" };
  });
}
