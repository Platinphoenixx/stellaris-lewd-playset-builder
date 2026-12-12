/**
 * Solar systems defined twice (2026-12-12). The game reads common/solar_system_initializers in the order of the file names
 * and keeps the FIRST definition of a system. Until 4.5 it skipped a later one; since 4.6.0 it stops understanding that
 * file there ("An initializer called X already exists", then "Unexpected token" for every following system): everything
 * after the duplicate in the same file is lost. Seen in the launch test of a merge patch with 74 merged systems – 78 others
 * were gone (guardians, precursor systems, fallen empires) – and without any patch: Gigastructures' dyson_sphere_init_01
 * costs the game its ring world, science nexus and sentry array systems.
 *
 * So the merge patch ships the files that repeat a system without the repetition: a copy at the file's own path (the patch
 * loads last, so it replaces that file) in which every definition the game would not use is cut out. Nothing else of the
 * file changes, and which definition the game uses stays the same.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const FOLDER = "common/solar_system_initializers";

export interface CutFile { path: string; text: string; cut: string[]; from: string }

/** The top-level blocks of a script file: key and where they start and end (the text between stays untouched). */
export function topLevelBlocks(src: string): { id: string; start: number; end: number }[] {
  const out: { id: string; start: number; end: number }[] = [];
  const n = src.length;
  let i = 0, depth = 0, key: { id: string; start: number } | undefined, afterOp = false, open: { id: string; start: number } | undefined;
  while (i < n) {
    const c = src[i];
    if (c === "#") { while (i < n && src[i] !== "\n") i++; continue; }
    if (/\s|﻿/.test(c)) { i++; continue; }
    if (c === "{") { if (depth++ === 0) { open = afterOp ? key : undefined; key = undefined; afterOp = false; } i++; continue; }
    if (c === "}") {
      i++;
      if (depth > 0 && --depth === 0 && open) { out.push({ ...open, end: i }); open = undefined; }
      continue;
    }
    const start = i;
    let word: string;
    if (c === '"') { i++; while (i < n && src[i] !== '"') i += src[i] === "\\" ? 2 : 1; i++; word = src.slice(start + 1, i - 1); }
    else if (c === "=") { i++; if (depth === 0) afterOp = !!key; continue; }
    else { while (i < n && !/[\s{}="#]/.test(src[i])) i++; word = src.slice(start, i); }
    if (depth === 0) { key = afterOp ? undefined : { id: word, start }; afterOp = false; }
  }
  return out;
}

/** The text without the given blocks (a comment says what was there). */
function cutBlocks(src: string, blocks: { id: string; start: number; end: number }[], why: (id: string) => string): string {
  let out = "", at = 0;
  for (const b of blocks) { out += src.slice(at, b.start) + `# ${b.id.replace(/[^\x20-\x7E]/g, "?")}: ${why(b.id)}`; at = b.end; }
  return out + src.slice(at);
}

/**
 * The files of a playset that repeat a solar system, without the repetition. `copies`: the game and the mods in load order;
 * `patch`: the files the merge patch writes (its own and its repaired copies), which win at their paths.
 */
export function cutDuplicateSystems(copies: { label: string; dir: string }[], patch: { path: string; text: string }[]): CutFile[] {
  // per path the copy the game reads: the last one in the order, the patch after all of them
  const read = new Map<string, { path: string; from: string; text: () => string }>();
  for (const c of copies) {
    const root = join(c.dir, FOLDER);
    if (!existsSync(root)) continue;
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.txt$/i.test(e.name)) {
          const path = `${FOLDER}/${relative(root, p).replace(/\\/g, "/")}`;
          read.set(path.toLowerCase(), { path, from: c.label, text: () => readFileSync(p, "utf8") });
        }
      }
    };
    walk(root);
  }
  for (const f of patch) if (f.path.toLowerCase().startsWith(FOLDER + "/")) read.set(f.path.toLowerCase(), { path: f.path, from: "the merge patch", text: () => f.text });
  const name = (p: string) => Buffer.from(p.slice(p.lastIndexOf("/") + 1), "utf8");
  const files = [...read.values()].sort((a, b) => Buffer.compare(name(a.path), name(b.path)) || (a.path < b.path ? -1 : 1));
  const first = new Map<string, string>(); // system → the file whose definition the game uses
  const out: CutFile[] = [];
  for (const f of files) {
    const text = f.text().replace(/^\uFEFF/, ""); // written without BOM, as the game's own
    const again = topLevelBlocks(text).filter((b) => {
      if (/^@|^(namespace|inline_script)$/.test(b.id)) return false;
      if (first.has(b.id)) return true;
      first.set(b.id, f.path);
      return false;
    });
    // (comments in plain ASCII, as in the patch's own files)
    const ascii = (x: string) => x.replace(/[^\x20-\x7E]/g, "?");
    if (again.length) out.push({ path: f.path, from: f.from, cut: again.map((b) => b.id),
      text: cutBlocks(text, again, (id) => `the game uses the one in ${ascii(first.get(id)!.slice(FOLDER.length + 1))}; since 4.6 a second one costs the rest of the file`) });
  }
  return out;
}
