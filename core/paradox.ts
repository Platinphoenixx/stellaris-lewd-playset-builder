/**
 * Parser for Paradox script (Clausewitz/Jomini text files: common/, events/, interface/*.gui, gfx/*.gfx, …).
 *
 *   key = value      key = "quoted"     key = { … }     key > 5     { bare list items }     # comment
 *
 * Tolerant by design: game and mod files contain things like inline-script parameters ([[PARAM] … ]), $VAR$,
 * @variables and the occasional unbalanced brace. Brackets are part of words; an unmatched "}" or a missing one
 * is recorded in `errors` and parsing goes on.
 */

export type Operator = "=" | "==" | "!=" | "<" | ">" | "<=" | ">=" | "?=";

export interface Node {
  /** Undefined for bare list items ({ a b c } or a nameless block). */
  key?: string;
  /** The key was written in quotes ("Sol III" = { … }). */
  quotedKey?: boolean;
  op?: Operator;
  /** A scalar (unquoted; `quoted` says whether it was in quotes) or a block of child nodes. */
  value: string | Node[];
  quoted?: boolean;
  /** 1-based line of the key (or of the value for bare items). */
  line: number;
}

export interface ParseResult {
  nodes: Node[];
  errors: { line: number; message: string }[];
}

type Tok = { t: "word" | "str" | "op" | "{" | "}"; v: string; line: number };

const OPS = new Set(["=", "==", "!=", "<", ">", "<=", ">=", "?="]);

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  if (src.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const c = src[i];
    if (c === "\n") { line++; i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "#") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "{" || c === "}") { toks.push({ t: c, v: c, line }); i++; continue; }
    if (c === '"') {
      let j = i + 1;
      let s = "";
      const start = line;
      while (j < n && src[j] !== '"') {
        // escapes stay as written ("\[This.GetName]", "a\nb"): the game reads them, and they are written back unchanged
        if (src[j] === "\\" && j + 1 < n) { s += src[j] + src[j + 1]; j += 2; continue; }
        if (src[j] === "\n") line++;
        s += src[j++];
      }
      toks.push({ t: "str", v: s, line: start });
      i = j + 1;
      continue;
    }
    if (c === "=" || c === "<" || c === ">" || c === "!" || c === "?") {
      const two = src.slice(i, i + 2);
      if (OPS.has(two)) { toks.push({ t: "op", v: two, line }); i += 2; continue; }
      if (OPS.has(c)) { toks.push({ t: "op", v: c, line }); i++; continue; }
    }
    // an inline calculation "@[ a * 2 ]" is one value, blanks and all (written back on one line)
    if (c === "@" && src[i + 1] === "[") {
      const end = src.indexOf("]", i);
      const stop = end < 0 ? n : end + 1;
      const raw = src.slice(i, stop);
      toks.push({ t: "word", v: raw.replace(/\s+/g, " "), line });
      for (const ch of raw) if (ch === "\n") line++;
      i = stop;
      continue;
    }
    let j = i;
    while (j < n) {
      const d = src[j];
      if (d === " " || d === "\t" || d === "\r" || d === "\n" || d === "{" || d === "}" || d === '"' || d === "#" || d === "=" || d === "<" || d === ">") break;
      if ((d === "!" || d === "?") && src[j + 1] === "=") break;
      j++;
    }
    if (j === i) j++; // a lone "!" or "?"
    toks.push({ t: "word", v: src.slice(i, j), line });
    i = j;
  }
  return toks;
}

export function parse(src: string): ParseResult {
  const toks = tokenize(src);
  const errors: ParseResult["errors"] = [];
  let p = 0;

  function block(depth: number): Node[] {
    const out: Node[] = [];
    while (p < toks.length) {
      const tk = toks[p];
      if (tk.t === "}") {
        if (depth === 0) { errors.push({ line: tk.line, message: "unmatched '}'" }); p++; continue; }
        p++;
        return out;
      }
      if (tk.t === "{") { p++; out.push({ value: block(depth + 1), line: tk.line }); continue; }
      if (tk.t === "op") { errors.push({ line: tk.line, message: `operator '${tk.v}' without a key` }); p++; continue; }
      // word or string: a key if an operator follows, otherwise a bare item
      const next = toks[p + 1];
      if (next?.t === "op") {
        p += 2;
        const val = toks[p];
        if (!val || val.t === "}") { errors.push({ line: tk.line, message: `'${tk.v}' has no value` }); continue; }
        const qk = tk.t === "str" ? { quotedKey: true } : {};
        if (val.t === "{") { p++; out.push({ key: tk.v, ...qk, op: next.v as Operator, value: block(depth + 1), line: tk.line }); continue; }
        if (val.t === "op") { errors.push({ line: val.line, message: `two operators after '${tk.v}'` }); continue; }
        p++;
        out.push({ key: tk.v, ...qk, op: next.v as Operator, value: val.v, ...(val.t === "str" ? { quoted: true } : {}), line: tk.line });
        continue;
      }
      p++;
      out.push({ value: tk.v, ...(tk.t === "str" ? { quoted: true } : {}), line: tk.line });
    }
    if (depth > 0) errors.push({ line: toks[toks.length - 1]?.line ?? 0, message: `${depth} unclosed '{' at end of file` });
    return out;
  }

  const nodes = block(0);
  return { nodes, errors };
}

// ---------------------------------------------------------------------------------------------------------
// Helpers

/** First child with that key (case-sensitive), its scalar value if it has one. */
export function get(nodes: Node[], key: string): Node | undefined {
  return nodes.find((n) => n.key === key);
}
export function scalar(nodes: Node[], key: string): string | undefined {
  const v = get(nodes, key)?.value;
  return typeof v === "string" ? v : undefined;
}

