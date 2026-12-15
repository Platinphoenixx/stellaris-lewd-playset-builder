import type { Catalog } from '@catalog/schema'
import type { DeclaredStatus, GameVersion } from '@core/version'

/** Where the game, its Workshop items and the user's Stellaris folder are, and which version is installed. */
export interface GameInfo {
  gameDir?: string
  version?: GameVersion
  /** steamapps/workshop/content/281990 */
  workshopDir?: string
  /** Documents/Paradox Interactive/Stellaris */
  userDir?: string
  problems: string[]
  /** the folders the player chose by hand (the others were found by the app) */
  chosen?: ('gameDir' | 'workshopDir' | 'userDir')[]
}

/** A mod the game can see: a Workshop item or a folder/zip registered in the user's mod folder. */
export interface InstalledMod {
  /** Catalog-style id: "ws:<id>" for Workshop items, "local:<folder>" otherwise. */
  id: string
  name: string
  source: 'workshop' | 'local'
  dir: string
  version?: string
  supportedVersion?: string
  /** The declared version against the catalog's (newest) game version, not the installed game. */
  status: DeclaredStatus
  tags: string[]
  /** Workshop id of a local copy that says where it came from (remote_file_id). */
  remoteId?: string
  /** Made by the app from the player's mods (its marker file is in the folder): never a mod to take over or keep. */
  made?: 'merge-patch' | 'merged-mod'
}

export interface Playset {
  id: string
  name: string
  active: boolean
  /** Made with this app (its description says so): only such playsets may be replaced by the app. */
  made?: boolean
  /** Mod ids (see InstalledMod.id) in load order; mods the launcher knows but we could not match keep their name. */
  mods: { id?: string; name: string; enabled: boolean }[]
}

export interface Scan {
  game: GameInfo
  mods: InstalledMod[]
  playsets: Playset[]
  /** Mods the app installed from LoversLab: installed mod id → catalog entry id (their folders may carry a version). */
  installs?: Record<string, string>
  /** The same installs with what was installed: the page's file, when, and as what (the mod itself, a file it needs, an optional extra). */
  installInfo?: Record<string, InstallInfo>
}
export interface InstallInfo { catalogId: string; file: string; at: string; role?: 'main' | 'required' | 'extra' }

export interface LlInstallResult {
  /** The app's LoversLab session is not logged in (downloads need a login). */
  needsLogin?: boolean
  /** The file page offers several files and the entry does not say which: the player picks one (call again with its url). */
  choose?: { name: string; size?: string; url: string }[]
  installed?: { id: string; folder: string; name: string; registry: string }[]
}
export interface LlProgress { catalogId: string; phase: string; received: number; total: number }

/** What building the merged mod did (src/main/mergemod.ts). */
export interface MergedModResult { modId: string; folder: string; files: number; linked: number; copied: number; bytes: number; copiedBytes: number; replacePaths?: string[] }
/** Not built yet – the player must agree first: files that must be copied (the mods are on another drive), or a mod folder that syncs to a cloud drive. */
export interface MergedModAsk { ask: { bytes: number; copyBytes: number; freeBytes: number; synced?: string
  /** Syncthing: the folder it syncs and the line for its .stignore that keeps merged mods out */
  syncthing?: { root: string; ignore: string } } }
/** How a merged mod differs from what the game would read from its mods now: the mods whose files differ, and how many files. */
export interface MergedModCheck { mods: string[]; changed: number; missing: number; extra: number }

/** Subscribing to Workshop items through Steam (src/main/steam.ts): per item, then the whole run. */
export interface SteamProgress { id: string; status: 'subscribed' | 'downloading' | 'installed' | 'failed'; current?: number; total?: number }
export interface SubscribeResult { ok: boolean; message?: string; results: { id: string; status: string; error?: string }[] }

