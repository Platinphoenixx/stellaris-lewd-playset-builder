/**
 * Repairs for names the game renamed or replaced 1:1 (Stellaris 4.0 → 4.6), and name lists 4.6 no longer reads because
 * of their BOM, applied to a mod's script files as text:
 * the fixed copy of a file replaces the mod's file at the same path (whole file, loaded later), so only files whose
 * playset owner is that mod may be fixed (see the app's merge patch). Only replacements with a documented 1:1 meaning
 * are here (game script documentation, patch notes); mechanics that changed (pop groups, unemployment, colony scope of
 * on_actions, slave categories) are not touched. Reads files with node:fs: curator and app main process only.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface FixRule {
  id: string;
  /** What changed in the game and where the replacement comes from. */
  why: string;
  apply(text: string, rel: string): { text: string; count: number };
  /** A rule that takes the UTF-8 BOM off files it names (the text stays as it is). */
  dropsBom?(rel: string): boolean;
  /** Only for a game that has the new name (a rename towards 4.6 would break a 4.5 game): judged by the game's files. */
  forGame?(gameDir: string): boolean;
}

/** Whether a game folder's files of a folder match a pattern (cached per game folder). */
const gameCache = new Map<string, boolean>();
function gameUses(gameDir: string, folder: string, re: RegExp): boolean {
  const key = `${gameDir}|${folder}|${re.source}`;
  if (gameCache.has(key)) return gameCache.get(key)!;
  const dir = join(gameDir, folder);
  const hit = existsSync(dir) && readdirSync(dir).some((f) => /\.txt$/i.test(f) && re.test(readFileSync(join(dir, f), "utf8")));
  gameCache.set(key, hit);
  return hit;
}

/** Renames a key only where it stands directly inside a top-level object (depth 1) – e.g. a zone's own `include`. */
function renameTopKeys(text: string, map: Record<string, string>): { text: string; count: number } {
  let depth = 0, count = 0, out = "", i = 0, inStr = false, inComment = false;
  const keys = Object.keys(map);
  const ident = /[\w.:@$]+/y, eq = /\s*=/y;
  while (i < text.length) {
    const c = text[i];
    if (inComment) { if (c === "\n") inComment = false; out += c; i++; continue; }
    if (inStr) { if (c === "\\") { out += c + (text[i + 1] ?? ""); i += 2; continue; } if (c === '"') inStr = false; out += c; i++; continue; }
    if (c === "#") { inComment = true; out += c; i++; continue; }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    if (depth === 1 && /[A-Za-z_]/.test(c) && !/[\w@.:$]/.test(text[i - 1] ?? "")) {
      ident.lastIndex = i;
      const m = ident.exec(text)![0];
      eq.lastIndex = i + m.length;
      if (keys.includes(m) && eq.test(text)) { out += map[m]; count++; i += m.length; continue; }
      out += m; i += m.length; continue;
    }
    out += c; i++;
  }
  return { text: out, count };
}

const word = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Replaces whole words (not inside other identifiers). */
function renameWords(text: string, map: Record<string, string>): { text: string; count: number } {
  let count = 0;
  const re = new RegExp(`(?<![\\w@.:])(${Object.keys(map).map(word).join("|")})(?![\\w])`, "g");
  return { text: text.replace(re, (m) => { count++; return map[m]; }), count };
}

const DLC_BASE: Record<string, boolean> = { has_utopia: true, has_synthetic_dawn: true, has_humanoids: true, has_not_humanoids: false };
const UNCAPPED = ["farming", "generator", "mining", "hollow_mountains", "orchard_forests", "photosynthesis_fields"];

/** A name list file (common/name_lists/…), the files 4.6 no longer reads when they start with a BOM. */
const isNameList = (rel: string) => /^common\/name_lists\/[^/]+\.txt$/i.test(rel);
export const NAME_LIST_BOM = "name-list-bom";

