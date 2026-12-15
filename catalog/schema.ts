/**
 * Shape of catalog/catalog.json – what the app knows about mods beyond what it can read from the files
 * on disk. Built by the curator (curator/build-catalog.ts) from the Steam Workshop, LoversLab and the
 * mods' own files; the app only reads it.
 *
 * Only the newest Stellaris version is supported: `game` is the version every status and verdict in this
 * file refers to.
 *
 * Mod ids:
 *   "ws:<publishedfileid>"            a Steam Workshop item
 *   "ll:<fileid>"                     a LoversLab file page
 *   "ll:<fileid>/<folder>"            one mod inside a LoversLab download that ships several (LV's add-ons)
 *   "local:<slug>"                    known only as a local folder (someone's own update, a mod no longer online)
 */

export interface Catalog {
  schemaVersion: 1;
  /** ISO timestamp of the curation run that wrote this file. */
  generatedAt: string;
  /**
   * The oldest app version that may use this catalog (app/src/main/catalog.ts): set when the catalog uses something older
   * apps would misread (e.g. Mod.forGame, read since 0.4.6). The app downloads catalogs by itself since 0.4.7; a catalog
   * it may not use is left aside, and the app keeps the newest one it can use.
   */
  minAppVersion?: string;
  /** The game version this catalog was checked against. */
  /**
   * The game version this catalog was checked against – the one version the app supports (only the newest is supported).
   * `note`: what players should know about it, e.g. that the next version is not supported yet (curator/data/scope.json
   * gameNote; shown in the app, changes with the catalog, no app release needed).
   */
  game: { version: string; compat: string; codename?: string; note?: string };
  categories: Category[];
  mods: Mod[];
  /** What changed in the game between versions, newest first – the "why" behind outdated mods. */
  gameChanges: GameChange[];
  /** Knowledge that does not belong to one mod (load-order rules of the scene, known pitfalls). */
  notes: Note[];
  /**
   * How the game resolves duplicates, per folder (curator/data/override-rules.json; core/loadorder.ts reads it):
   * whole files by path (the later mod wins), objects by key per folder (lios / fios / merge / …), files in ASCII
   * order of their names. Each rule carries its sources and a confidence.
   */
  overrideRules: { fileOrder: string; rules: import("../core/loadorder.ts").OverrideRule[] };
  /**
   * Game objects whose merge (by the merge patch) gave new errors in a launch test with these mods: left to the load
   * order when all of `mods` are in the playset (curator/data/merge-exclusions.json, from curator/merge-feedback.ts).
   */
  mergeExclusions?: { key: string; mods: string[]; reason: string; tested: string }[];
  /**
   * Pairs of mods that touch the same files or objects (curator/provides.ts), read from the copies players get today.
   * Who wins depends on the playset's order: core/loadorder.ts `resolveOverlap` applies it.
   */
  overlaps?: Overlap[];
  /** The sub-categories the wizard filters by, in groups (curator/data/tags.json without its rules). */
  tagGroups?: TagGroup[];
}

export interface TagGroup {
  id: string;
  name: string;
  tags: { id: string; name: string }[];
}

/** Two mods that change the same things. Identical copies and merged lists (on_actions, portrait sets) are only counted. */
export interface Overlap {
  a: string;
  b: string;
  /** Two versions or copies of the same mod (or one includes the other): a player keeps only one. */
  related?: boolean;
  /** The one meant to load later: a patch of the other, or a mod that requires it. */
  meantAfter?: string;
  /** Files both ship at the same path with different content (the mod loaded later replaces the other's file). */
  files: number;
  /** Objects both define differently (by key per folder; event ids, GUI types, sprites). */
  objects: number;
  identical: number;
  merged: number;
  groups: OverlapGroup[];
}

/** Overlaps that are decided the same way: whole files of a folder, or objects of one rule in the same two files. */
export interface OverlapGroup {
  kind: "file" | "object";
  folder: string;
  /** "replace" for whole files; for objects the folder's rule (lios, fios, per-key, duplicate-error, unknown). */
  rule: string;
  /** For objects: the file in mod a and in mod b (their names decide the reading order). */
  a?: string;
  b?: string;
  count: number;
  examples: string[];
}

// ---------------------------------------------------------------------------------------------------------
// Categories – what the builder asks for