/** What writing a playset into the Paradox launcher did. */
export interface WritePlaysetResult {
  playsetId: string
  /** The name it got (made unique: "… (2)" when taken). */
  name: string
  /** Mods put into the playset, in order. */
  written: number
  /** Mods the launcher does not know (not installed / not subscribed): left out. */
  missing: string[]
  /** Workshop mods that are on the disk but the launcher has not seen yet (subscribed since it last ran): left out until it ran once. */
  unseen?: string[]
  /** Local mods the launcher had not seen yet (installed by the app): registered in its database like the launcher does. */
  registered?: string[]
  /** An existing playset (one the app made) was replaced: same id, new mods. */
  replaced?: boolean
  /** Copy of the launcher database made before writing. */
  backup: string
}

/** A game object of the merge patch that needs (or got) the player's decision. */
export interface MergeDecision {
  key: string; folder: string; id: string
  outcome: string
  /** why it could not be merged (the paths inside the object where the mods contradict each other, …) */
  detail?: string
  /** which version the game uses without a patch: a mod id or "game" */
  winner?: string
  /** the game's version and each mod's version as text (empty when the decision is already taken) */
  versions: { game: string; mods: { id: string; label: string; text: string }[] }
}
export interface MergePlan {
  mods: number
  /** game objects two or more mods change differently */
  objects: number
  summary: Record<string, number>
  decisions: MergeDecision[]
  problems: string[]
  /** whether outdated copies of game objects could be recognised (fingerprints of the older game version) */
  fingerprints: boolean
  /** repairs of names the game renamed (core/fixes.ts), written into the same patch */
  repairs: { mods: number; files: number; rules: { id: string; why: string; mods: number; places: number }[]; list: { mod: string; files: number }[] }
  /** texts lost to a replaced localisation file (core/lost-texts.ts), put back by the same patch */
  texts: { keys: number; files: { file: string; of: string; replacedBy: string; keys: number; language: string }[] }
}
export interface MergeWriteResult {
  /** the patch's id like the scan gives it, to put last into the playset */
  modId: string
  folder: string
  files: number
  objects: number
  summary: Record<string, number>
  reparsed: number
  parseErrors: number
}

/**
 * How this version writes merge patches. Raised when patches of earlier versions are wrong, so that the app offers to write
 * them again: 2 (0.5.9) – files that repeat a solar system come without the repetition (core/duplicate-systems.ts).
 */
export const PATCH_FORMAT = 2

/** The maintainer's Ko-fi page (the same as the WH3 app's and the website's). */
export const SUPPORT_URL = 'https://ko-fi.com/platinphoenix31043'

/** The maintainer's other apps, shown in a small banner (the renderer's OtherApps). */
export const OTHER_APPS: { id: string; name: string; pitch: string; url: string }[] = [
  { id: 'wh3', name: 'WH3 Lewd Mod Manager', pitch: 'The same for Total War: Warhammer III – pick a character, get a working lewd mod list.', url: 'https://www.loverslab.com/files/file/52883-wh3-lewd-mod-manager/' }
]