/** Writes nodes back as Paradox script (tabs, one statement per line; quoted values stay quoted). */
export function serialize(nodes: Node[], depth = 0): string {
  const tab = "\t".repeat(depth);
  const val = (n: Node) => {
    if (typeof n.value !== "string") return n.value.length ? `{\n${serialize(n.value, depth + 1)}${tab}}` : "{ }";
    // an inline calculation is written as it is; a string keeps its escapes (only a bare quote gets one)
    if (!n.quoted && n.value.startsWith("@[")) return n.value;
    return n.quoted || n.value === "" || /[\s{}#="]/.test(n.value) ? `"${n.value.replace(/(?<!\\)"/g, '\\"')}"` : n.value;
  };
  const key = (n: Node) => (n.quotedKey || /[\s{}#="]/.test(n.key!) ? `"${n.key}"` : n.key);
  return nodes.map((n) => `${tab}${n.key !== undefined ? `${key(n)} ${n.op ?? "="} ` : ""}${val(n)}\n`).join("");
}

/** Canonical text of a node tree: whitespace/comments/formatting independent, for comparing definitions. */
export function canonical(v: string | Node[]): string {
  if (typeof v === "string") return v;
  return "{" + v.map((n) => (n.key !== undefined ? `${n.key}${n.op}${canonical(n.value)}` : canonical(n.value))).join(" ") + "}";
}

/** Keys used directly inside a block, in order, without repeats. */
export function childKeys(v: string | Node[]): string[] {
  return typeof v === "string" ? [] : [...new Set(v.filter((n) => n.key !== undefined).map((n) => n.key!))];
}

/**
 * The definitions a file contributes to the game's database: top-level `key = { … }` / `key = value` entries.
 * Events are identified by their `id` (country_event = { id = foo.1 … }), `namespace = x` lines are skipped.
 * Variables (@name = 5) are kept, as "@name".
 * Folders whose entries all start with the same wrapper key name them inside (special_project = { key = X },
 * defined_text = { name = X }, utility_component_template = { key = X }, …): the inner key or name is the id – before
 * 2026-11-17 all such entries of a folder counted as one object (found with the Nomads mods: every special project
 * "overlapped" with every other).
 */
const WRAPPERS = new Set(["special_project", "defined_text", "define_text", "utility_component_template", "weapon_component_template",
  "strike_craft_component_template", "ship_section_template", "component_set", "ship_design", "message_type", "ambient_object",
  "empire_name_parts_list", "pop_faction_name_parts_list", "war_name_parts_list", "pre_communications_name_parts_list", "ship_behavior"]);
/** The game's event types: such a block without an id is an event that cannot be named ("<type>@<line>"). */
const EVENT_TYPE = /^(event|country_event|planet_event|ship_event|fleet_event|pop_event|pop_group_event|pop_faction_event|system_event|observer_event|leader_event|first_contact_event|situation_event|espionage_operation_event|astral_rift_event|starbase_event|federation_event|army_event|species_event|sector_event|megastructure_event|agreement_event|cosmic_storm_event)$/;
export function definitions(nodes: Node[]): { id: string; node: Node }[] {
  const out: { id: string; node: Node }[] = [];
  const innerName = (v: Node[]) => scalar(v, "key") ?? scalar(v, "name") ?? scalar(v, "id");
  // a key used for several blocks of one file that ALL carry a key / name / id: also a wrapper
  const repeated = new Map<string, { n: number; named: boolean }>();
  for (const n of nodes) {
    if (!n.key || !Array.isArray(n.value)) continue;
    const r = repeated.get(n.key) ?? { n: 0, named: true };
    repeated.set(n.key, { n: r.n + 1, named: r.named && innerName(n.value) !== undefined });
  }
  for (const n of nodes) {
    if (n.key === undefined) continue;
    if (n.key === "namespace") continue;
    // an event is named by its id. Other keys that end in "_event" (the scripted trigger has_marauder_event, a mod's
    // scripted effect fire_x_event) are ordinary objects – until 2026-11-17 they were "<key>@<line>", invisible to
    // overlaps and the merge and "removed / added" whenever their line moved
    if (/(^|_)event$/.test(n.key) && Array.isArray(n.value)) {
      const id = scalar(n.value, "id");
      if (id) { out.push({ id: `event:${id}`, node: n }); continue; }
      if (EVENT_TYPE.test(n.key)) { out.push({ id: `${n.key}@${n.line}`, node: n }); continue; }
    }
    if (Array.isArray(n.value)) {
      const r = repeated.get(n.key);
      const inner = WRAPPERS.has(n.key) || (r && r.n > 1 && r.named) ? innerName(n.value) : undefined;
      if (inner) { out.push({ id: inner, node: n }); continue; }
      // a wrapped entry whose key an inline script makes (utility_component_template = { inline_script = { script = …
      // KEY = … } }): named by its call, which is stable across copies
      const inline = WRAPPERS.has(n.key) ? n.value.find((c) => c.key === "inline_script") : undefined;
      if (inline) { out.push({ id: `${n.key}:${canonical(inline.value)}`, node: n }); continue; }
    }
    out.push({ id: n.key, node: n });
  }
  return out;
}

/** Keys of a localisation .yml file (`l_english:` then ` key:0 "text"`). */
export function localisationKeys(src: string): Map<string, string> {
  const keys = new Map<string, string>();
  for (const line of src.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = line.match(/^\s+([\w.\-']+):\d*\s*"(.*)"\s*(?:#.*)?$/);
    if (m) keys.set(m[1], m[2]);
  }
  return keys;
}