export type CategoryId =
  | "framework"     // big lewd systems other mods build on (Lustful Void)
  | "species"       // playable species / species packs with traits, origins
  | "portraits"     // portrait and loading-screen packs
  | "feature"       // lewd mechanics: jobs, buildings, civics, traits, edicts, federations
  | "events"        // event and story packs
  | "diplomacy"     // diplomacy, subjects, federations, messages
  | "text"          // message texts, name lists
  | "patch"         // compatibility patches and fixes between other mods
  | "translation"
  | "gameplay"      // general (non-lewd) gameplay mods
  | "ui"            // interface mods (UIOD, Better Planet View, …)
  | "ships"         // shipsets, ship components
  | "audio"         // advisor voices, music
  | "qol"           // small tweaks: more trait picks, building slots, limits
  | "tool";         // generators and helpers, not loaded by the game

export interface Category {
  id: CategoryId;
  name: string;
  description: string;
  lewd: boolean;
}

// ---------------------------------------------------------------------------------------------------------
// Mods

export interface Mod {
  id: string;
  name: string;
  /** False for the general mods lewd setups are played with (UI, shipsets, events). */
  lewd: boolean;
  categories: CategoryId[];
  /** One or two sentences: what it adds. */
  summary?: string;
  creators: Creator[];
  /** Where to get it. A mod can be on several sites; the first is preferred. */
  sources: Source[];
  /**
   * How to recognise a local (non-Workshop) install of this mod: folder names and descriptor names seen in the
   * wild, lower case. Workshop installs are matched by their id. `parts`: the folders the current download is made of when
   * it is several mods (a main mod and a required portrait mod, a pack of loading screens) – each is recognised as this
   * entry, and the app puts one installed copy per part into the playset (since app 0.5.1; 0.5.0 ignores them). `before`:
   * the parts that come from a file the page marks as required (VF Portraits) – loaded before the others, as a requirement
   * is ("VF Portraits above Vanilla Framework"; app 0.5.6 on).
   */
  match?: { folders?: string[]; names?: string[]; parts?: string[]; before?: string[] };
  /** As read from the mod's own descriptor.mod (latest copy the curator saw). */
  descriptor?: { name?: string; version?: string; supportedVersion?: string; tags?: string[] };
  /** Last update of the download (Workshop time_updated / LL "Updated"), ISO date. */
  updated?: string;
  /** The last day the curator compared the copy players get with its source and found nothing new (ISO date) – an upload
   *  after it is not checked yet (catalog/uploads.json, written daily by catalog/check-uploads.mjs). */
  checked?: string;
  /** Whether it works with `Catalog.game`, and why we think so. */
  verdict?: Verdict;
  /** What reading its files found against the game's changes (curator/mod-impact.ts). */
  staticCheck?: StaticCheck;
  /**
   * Static-check findings looked at by hand and found harmless (id as in StaticCheck.usesRemoved, with the reason):
   * shown, but they do not count against the verdict.
   */
  acceptedFindings?: { id: string; reason: string }[];
  /** Starting the game with it (curator/launch-test.ts): does it reach the main menu, what does it add to error.log. */
  launchTest?: LaunchTest;
  /** Not for a Lustful Void playset (curator/data/scope.json: total conversions and what needs them) – the reason. */
  outOfScope?: string;
  /** It cannot be used: something it requires is broken, discontinued or not offered (and has no successor) – the reason. */
  unmet?: string;
  /**
   * Older than what it is for: a fix or translation last updated before its target's current version, or a mod written
   * against Lustful Void before its 0.8.0 rework. `kind`: "fix" (not suggested – the target has moved on), "translation"
   * (offered, new texts are missing), "addon" (offered with a warning).
   */
  olderThan?: { mod: string; kind: "fix" | "translation" | "addon"; note: string };
  /**
   * Made for a newer game than the catalog's version (major.minor, e.g. "4.6": a fix that keeps a mod working on a game
   * version it is not updated for yet). Offered and suggested only when the installed game is at least that version; on
   * an older game it is left out of the playset (it may break there – Lustful Void - 4.6 Fix renames a key 4.5 lacks).
   */
  forGame?: string;
  /** A test game of a whole playset (curator/test-game.ts): the runtime errors assigned to this mod. */
  runtimeTest?: RuntimeTest;
  /**
   * What players posted in the LoversLab support thread after the file page's last update (curator/import-threads.ts):
   * files and links (fixed or newer versions often live only there) and reports naming a game version.
   */
  thread?: {
    checked: string;
    pages: number;
    pagesRead: number;
    /** All posts since the last update were read (otherwise the 15-page limit was hit). */
    complete: boolean;
    lastPost?: string;
    postsAfterUpdate: number;
    files: { date: string; author?: string; text: string; files: { label: string; url: string }[] }[];
    reports: { date: string; author?: string; tone: "works" | "problem"; text: string }[];
  };
  /**
   * What players wrote in the Workshop comments after the page's last update (curator/workshop-comments.ts): problems
   * (crashes, endless or empty pop-ups, an event id, …) and "works on 4.x". Shown, never a verdict by itself.
   */
  comments?: {
    checked: string;
    /** The page's last update; only comments after it count. */
    updated: string;
    total: number;
    commentsAfterUpdate: number;
    /** All comments since the last update were read (otherwise the 300 newest). */
    complete: boolean;
    /** Why the comments could not be read (e.g. the author's profile is private). */
    unreadable?: string;
    reports: { date: string; author?: string; tone: "works" | "problem"; text: string }[];
  };
  /**
   * Set only when many players report problems in a short time (build-catalog.ts, 2026-11-19 – single comments were
   * shown as warnings and a modder rightly called that too sensitive): at least 3 different players within 30 days after
   * the last update, questions and taken-back reports left out, not when the comment review found the mod working.
   * The only thing cards and lists warn about; the comments themselves are shown unchecked in the details.
   */
  playerSignal?: { players: number; days: number; from: string; to: string; review?: string };
  relations: Relation[];
  /**
   * What it adds and changes, read from its files (the object index; see docs/DEVELOPMENT.md).
   * Filled by the curator once the parser exists.
   */
  provides?: Provides;
  images?: string[];
  /**
   * Sub-categories for the setup wizard (ids from Catalog.tagGroups): species types, who is shown, art style, content,
   * what it adds. Derived by curator/derive-tags.ts (game data + keywords), corrected in curator/data/tag-overrides.json.
   */
  tags?: string[];
  /** Version of the copy players get today (LoversLab downloads; curator/latest-versions.ts) – an installed local copy
   * with another version is older. Workshop items need none: Steam keeps them current. */
  latestVersion?: string;
  /**
   * LoversLab: which file of the page is this mod (curator/ll-files.ts), and what else the page offers – alternatives
   * (other variants of the mod, the player picks one) and extras (optional additions the player may add).
   */
  download?: {
    file: string; size?: string
    /** Files the mod needs from the same page – installed together with it. */
    required?: { file: string; size?: string }[]
    alternatives?: { file: string; size?: string }[]
    extras?: { file: string; size?: string }[]
  };
  /**
   * Recommendations by players (curator/data/recommendations.json): how many recommend it and who (labels, no personal
   * data). The first ones came from the maintainer's own playset.
   */
  recommendations?: { count: number; by: string[]; notes?: string[] };
  /** Not shown in the builder (tools, the user's private merges, removed items). */
  hidden?: boolean;
  /**
   * Its page asks for the bottom of the load order (a "universal" patch for no mod in particular, offered with the
   * frameworks): sorted with the patches. curator/data/patch-targets.json `loadLast`.
   */
  loadLast?: boolean;
  /**
   * A mod that combines other mods' changes for many mods at once (a "universal" patch, a merger) and how it stands to the
   * app's merge patch: "covers" – the merge patch does the job for exactly the player's playset; "partly" – it merges the
   * same things but brings more; "no" – the merge patch does not handle these files. curator/data/mergers.json.
   */
  merger?: { mergePatch: "covers" | "partly" | "no"; what: string; note: string };
  /**
   * Game files it replaces with a copy that lacks objects the current game added since the old version (curator/dropped-
   * check.ts): those objects are gone from the game with it – the app's merge patch puts them back.
   */
  droppedNew?: { file: string; missing: string[] }[];
  /**
   * A shipset and the ship classes a framework adds (NSC3: Strike Cruiser, Battlecruiser, Carrier, Dreadnought, Flagship;
   * curator/ship-support.ts). `missing`: classes it has no models for – the game shows them with the `fallback`
   * culture's model (another look); `patches`: offered mods that bring them; `shipsets`: how many it adds.
   */
  shipClasses?: { framework: string; frameworkName: string; classes: string[]; missing: string[]; fallback: string[]; patches: string[]; shipsets: number }[];
  /**
   * Support pages (Patreon, Ko-fi, …) linked on the mod's own LoversLab page or Workshop description
   * (curator/support-links.ts). Usually the author's; a page may also link someone it credits (an artist).
   */
  support?: { label: string; url: string; /** whose page it is, when known (set by hand) */ by?: string }[];
}