export const FIX_RULES: FixRule[] = [
  {
    id: "dlc-into-base",
    why: "4.3: Utopia, Synthetic Dawn and Humanoids became base game; the game removed its scripted triggers has_utopia, has_synthetic_dawn, has_humanoids (has_not_humanoids) – they are always true (false).",
    apply(text) {
      let count = 0;
      const re = new RegExp(`(?<![\\w@.:])(${Object.keys(DLC_BASE).join("|")})(\\s*=\\s*)(yes|no)\\b`, "g");
      const out = text.replace(re, (_m, k: string, eq: string, v: string) => { count++; return `always${eq}${(v === "yes") === DLC_BASE[k] ? "yes" : "no"}`; });
      return { text: out, count };
    },
  },
  {
    id: "defense-upkeep-variables",
    why: "4.5.2: the starbase shield upkeep variables were renamed @shield_<size>_t<N>_upkeep_* → @defense_<size>_t<N>_upkeep_* (patch notes, game scripted_variables).",
    apply(text) {
      // a file that defines these variables itself keeps them (renaming the definitions collides with the game's own
      // @defense_* and leaves other mods' references without a definition – launch test 2026-11-17)
      if (/^\s*@shield_[sml]_t\d+_upkeep_(energy|alloys)\s*=/m.test(text)) return { text, count: 0 };
      let count = 0;
      return { text: text.replace(/@shield_([sml])_t(\d+)_upkeep_(energy|alloys)\b/g, (_m, s, n, r) => { count++; return `@defense_${s}_t${n}_upkeep_${r}`; }), count };
    },
  },
  {
    id: "system-colony-iterators",
    why: "4.4: any/count/every/random/ordered_system_colony became *_system_planet_colony (game script documentation 4.5.4).",
    apply(text) {
      return renameWords(text, Object.fromEntries(["any", "count", "every", "random", "ordered"].map((p) => [`${p}_system_colony`, `${p}_system_planet_colony`])));
    },
  },
  {
    id: "uncapped-districts",
    why: "4.1: the separate uncapped district types were folded into their base district (references only; definitions are left alone).",
    apply(text, rel) {
      // references in script only: not the definitions, and not sprite or picture names (interface files, "….dds")
      if (rel.startsWith("common/districts/") || /\.(gui|gfx)$/i.test(rel)) return { text, count: 0 };
      let count = 0;
      const re = new RegExp(`(?<![\\w@.:/"])district_(${UNCAPPED.join("|")})_uncapped(?![\\w.])`, "g");
      return { text: text.replace(re, (_m, d: string) => { count++; return `district_${d}`; }), count };
    },
  },
  {
    id: "create-pop-group",
    why: "4.0: create_pop was removed; create_pop_group takes the same species, size, random and growth_category (ethos only as random or { ethic = … }).",
    apply(text) {
      let count = 0, out = "", i = 0;
      const re = /(?<![\w@.:])create_pop(\s*=\s*\{)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        // the block's end, and whether its ethos is a country target (create_pop_group cannot take that)
        let depth = 0, j = m.index + m[0].length - 1;
        for (; j < text.length; j++) { if (text[j] === "{") depth++; else if (text[j] === "}" && --depth === 0) break; }
        const block = text.slice(m.index, j + 1);
        const ethos = block.match(/\bethos\s*=\s*([^\s{}]+)/)?.[1];
        if (ethos && ethos !== "random") continue;
        out += text.slice(i, m.index) + "create_pop_group" + m[1];
        i = m.index + m[0].length;
        count++;
      }
      return { text: out + text.slice(i), count };
    },
  },
  {
    id: "holding-building-slots",
    why: "4.5: the holding max-building modifiers were renamed (planet_max_branch_office_buildings_add → branch_office_target_max_buildings_add, planet_max_subject_holding_buildings_add → subject_holding_target_max_buildings_add).",
    apply(text) {
      return renameWords(text, { planet_max_branch_office_buildings_add: "branch_office_target_max_buildings_add", planet_max_subject_holding_buildings_add: "subject_holding_target_max_buildings_add" });
    },
  },
  {
    id: "governor-skill-modifiers",
    why: "4.6: the governor skill modifiers were renamed skill_<class>[_background]_planet_governor → skill_<class>[_background]_colony_governor (patch notes 4.6.0); a leader class whose modifier keeps the old name gets no governor skill effect.",
    forGame: (g) => gameUses(g, "common/static_modifiers", /^skill_official_colony_governor\s*=/m),
    apply(text) {
      let count = 0;
      const out = text.replace(/(?<![\w@.:$])(skill_\w+?)_planet_governor(?![\w])/g, (_m, pre: string) => { count++; return `${pre}_colony_governor`; });
      return { text: out, count };
    },
  },
  {
    id: "zone-buildings",
    why: "4.6: a zone (district specialization) names its buildings with included_buildings / excluded_buildings instead of include / exclude (patch notes 4.6.0); with the old keys the zone has no buildings.",
    forGame: (g) => gameUses(g, "common/zones", /^\s*included_buildings\s*=/m),
    apply(text, rel) {
      if (!/^common\/zones\//i.test(rel)) return { text, count: 0 };
      return renameTopKeys(text, { include: "included_buildings", exclude: "excluded_buildings" });
    },
  },
  {
    id: "megacorp-trigger",
    why: "4.6: the scripted triggers has_megacorp / has_not_megacorp were renamed has_megacorp_dlc / has_not_megacorp_dlc (same content: host_has_dlc = \"Megacorp\").",
    forGame: (g) => gameUses(g, "common/scripted_triggers", /^has_megacorp_dlc\s*=/m),
    apply(text, rel) {
      // a mod's own definition of the old trigger is left alone (references to it still find it)
      if (/^common\/scripted_triggers\//i.test(rel) && /^\s*has_(not_)?megacorp\s*=\s*\{/m.test(text)) return { text, count: 0 };
      return renameWords(text, { has_megacorp: "has_megacorp_dlc", has_not_megacorp: "has_not_megacorp_dlc" });
    },
  },
  {
    id: "war-entered-on-action",
    why: "4.6: the on action on_entering_war was renamed on_war_entered (the game's own events moved with it); events hooked to the old name no longer fire.",
    forGame: (g) => gameUses(g, "common/on_actions", /^on_war_entered\s*=/m),
    apply(text) { return renameWords(text, { on_entering_war: "on_war_entered" }); },
  },
  {
    id: NAME_LIST_BOM,
    why: "4.6: the game no longer reads name lists saved with a UTF-8 BOM (\"verify encoding is UTF8 (no BOM)\" – the species get no names from them); the same file without the BOM. Only for a game whose own name lists have none.",
    apply(text) { return { text, count: 0 }; },
    dropsBom: isNameList,
  },
];

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
/** Whether the bytes are valid UTF-8 (a file in another encoding needs more than its BOM taken off). */
function isUtf8(raw: Buffer): boolean { try { strictUtf8.decode(raw); return true; } catch { return false; } }

export interface FixedFile { path: string; text: string; applied: Record<string, number> }

/** The fixed copies of a mod's script files that need a repair (only those), with what was changed. */
export function fixMod(dir: string, onlyPaths?: Set<string>, rules: FixRule[] = FIX_RULES): FixedFile[] {
  const out: FixedFile[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(txt|gui|gfx)$/i.test(e.name)) continue;
      const rel = relative(dir, p).replace(/\\/g, "/");
      if (onlyPaths && !onlyPaths.has(rel)) continue;
      const raw = readFileSync(p);
      const bom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
      let text = raw.toString("utf8").slice(bom ? 1 : 0);
      const applied: Record<string, number> = {};
      for (const r of rules) { const x = r.apply(text, rel); if (x.count) { applied[r.id] = x.count; text = x.text; } }
      // a BOM the game no longer accepts is taken off – only when the rest is valid UTF-8, so nothing else changes
      let keepBom = bom;
      const dropper = bom ? rules.find((r) => r.dropsBom?.(rel)) : undefined;
      if (dropper && isUtf8(raw)) { applied[dropper.id] = 1; keepBom = false; }
      // written back as it came otherwise (a BOM where the mod had one: localisation needs it, scripts must not have one)
      if (Object.keys(applied).length) out.push({ path: rel, text: (keepBom ? "﻿" : "") + text, applied });
    }
  };
  for (const top of ["common", "events", "interface", "gfx"]) if (existsSync(join(dir, top))) walk(join(dir, top));
  return out;
}

