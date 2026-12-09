import { existsSync, statSync, type BigIntStats } from 'node:fs'
import { copyFile, link, mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { InstalledMod, MergedModAsk, MergedModCheck, MergedModResult } from '@shared/api'
import type { Descriptor } from '@core/descriptor'
import { descriptorText, registryPath } from './install'
import { launcherRunning } from './launcher'
import { syncedIn } from '@shared/folders'

/** Marks a folder the app made; only such a folder is ever replaced. */
export const MERGED_MARKER = 'app-merged-mod.json'
/** The longest path every Windows program can open (MAX_PATH without its end mark) – the game is not known to open longer ones. */
const MAX_PATH = 259
/** Copies up to this size need no question. */
const ASK_FROM = 1024 ** 3

export interface EffectiveFile { rel: string; abs: string; mod: string; /** reached through a link inside the mod: copied, never linked */ viaLink?: boolean }

/** Runs `f` over the items, `n` at a time, results in the items' order. */
async function pool<T, R>(items: T[], n: number, f: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await f(items[i], i) } }))
  return out
}
const fileId = (s: BigIntStats) => `${s.dev}:${s.ino}`

/**
 * The top folders the game reads from a mod: the folders of the game itself (4.5.4's, plus those of the installed game
 * when it is known) and localisation_synced (older mods; whether 4.5 still reads it is not known – kept, it costs nothing).
 * Other top folders – "Disabled", "Pictures", "Patch Notes", "localization", a mod's notes – the game does not read; Irony
 * leaves them out too (compared 2026-11-18).
 */
const GAME_FOLDERS = ['assets', 'common', 'crash_reporter', 'curated_save_games', 'dlc', 'dlc_metadata', 'ebook', 'events', 'flags', 'fonts', 'gfx', 'interface',
  'licenses', 'livepp', 'locales', 'localisation', 'localisation_synced', 'map', 'music', 'pdx_launcher', 'pdx_online_assets', 'prescripted_countries',
  'previewer_assets', 'ringtone', 'sound', 'soundtrack', 'tools', 'tweakergui_assets', 'unchecked_defines', 'wallpaper']
export async function gameFolders(gameDir?: string): Promise<Set<string>> {
  const out = new Set(GAME_FOLDERS)
  if (gameDir) try { for (const e of await readdir(gameDir, { withFileTypes: true })) if (e.isDirectory()) out.add(e.name.toLowerCase()) } catch { /* the list above */ }
  return out
}

/**
 * The files the game reads from mods in this order, as one mod (2026-11-18, the maintainer merged the playset with Irony
 * Mod Manager for faster loading; a check showed Irony's merge is exactly this set). Per path – Windows compares paths
 * without case – the last mod that ships it wins, as in the game. Left out: what the game does not read – files at a
 * mod's top level (descriptor, thumbnail, notes), top folders the game does not have (`folders`), and files and folders
 * starting with a dot (.git, .idea, .DS_Store).
 * A mod that is not a folder (a zip the game reads itself, a folder that is gone) is an error, never skipped.
 */
export async function effectiveFiles(mods: { name: string; dir: string }[], folders: Set<string> = new Set(GAME_FOLDERS)): Promise<Map<string, EffectiveFile>> {
  const bad = mods.filter((m) => { try { return !statSync(m.dir).isDirectory() } catch { return true } })
  if (bad.length) throw new Error(`${bad.length === 1 ? 'This mod is' : 'These mods are'} not a folder (an archive, or its folder is gone) and cannot go into a merged mod: ${bad.map((m) => m.name).join(', ')}.`)
  const per = await pool(mods, 8, async (m) => {
    const list: EffectiveFile[] = []
    const walk = async (dir: string, rel: string, viaLink: boolean): Promise<void> => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue
        if (!rel && !folders.has(e.name.toLowerCase())) continue // a top file, or a top folder the game does not read
        const r = rel ? `${rel}/${e.name}` : e.name
        const abs = join(dir, e.name)
        // a link inside a mod (rare): followed like the game does
        const linked = e.isSymbolicLink()
        const isDir = linked ? (await stat(abs)).isDirectory() : e.isDirectory()
        if (isDir) await walk(abs, r, viaLink || linked)
        else if (rel) list.push({ rel: r, abs, mod: m.name, ...(viaLink || linked ? { viaLink: true } : {}) })
      }
    }
    await walk(m.dir, '', false)
    return list
  })
  const out = new Map<string, EffectiveFile>()
  for (const list of per) for (const f of list) out.set(f.rel.toLowerCase(), f)
  return out
}