export interface Creator {
  name: string;
  /** Profile on the site the mod is from. */
  url?: string;
  /** Support pages (Patreon, Ko-fi, Discord). */
  support?: { label: string; url: string }[];
}

export type Source =
  | { site: "workshop"; id: string }
  /** fileName: the archive (or folder inside it) to take when the page offers several. */
  /** attachment: the file was posted in the support thread, not on the file page – its download link there. */
  | { site: "loverslab"; fileId: number; fileName?: string; folder?: string; supportTopic?: string; attachment?: string }
  | { site: "other"; url: string; label?: string };

// ---------------------------------------------------------------------------------------------------------
// Does it work with the current game?

export type VerdictKind =
  | "current"     // declared for the current version and nothing found against it (not the same as tested)
  | "likely-ok"   // older declaration, but evidence or its content (assets only) says it works
  | "check"       // unclear – needs a static check or a launch test
  | "updated"     // this entry is outdated; a newer download of the same mod exists (see `use`)
  | "replaced"    // a different mod continues it (see `use`)
  | "broken"      // reported or tested broken on the current version
  | "dead"        // discontinued, no successor
  | "gone";       // removed from its site

export interface Verdict {
  kind: VerdictKind;
  /** The mod to use instead (updated / replaced / a fix for broken). */
  use?: string;
  /** Short reason in plain words, shown in the app. */
  note: string;
  /** Game changes that break it (GameChange.id). */
  brokenBy?: string[];
  evidence: Evidence[];
  /** ISO date the verdict was last checked. */
  checked: string;
}