/** Script files of a mod folder (relative paths) – the ones a repair may replace. */
export function scriptFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(txt|gui|gfx)$/i.test(e.name)) out.push(relative(dir, p).replace(/\\/g, "/")); } };
  for (const top of ["common", "events", "interface", "gfx"]) if (existsSync(join(dir, top))) walk(join(dir, top));
  return out;
}

/**
 * The repairs for a playset (mod folders in load order): per mod the fixed copies of the files the game really uses –
 * the last mod in the order that ships a path owns it – so a fixed copy in the patch replaces exactly that file.
 */
export function playsetRepairs(dirs: string[], rules: FixRule[] = playsetRules(dirs)): FixedFile[][] {
  const owner = new Map<string, number>();
  dirs.forEach((d, i) => { for (const rel of scriptFiles(d)) owner.set(rel, i); });
  return dirs.map((d, i) => fixMod(d, new Set([...owner].filter(([, o]) => o === i).map(([r]) => r)), rules));
}

/**
 * The repair rules that fit a playset: a rename is only right while nothing in the playset still defines the old name.
 * A mod that brings the uncapped districts back (district_farming_uncapped = { … } in common/districts) keeps them
 * alive – then references to them stay as they are.
 */
export function playsetRules(dirs: string[], gameDir?: string): FixRule[] {
  const definesUncapped = dirs.some((d) => {
    const folder = join(d, "common", "districts");
    if (!existsSync(folder)) return false;
    return readdirSync(folder).some((f) => /\.txt$/i.test(f) && new RegExp(`^\\s*district_(${UNCAPPED.join("|")})_uncapped\\s*=`, "m").test(readFileSync(join(folder, f), "utf8")));
  });
  const bomOff = !!gameDir && gameRejectsNameListBom(gameDir);
  const definesMegacorp = dirs.some((d) => {
    const folder = join(d, "common", "scripted_triggers");
    return existsSync(folder) && readdirSync(folder).some((f) => /\.txt$/i.test(f) && /^\s*has_(not_)?megacorp\s*=\s*\{/m.test(readFileSync(join(folder, f), "utf8")));
  });
  return FIX_RULES.filter((r) => !(definesUncapped && r.id === "uncapped-districts") && !(definesMegacorp && r.id === "megacorp-trigger")
    && (r.id !== NAME_LIST_BOM || bomOff) && (!r.forGame || (!!gameDir && r.forGame(gameDir))));
}

/**
 * Whether the game reads only name lists without a BOM: 4.6 took the BOM off all its own name lists and rejects files
 * that have one; 4.5 and older shipped theirs with a BOM. Judged by the game's own files, not by its version number.
 */
export function gameRejectsNameListBom(gameDir: string): boolean {
  const folder = join(gameDir, "common", "name_lists");
  if (!existsSync(folder)) return false;
  const files = readdirSync(folder).filter((f) => /\.txt$/i.test(f));
  if (!files.length) return false;
  return files.every((f) => { const b = readFileSync(join(folder, f)).subarray(0, 3); return !(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf); });
}

/** The same repairs on a text (e.g. the merge patch's own files, built from the mods' unrepaired objects). */
export function fixText(text: string, rel: string, rules: FixRule[] = FIX_RULES): { text: string; applied: Record<string, number> } {
  const applied: Record<string, number> = {};
  for (const r of rules) { const x = r.apply(text, rel); if (x.count) { applied[r.id] = x.count; text = x.text; } }
  return { text, applied };
}