/** `replace_path` lines of the mods' descriptors (the game then skips its own files of that folder): the merged mod must say the same. */
async function replacePaths(mods: { dir: string }[]): Promise<string[]> {
  const out = new Set<string>()
  for (const m of mods) {
    let text: string
    try { text = await readFile(join(m.dir, 'descriptor.mod'), 'utf8') } catch { continue }
    for (const x of text.matchAll(/^\s*replace_path\s*=\s*"([^"\r\n]+)"/gm)) out.add(x[1])
  }
  return [...out]
}

/** A folder name for the merged mod with which no file's path gets longer than the game can open. */
export function mergedFolderName(playsetName: string, modRoot: string, longestRel: number): string {
  const clean = playsetName.replace(/[<>:"/\\|?*]/g, '_').trim()
  // modRoot + "/" + folder + " 99" (a number when the name is taken) + "/" + rel
  const room = MAX_PATH - modRoot.length - 2 - 3 - longestRel
  const full = `App Merged (${clean})`
  if (full.length <= room) return full
  const keep = room - 'App Merged ()'.length
  if (keep >= 4) return `App Merged (${clean.slice(0, keep).trim()})`
  if ('App Merged'.length <= room) return 'App Merged'
  throw new Error('A file of these mods has a path too long for a merged mod in your Stellaris mod folder.')
}

/** A folder that syncs to a cloud drive: everything put there is uploaded (shared/folders.ts, also used for the folder warning). */
export { syncedIn }

/**
 * A folder Syncthing syncs (also NAS apps built on it, such as UGREEN's SyncSpace): its root holds a ".stfolder"
 * (or ".stfolder-<id>") folder. Found 2026-11-18 on a PC whose Documents folder is synced: Syncthing reads every file
 * of a new merged mod (links too, so 38 GB are sent to the other devices) and renames file names to their
 * NFC form (Kasako's U+F995 prefix becomes U+79CA) about 15–30 s after they were written.
 */
export async function syncthingRoot(dir: string): Promise<string | undefined> {
  for (let d = dir, i = 0; i < 30; i++) {
    try { if ((await readdir(d)).some((n) => /^\.stfolder/i.test(n))) return d } catch { /* not readable */ }
    const up = dirname(d)
    if (up === d) return undefined
    d = up
  }
  return undefined
}

/**
 * Whether a Syncthing ignore list (.stignore) keeps out a folder (`rel`: its path below the synced folder, with "/").
 * The pattern rules as far as they matter here: a pattern starting with "/" is a path from the folder's root, any other
 * matches at any depth; `*` and `?` stay within a name, `**` crosses folders; prefixes (?d) (?i) are flags; a pattern
 * starting with "!" keeps a path in; the first pattern that matches decides. Case is ignored (Windows). #include lines
 * are not followed (a merged mod then still asks).
 */
export function stIgnores(stignore: string, rel: string): boolean {
  const glob = (p: string) => p.split('**').map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')).join('.*')
  for (const raw of stignore.split(/\r?\n/)) {
    let p = raw.trim()
    if (!p || p.startsWith('//') || p.startsWith('#include')) continue
    let keep = false
    for (;;) {
      if (p.startsWith('!')) { keep = true; p = p.slice(1) } else if (/^\(\?[di]\)/.test(p)) p = p.slice(4)
      else break
    }
    p = p.replace(/\/+$/, '')
    const re = new RegExp(`${p.startsWith('/') ? '^' : '(^|/)'}${glob(p.replace(/^\//, ''))}(/|$)`, 'i')
    // the folder itself or one of the folders above it
    if (re.test(rel)) return !keep
  }
  return false
}

/** The same path however a sync tool spelled its names (NFC) and whatever the case – as the merged mod is compared. */
const pathKey = (rel: string) => rel.normalize('NFC').toLowerCase()

/** Windows refuses to move or remove a folder while another program reads files in it (a scanner, a sync tool): tried again for a while. */
async function patiently<T>(f: () => Promise<T>, tries = 10): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await f() } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= tries || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(code ?? '')) throw e
      await new Promise((r) => setTimeout(r, 1000 * i))
    }
  }
}

let building = false

/**
 * Builds "App Merged (<playset>)" in the Stellaris mod folder from the installed mods in load order (the merge patch
 * last). The files are hard links where the volume allows it (no second copy on the disk, done in seconds) and copies
 * otherwise – copies of more than 1 GB, and any build into a folder that syncs to a cloud drive, need the player's yes
 * first (`opts.confirmed`; without it the answer is what would happen; `opts.syncRoot` finds a Syncthing folder, replaceable in tests). Written next to its place and moved there when
 * complete and checked (linked files are the very same file, copied ones have the same size); refused while the game runs.
 */