export interface Evidence {
  kind: "description" | "changelog" | "comment" | "support-thread" | "search" | "static-check" | "launch-test" | "maintainer";
  url?: string;
  date?: string;
  author?: string;
  /** A short paraphrase or a short quote. */
  text: string;
}

/**
 * Result of reading a mod's files against what changed in the game (from `from` to `to`).
 * Which copy was read matters: for LoversLab mods it may be an older download than the current one.
 */
export interface StaticCheck {
  from: string;
  to: string;
  date: string;
  /** Which copy was read, e.g. "Workshop upload" or "installed copy 'Lustful Void', declares v4.4.*". */
  copy: string;
  /**
   * True when the copy read is what a player gets today (the Workshop upload, or a local copy that declares the
   * catalog's game version). False for an older installed copy: then the findings describe that copy, not the
   * current download, and do not count against the verdict.
   */
  copyIsCurrent: boolean;
  /**
   * Game definitions the mod still refers to that the new game no longer has. `renamedTo` is a guess (score 0–1, or
   * a systematic word swap like "planet → colony"); `providedBy`: other mods that re-add the definition.
   */
  usesRemoved: { id: string; folder: string; renamedTo?: string; renameScore?: number; uses: number; example: string; providedBy?: string[]; change?: string }[];
  /** The game changes (GameChange.id) its findings come from, most findings first. */
  changes: string[];
  /** Whole game files it replaces with the OLD game's version. */
  staleOverrides: string[];
  /** Game objects it redefines with the OLD game's version, counted per folder. */
  staleRedefinitions: Record<string, number>;
  /** Overrides/redefinitions that already follow the new game. */
  updated: number;
  parseProblems: number;
  /**
   * Game GUI types the mod defines (first definition counts, as in the game): how many elements the game added that
   * its copy lacks (`examples`: some of their ids) and how many it keeps in the old version.
   */
  gui?: { type: string; file: string; missingNew: number; staleElements: number; examples: string[] }[];
  /** inline_script calls whose parameters do not fit the new script (missing required ones, ones no longer used). */
  inlineCalls?: { script: string; missing: string[]; unused: string[]; example: string }[];
}

/**
 * A launch test: the game started with this mod (and the mods it requires, loaded before it) up to the main menu.
 * Proves that it loads; says nothing about what happens in a running game (events, on_actions, opened windows).
 */
