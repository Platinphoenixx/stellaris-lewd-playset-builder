/**
 * Texts lost to a replaced localisation file. A localisation file at the same path as the game's (or another mod's)
 * replaces it as a whole; every key the replaced file had and the new copy lacks is gone, and the game shows the bare
 * key instead of the text. Found 2026-11-20 in the maintainer's game: "Now, our getscientistplural_normal have obtained
 * conclusive proof …" – Family Oriented ships its own texts in a file named scripted_loc_l_english.yml, the name of the
 * game's file with all 146 texts of its scripted words (scientists, engineers, …); Titillating Text's copy of the
 * diplomacy messages is older than the game's and lacks 251 greetings.
 *
 * A missing text is never meant (a mod that wants no text sets an empty one), so every key a replaced copy has and no
 * file the game reads defines for that language is put back, from the last copy that has it. Only keys nobody defines
 * are added – no text of any mod is changed. Reads files with node:fs: curator and app main process only.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface LostTexts {
  /** "l_english" */
  language: string;
  /** the file to write, relative to the patch mod's folder */
  path: string;
  /** the file's content (UTF-8 with BOM, as the game wants localisation files) */
  text: string;
  keys: number;
  /** which replaced files the keys come from */
  from: { file: string; of: string; replacedBy: string; keys: number }[];
}

const LINE = /^\s+([\w.\-']+):\d*\s*"(.*)"\s*(?:#.*)?$/;
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.yml$/i.test(e.name)) out.push(p);
  }
  return out;
}
/** The language a localisation file is for: its name ends in _l_<language>.yml (the game goes by that and the header). */
const languageOf = (rel: string) => rel.match(/_(l_[a-z_]+)\.yml$/i)?.[1].toLowerCase();
function keysOf(file: string): Map<string, string> {
  const keys = new Map<string, string>();
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return keys; }
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) { const m = line.match(LINE); if (m) keys.set(m[1], line.trim()); }
  return keys;
}

/**
 * The texts to put back for a playset: `copies` are the game first, then the mods in load order.
 * `fileName` names the patch's own file per language (it must not be a name any copy uses).
 */
export function lostTexts(copies: { label: string; dir: string }[], fileName = "app_merge_patch_restored"): LostTexts[] {
  // every localisation file by its path (compared without case, as the game's file system does on Windows)
  const files = copies.map((c) => {
    const m = new Map<string, string>();
    const root = join(c.dir, "localisation");
    if (existsSync(root)) for (const f of walk(root)) m.set(relative(c.dir, f).replace(/\\/g, "/").toLowerCase(), f);
    return m;
  });
  const owner = new Map<string, number>();
  files.forEach((m, i) => { for (const rel of m.keys()) owner.set(rel, i); });
  // keys the replaced copies have and the copy the game reads lacks, per language
  const candidates = new Map<string, Map<string, { line: string; file: string; of: number; by: number }>>();
  files.forEach((m, i) => {
    for (const [rel, f] of m) {
      const by = owner.get(rel)!;
      const language = languageOf(rel);
      if (by === i || !language) continue;
      const read = keysOf(files[by].get(rel)!);
      const c = candidates.get(language) ?? candidates.set(language, new Map()).get(language)!;
      for (const [key, line] of keysOf(f)) if (!read.has(key)) c.set(key, { line, file: rel, of: i, by }); // a later replaced copy overwrites an earlier one
    }
  });
  const out: LostTexts[] = [];
  for (const [language, lost] of candidates) {
    if (!lost.size) continue;
    // … that no other file the game reads defines for this language
    files.forEach((m, i) => {
      for (const [rel, f] of m) {
        if (!lost.size) return;
        if (owner.get(rel) !== i || languageOf(rel) !== language) continue;
        for (const key of keysOf(f).keys()) lost.delete(key);
      }
    });
    if (!lost.size) continue;
    const from = new Map<string, { file: string; of: string; replacedBy: string; keys: number }>();
    for (const x of lost.values()) {
      const k = `${x.file}|${x.of}`;
      const e = from.get(k) ?? from.set(k, { file: x.file, of: copies[x.of].label, replacedBy: copies[x.by].label, keys: 0 }).get(k)!;
      e.keys++;
    }
    const lines = [...lost.values()].map((x) => ` ${x.line}`);
    out.push({
      language, keys: lost.size, from: [...from.values()],
      path: `localisation/${language.slice(2)}/${fileName}_${language}.yml`,
      text: `﻿${language}:\n${lines.join("\n")}\n`,
    });
  }
  return out;
}