export async function buildMergedMod(mods: InstalledMod[], userDir: string, playsetName: string, progress: (done: number, total: number) => void, opts: { confirmed?: boolean; gameDir?: string; syncRoot?: (dir: string) => Promise<string | undefined> } = {}): Promise<MergedModResult | MergedModAsk> {
  const { confirmed = false, gameDir, syncRoot = syncthingRoot } = opts
  if (launcherRunning() === 'stellaris.exe') throw new Error('Close the game first – it has the mod files open.')
  if (mods.length < 2) throw new Error('A merged mod needs at least two mods.')
  if (building) throw new Error('The merged mod is being built already.')
  building = true
  let dir: string | undefined
  try {
    const files = [...(await effectiveFiles(mods, await gameFolders(gameDir))).values()]
    if (!files.length) throw new Error('These mods have no game files.')
    const src = await pool(files, 32, (f) => stat(f.abs, { bigint: true }))
    const size = (i: number) => Number(src[i].size)
    const bytes = src.reduce((n, _s, i) => n + size(i), 0)
    const modRoot = join(userDir, 'mod')
    // paths that are too long already in their own mod are left as they are
    const longest = files.reduce((n, f) => (f.abs.length <= MAX_PATH ? Math.max(n, f.rel.length) : n), 0)
    const base = mergedFolderName(playsetName, modRoot, longest)
    let folder = base
    for (let i = 2; existsSync(join(modRoot, folder)) && !existsSync(join(modRoot, folder, MERGED_MARKER)); i++) folder = `${base} ${i}`
    const final = join(modRoot, folder)
    dir = join(modRoot, `${folder}.writing`)
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
    // which volumes can be linked from: one try per volume
    const canLink = new Map<bigint, boolean>()
    for (let i = 0; i < files.length; i++) {
      if (canLink.has(src[i].dev) || files[i].viaLink) continue
      const probe = join(dir, `.probe-${canLink.size}`)
      try { await link(files[i].abs, probe); await rm(probe, { force: true }); canLink.set(src[i].dev, true) } catch { canLink.set(src[i].dev, false) }
    }
    const toCopy = (i: number) => !!files[i].viaLink || !canLink.get(src[i].dev)
    const copyBytes = src.reduce((n, _s, i) => n + (toCopy(i) ? size(i) : 0), 0)
    const free = await statfs(modRoot).then((s) => Number(s.bavail) * Number(s.bsize)).catch(() => Infinity)
    // a Syncthing folder whose .stignore already keeps merged mods out is no question
    const stRoot = await syncRoot(modRoot)
    // a name, not a path: UGREEN's SyncSpace takes only names in its filter rules (and writes them into .stignore)
    const ignore = stRoot ? 'App Merged*' : undefined
    const ignored = !!stRoot && stIgnores(await readFile(join(stRoot, '.stignore'), 'utf8').catch(() => ''), `${relative(stRoot, modRoot).replace(/\\/g, '/')}/${folder}`)
    const synced = syncedIn(modRoot + '/') ?? (stRoot && !ignored ? 'Syncthing' : undefined)
    if (copyBytes > 0 && copyBytes + 1024 ** 3 > free) throw new Error(`The mods are on another drive than your Stellaris folder, so ${gb(copyBytes)} must be copied – only ${gb(free)} are free there.`)
    if (!confirmed && (copyBytes > ASK_FROM || synced)) {
      await rm(dir, { recursive: true, force: true })
      return { ask: { bytes, copyBytes, freeBytes: Number.isFinite(free) ? free : 0, ...(synced ? { synced } : {}), ...(synced === 'Syncthing' ? { syncthing: { root: stRoot!, ignore: ignore! } } : {}) } }
    }
    let linked = 0, copied = 0, done = 0, copiedBytes = 0
    const how: boolean[] = []
    const made = new Set<string>()
    for (let i = 0; i < files.length; i++) {
      const target = join(dir, files[i].rel)
      const parent = target.slice(0, Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')))
      if (!made.has(parent)) { await mkdir(parent, { recursive: true }); made.add(parent) }
      let isLink = !toCopy(i)
      if (isLink) try { await link(files[i].abs, target) } catch { isLink = false }
      if (isLink) linked++
      else { await copyFile(files[i].abs, target); copied++; copiedBytes += size(i) }
      how.push(isLink)
      if (++done % 500 === 0) progress(done, files.length)
    }
    // check: a linked file is the very same file, a copied one has its size
    const at = dir
    // a sync tool may have renamed a file to its NFC form meanwhile (the same file, see syncthingRoot)
    const got = await pool(files, 32, (f) => stat(join(at, f.rel), { bigint: true }).catch(() => stat(join(at, f.rel.normalize('NFC')), { bigint: true })).catch(() => undefined))
    const wrong = files.filter((_f, i) => !got[i] || (how[i] ? fileId(got[i]!) !== fileId(src[i]) : got[i]!.size !== src[i].size))
    if (wrong.length) throw new Error(`${wrong.length} files did not arrive as they are (${wrong.slice(0, 3).map((f) => f.rel).join(', ')}) – nothing was replaced.`)
    const replace = await replacePaths(mods)
    const d: Descriptor = { name: `App Merged (${playsetName})`, version: new Date().toISOString().slice(0, 10), tags: ['Utilities'], supportedVersion: commonVersion(mods), dependencies: [] }
    const extra = replace.map((p) => `replace_path="${p}"\n`).join('')
    await writeFile(join(dir, 'descriptor.mod'), descriptorText(d) + extra)
    await writeFile(join(dir, MERGED_MARKER), JSON.stringify({ playset: playsetName, built: new Date().toISOString(), files: files.length, linked, copied, bytes,
      mods: mods.map((m) => ({ id: m.id, name: m.name, dir: m.dir })) }, null, 1))
    // the earlier build stays until the new one is in its place
    const old = join(modRoot, `${folder}.old`)
    await patiently(() => rm(old, { recursive: true, force: true }))
    const had = existsSync(final)
    if (had) await patiently(() => rename(final, old))
    try { await patiently(() => rename(dir!, final)) } catch (e) { if (had) await patiently(() => rename(old, final)).catch(() => undefined); throw e }
    await patiently(() => rm(old, { recursive: true, force: true })).catch(() => undefined)
    await writeFile(join(modRoot, `${folder}.mod`), descriptorText(d, registryPath(modRoot, final)) + extra)
    progress(files.length, files.length)
    return { modId: `local:${folder.toLowerCase()}`, folder, files: files.length, linked, copied, bytes, copiedBytes, ...(replace.length ? { replacePaths: replace } : {}) }
  } catch (e) {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw e
  } finally { building = false }
}
const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n < 10 * 1024 ** 3 ? 1 : 0)} GB`

/**
 * Whether a merged mod still is what the game would read from its mods now. Steam updates Workshop mods by itself: a
 * file it replaces leaves the merged mod's link with the old file, a new file is missing, a removed one stays. Compared
 * file by file: a link must be the very same file as the mod's (then a change made in place is shared), a copy must have
 * its size and time. Names the mods whose files differ.
 */
export async function checkMergedMod(mods: { name: string; dir: string }[], dir: string, gameDir?: string): Promise<MergedModCheck | undefined> {
  if (!existsSync(join(dir, MERGED_MARKER))) return undefined
  const folders = await gameFolders(gameDir)
  // compared by pathKey: a sync tool may have renamed the merged mod's files to their NFC form
  const files = [...(await effectiveFiles(mods, folders)).values()].map((f) => [pathKey(f.rel), f] as const)
  const have = new Map([...(await effectiveFiles([{ name: 'merged', dir }], folders)).values()].map((f) => [pathKey(f.rel), f]))
  const names = new Set<string>()
  let changed = 0, missing = 0
  const both = files.filter(([key, f]) => { if (have.has(key)) return true; missing++; names.add(f.mod); return false })
  await pool(both, 32, async ([key, f]) => {
    const [a, b] = await Promise.all([stat(f.abs, { bigint: true }), stat(have.get(key)!.abs, { bigint: true })])
    if (fileId(a) === fileId(b)) return
    if (a.size === b.size && Math.abs(Number(a.mtimeMs) - Number(b.mtimeMs)) <= 2000) return
    changed++; names.add(f.mod)
  })
  const keys = new Set(files.map(([key]) => key))
  const extra = [...have.keys()].filter((k) => !keys.has(k)).length
  return { mods: [...names], changed, missing, extra }
}

/**
 * Mods with a file newer than `since` (ms): updated since the merge patch was written from them (Steam gives the files
 * it writes the time of the download – checked on 175 Workshop items: none has only files older than its upload).
 */
export async function changedSince(mods: { name: string; dir: string }[], since: number): Promise<string[]> {
  const newer = async (dir: string): Promise<boolean> => {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return false }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const p = join(dir, e.name)
      if (e.isDirectory() ? await newer(p) : (await stat(p)).mtimeMs > since) return true
    }
    return false
  }
  const hit = await pool(mods, 8, (m) => newer(m.dir))
  return mods.filter((_m, i) => hit[i]).map((m) => m.name)
}

/** The supported version the merged mod declares: the most common of its mods (the launcher warns about an old one). */
function commonVersion(mods: InstalledMod[]): string {
  const n = new Map<string, number>()
  for (const m of mods) if (m.supportedVersion) n.set(m.supportedVersion, (n.get(m.supportedVersion) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'v4.5.*'
}