export interface Api {
  getCatalog(): Promise<Catalog>
  /** Where the catalog in use comes from (shipped with the app or downloaded since) and whether a newer one waits for the next start. */
  catalogStatus(): Promise<{ source: 'bundled' | 'downloaded'; generatedAt: string; newerReady: boolean }>
  /** Lines from catalog/announcements.json (shared/announcements.ts), unfiltered. */
  getAnnouncements(): Promise<import('./announcements').Announcement[]>
  /** The announcements or the new uploads changed while the app runs (shown at once). */
  onAnnouncements(cb: () => void): () => void
  /** New uploads the catalog has not checked yet (catalog/uploads.json, shared/uploads.ts); undefined before the first download. */
  getUploads?(): Promise<import('./uploads').Uploads | undefined>
  /** A newer catalog arrived while the app runs (used from the next start). */
  onCatalogNewer(cb: () => void): () => void
  /** A newer release on GitHub (at most one check a day), or null. */
  appUpdate(): Promise<{ version: string; url: string } | null>
  /** Starts the automatic updates of the installed app; false where the app does not update itself (portable, Linux, source). */
  autoUpdate(): Promise<boolean>
  /** Restarts the app and installs the downloaded version. */
  installUpdate(): Promise<void>
  /** A new version was downloaded and is installed when the app closes. */
  onUpdateReady(cb: (u: { version: string }) => void): () => void
  /** The app's own version (package.json). */
  appVersion(): Promise<string>
  /** The app's own title bar (the window has no system frame): minimize, maximize / restore, close, and whether it is maximized. */
  winMinimize(): Promise<void>
  winToggleMax(): Promise<void>
  winClose(): Promise<void>
  winIsMax(): Promise<boolean>
  onWinMax(cb: (max: boolean) => void): () => void
  scan(): Promise<Scan>
  /** Lets the player pick a folder the app could not find (or found wrongly); `reset` goes back to the automatic search. */
  chooseFolder(kind: 'gameDir' | 'workshopDir' | 'userDir', reset?: boolean): Promise<{ dir?: string; error?: string; canceled?: boolean }>
  openExternal(url: string): Promise<void>
  /** Creates a new launcher playset from installed mods (InstalledMod ids, in load order), or replaces the mods of one the app made (`replace`: its id). */
  writePlayset(name: string, modIds: string[], replace?: string): Promise<WritePlaysetResult>
  llStatus(): Promise<{ loggedIn: boolean; user?: string }>
  llLogin(): Promise<boolean>
  /** Installs a LoversLab entry: its catalog file, or the chosen variant (`file`), plus chosen extras; `fileUrl` answers a "choose". */
  llInstall(catalogId: string, opts?: { fileUrl?: string; file?: string; extras?: string[] }): Promise<LlInstallResult>
  onLlProgress(cb: (p: LlProgress) => void): () => void
  /** Subscribes to Workshop items (ids without "ws:") through Steam and waits for their downloads. */
  subscribeWorkshop(ids: string[]): Promise<SubscribeResult>
  onSteamProgress(cb: (p: SteamProgress) => void): () => void
  /** Builds one mod from the installed mods in load order (the merge patch last): the files the game would read. */
  buildMergedMod(modIds: string[], playsetName: string, confirmed?: boolean): Promise<MergedModResult | MergedModAsk>
  onMergedModProgress(cb: (p: { done: number; total: number }) => void): () => void
  /** Compares a merged mod (its installed id) with what the game would read from these mods now; undefined when it is gone. */
  checkMergedMod(modIds: string[], mergedId: string): Promise<MergedModCheck | undefined>
  /** Names of the mods with a file newer than `since` (ms) – updated since something was built from them. */
  modsChangedSince(modIds: string[], since: number): Promise<string[]>
  /** Ends a running subscription run (Steam stops showing the game as running). */
  stopSubscribing(): Promise<boolean>
  /** Plans the merge patch for installed mods in load order; `choices`: object key → mod id (its version) or "order". */
  mergePlan(modIds: string[], choices: Record<string, string>): Promise<MergePlan>
  /** Plans again with the choices and writes the patch mod into the Stellaris mod folder. */
  /** `newerGame`: the player's yes to writing it although the installed game is a newer version than the catalog's. */
  mergeWrite(modIds: string[], choices: Record<string, string>, playsetName: string, newerGame?: boolean): Promise<MergeWriteResult>
  onMergeProgress(cb: (p: { done: number; total: number }) => void): () => void
  /** The interface size: `auto` = chosen for the screen (no choice of the player kept). */
  getZoom(): Promise<{ zoom: number; auto: boolean }>
  /** A size, or null for the automatic size again. */
  setZoom(zoom: number | null): Promise<{ zoom: number; auto: boolean }>
  onZoom(cb: (z: { zoom: number; auto: boolean }) => void): () => void
}