export interface LaunchTest {
  game: string;
  date: string;
  mainMenu: boolean;
  crashed: boolean;
  startupSeconds?: number;
  /** error.log lines it adds compared with `comparedWith` (the game without mods, or its requirements alone). */
  newErrors: number;
  /** "Object with key … already exists, using the one at …" lines it adds (its overrides, as the game resolved them). */
  overrides: number;
  /** Mods it was tested with (its requirements). */
  withMods: number;
  comparedWith: string;
  /** Which copy was started (as in StaticCheck.copy) and whether it is what players get today. */
  copy: string;
  copyIsCurrent: boolean;
  /** New error lines per part of the game that reported them (e.g. "trigger_impl.cpp"). */
  bySource: Record<string, number>;
  examples: string[];
}

/**
 * Runtime errors in a test game with a whole playset (observer mode, `days` fast-forwarded), assigned to this mod by the
 * object index (curator/test-game-analyze.ts). Covers only what happened in those days.
 */
export interface RuntimeTest {
  game: string;
  date: string;
  days?: number;
  /** Number of mods in the test game. */
  playsetSize: number;
  /** error.log lines assigned to this mod. */
  lines: number;
  kinds: { count: number; by: string; example: string }[];
  /** A crash or broken window seen in the test game and traced to this mod, in plain words. */
  incident?: string;
  /** The test game ran with the app's merge patch for that playset (2026-11-17 on). */
  withMergePatch?: boolean;
}

// ---------------------------------------------------------------------------------------------------------
// Relations between mods

export type RelationType =
  | "requires"      // must be in the playset
  | "recommends"
  | "patches"       // a compatibility patch for the target (load after it)
  | "conflicts"     // must not be used together
  | "alternative"   // does the same job as the target – pick one
  | "loadAfter"
  | "loadBefore"
  | "includes"      // ships the target's content (merges, packs): don't add both
  | "continues"     // an update/fork of the target by someone else
  | "compatible";   // stated to work together with the target (a hint, not a requirement)

export interface Relation {
  type: RelationType;
  /** Mod id; for "requires" and "patches", several ids mean "one of these" (a patch for A and B has two relations). */
  target: string | string[];
  note?: string;
  /** Where we know it from. */
  evidence?: Evidence;
}

// ---------------------------------------------------------------------------------------------------------
// What a mod defines (from its files)

export interface Provides {
  /** The copy that was read (curator/provides.ts). */
  copy?: string;
  /** Species classes and portrait sets it adds. */
  species?: string[];
  portraitSets?: string[];
  /** Number of portraits it defines (gfx/portraits/portraits). */
  portraits?: number;
  traits?: string[];
  civics?: string[];
  origins?: string[];
  jobs?: string[];
  buildings?: string[];
  /** Event namespaces. */
  eventNamespaces?: string[];
  /** Vanilla files it replaces whole (same path as the game's). */
  overwritesFiles?: string[];
  /** Vanilla objects it redefines, "folder:key" (e.g. "common/traits:trait_robust"). */
  overwritesObjects?: string[];
}

// ---------------------------------------------------------------------------------------------------------
// Game changes

export interface GameChange {
  id: string;                 // e.g. "4.4-colony-scope"
  /**
   * Version that introduced it, e.g. "4.4.1". When only the file comparison shows it (no patch note names it), the
   * range it falls in, e.g. "4.0.23–4.5.4", and `known` = "files".
   */
  version: string;
  /** What it rests on: the official patch notes, the comparison of the game (files and engine documentation), or both. */
  known: "patch-notes" | "files" | "both";
  /**
   * Game definitions it removed or renamed (ids as in StaticCheck.usesRemoved, e.g. "is_unemployed",
   * "@standard_promotion_time"): links a mod's static-check findings to this change.
   */
  definitions?: string[];
  date?: string;
  /** Area of the game: "pops", "jobs", "planets", "portraits", "ui", "ships", "events", "modifiers", … */
  area: string;
  summary: string;
  /** What a mod has to change to work again – the basis for offered fixes. */
  modImpact?: string;
  /** Game files or folders the change shows up in (from comparing the two game copies). */
  files?: string[];
  sources: { title: string; url?: string }[];
}

export interface Note {
  id: string;
  title: string;
  text: string;
  mods?: string[];
  source?: { title: string; url?: string };
}
