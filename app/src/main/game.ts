import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { parseDescriptor } from '@core/descriptor'
import { readDescriptor, readModFile } from './modfiles'
import { declaredStatus, gameVersionFromLauncherSettings, type GameVersion } from '@core/version'
import type { GameInfo, InstalledMod, Playset, Scan } from '@shared/api'

export const STELLARIS_APP_ID = '281990'

/** Library folders listed in Steam's libraryfolders.vdf ("path" entries). */
export function parseLibraryFolders(vdf: string): string[] {
  return [...vdf.matchAll(/"path"\s+"([^"]+)"/g)].map((m) => m[1].replace(/\\\\/g, '\\'))
}

/** Steam's folder as Steam itself records it (it can be installed anywhere). */
function steamFromRegistry(): string | undefined {
  if (process.platform !== 'win32') return undefined
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', windowsHide: true })
    return out.match(/SteamPath\s+REG_SZ\s+(.+)/)?.[1].trim()
  } catch { return undefined }
}

/** Where Steam usually is on Linux: the native package, the Flatpak and the Snap (Linux beta 2026-11-24 – not tested there). */
export const LINUX_STEAM_ROOTS = [
  ['.steam', 'steam'], ['.steam', 'root'], ['.local', 'share', 'Steam'],
  ['.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'], ['snap', 'steam', 'common', '.local', 'share', 'Steam']
]

function steamRoots(): string[] {
  const win = process.platform === 'win32'
  const candidates = [
    process.env.STELLARIS_STEAM_PATH,
    steamFromRegistry(),
    ...(win
      ? [process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Steam'), process.env.ProgramFiles && join(process.env.ProgramFiles, 'Steam')]
      : LINUX_STEAM_ROOTS.map((p) => join(homedir(), ...p)))
  ]
  // ~/.steam/steam is mostly a link to ~/.local/share/Steam: one library, not two
  const found = candidates.filter((p): p is string => !!p && existsSync(p)).map((p) => (win ? p.replace(/\//g, '\\') : realpathOr(p)))
  return [...new Set(found)]
}

function realpathOr(p: string): string { try { return realpathSync(p) } catch { return p } }

async function libraries(): Promise<string[]> {
  const libs = new Set<string>()
  for (const root of steamRoots()) {
    libs.add(root)
    const vdf = join(root, 'steamapps', 'libraryfolders.vdf')
    for (const p of parseLibraryFolders(await readFile(vdf, 'utf8').catch(() => ''))) libs.add(p)
  }
  return [...libs]
}

/** Folders the player chose by hand (the app's settings) – for setups the automatic search does not know, e.g. Linux. */
export type FolderKind = 'gameDir' | 'workshopDir' | 'userDir'
export type FolderChoice = Partial<Record<FolderKind, string>>

const isDir = (d: string) => { try { return statSync(d).isDirectory() } catch { return false } }

/**
 * The folder the app needs, from a folder the player picked: the folder itself or a well-known place below it (a Steam
 * library, its steamapps, "Paradox Interactive", …), so picking one level too high still works. undefined: not it.
 */
export function folderFromChoice(kind: FolderKind, dir: string): string | undefined {
  const tries: Record<FolderKind, string[]> = {
    gameDir: ['', 'Stellaris', join('common', 'Stellaris'), join('steamapps', 'common', 'Stellaris')],
    workshopDir: ['', STELLARIS_APP_ID, join('content', STELLARIS_APP_ID), join('workshop', 'content', STELLARIS_APP_ID), join('steamapps', 'workshop', 'content', STELLARIS_APP_ID)],
    userDir: ['', 'Stellaris', join('Paradox Interactive', 'Stellaris')]
  }
  const fits: Record<FolderKind, (d: string) => boolean> = {
    gameDir: (d) => existsSync(join(d, 'launcher-settings.json')),
    // Workshop items are folders named by their number; an empty folder counts when it is called 281990
    workshopDir: (d) => isDir(d) && (basename(d) === STELLARIS_APP_ID || readdirSync(d).some((n) => /^\d{6,12}$/.test(n) && isDir(join(d, n)))),
    userDir: (d) => isDir(d) && ['mod', 'launcher-v2.sqlite', 'settings.txt', 'dlc_load.json', 'logs'].some((n) => existsSync(join(d, n)))
  }
  for (const t of tries[kind]) {
    const d = join(dir, t)
    try { if (fits[kind](d)) return d } catch { /* unreadable: not it */ }
  }
  return undefined
}

const FOLDER_NAMES: Record<FolderKind, string> = { gameDir: 'the game folder', workshopDir: 'the Workshop folder', userDir: 'the Stellaris user folder' }

/**
 * `documents`: the user's Documents folder as Windows knows it (it can be moved, e.g. into OneDrive).
 * `chosen`: folders the player picked; one that no longer fits is reported and the app looks for it by itself.
 */
export async function findGame(chosen: FolderChoice = {}, documents?: string): Promise<GameInfo> {
  const problems: string[] = []
  const picked: FolderKind[] = []
  const take = (kind: FolderKind): string | undefined => {
    const dir = chosen[kind]
    if (!dir) return undefined
    const d = folderFromChoice(kind, dir)
    if (d) picked.push(kind)
    else problems.push(`The folder you chose as ${FOLDER_NAMES[kind]} (${dir}) is not it any more – the app looked for it by itself. Choose it again under Game.`)
    return d
  }
  const libs = await libraries()
  const gameDir = take('gameDir') ?? process.env.STELLARIS_GAME_DIR ?? libs.map((l) => join(l, 'steamapps', 'common', 'Stellaris')).find((d) => existsSync(join(d, 'launcher-settings.json')))
  let version: GameVersion | undefined
  if (!gameDir) problems.push('Stellaris was not found in any Steam library. Choose its folder under Game.')
  else {
    try {
      version = gameVersionFromLauncherSettings(JSON.parse(await readFile(join(gameDir, 'launcher-settings.json'), 'utf8')))
    } catch {
      problems.push('The game version could not be read from launcher-settings.json.')
    }
  }
  // the Workshop folder of the library the game is in (another library may hold an old, empty one)
  const workshopDir = take('workshopDir') ?? [...(gameDir ? [join(dirname(dirname(gameDir)), 'workshop', 'content', STELLARIS_APP_ID)] : []), ...libs.map((l) => join(l, 'steamapps', 'workshop', 'content', STELLARIS_APP_ID))].find((d) => existsSync(d))
  // the native Linux game keeps it in ~/.local/share (Windows and Proton: in Documents)
  const bases = process.platform === 'linux' ? [join(homedir(), '.local', 'share')] : []
  const userDirs = [...new Set([...bases, documents,join(homedir(), 'Documents'), join(homedir(), 'OneDrive', 'Documents')].filter((d): d is string => !!d))].map((d) => join(d, 'Paradox Interactive', 'Stellaris'))
  // STELLARIS_USER_DIR: another user folder (tests, e.g. the folder warning with a fake OneDrive folder)
  const userDir = take('userDir') ?? (process.env.STELLARIS_USER_DIR || undefined) ?? userDirs.find((d) => existsSync(d))
  if (!userDir) problems.push(`The Stellaris user folder was not found (${userDirs[0]}). Choose it under Game – it holds the "mod" folder and launcher-v2.sqlite.`)
  return { gameDir, version, workshopDir, userDir, problems, ...(picked.length ? { chosen: picked } : {}) }
}

const readDescriptorIn = (dir: string) => readDescriptor(join(dir, 'descriptor.mod'))

/** The names in a folder; one that cannot be read is reported and counts as empty (the rest of the scan goes on). */
async function namesIn(dir: string, what: string, problems: string[]): Promise<string[]> {
  try { return await readdir(dir) } catch (e) {
    problems.push(`${what} (${dir}) could not be read: ${(e as Error).message}`)
    return []
  }
}

/**
 * Workshop items plus the folders/zips registered as .mod files in the user's mod folder.
 * `targetCompat` is the version mods are judged against: the catalog's (newest) version, not the installed game's –
 * a player on an older game must still see which mods are made for the newest one.
 */
export async function listMods(game: GameInfo, targetCompat?: string): Promise<InstalledMod[]> {
  const compat = { compat: targetCompat ?? game.version?.compat ?? '0.0' }
  const mods: InstalledMod[] = []
  if (game.workshopDir) {
    for (const id of await namesIn(game.workshopDir, 'The Workshop folder', game.problems)) {
      const dir = join(game.workshopDir, id)
      const d = await readDescriptorIn(dir)
      mods.push({ id: `ws:${id}`, name: d?.name ?? id, source: 'workshop', dir, version: d?.version, supportedVersion: d?.supportedVersion,
        status: declaredStatus(d?.supportedVersion, compat), tags: d?.tags ?? [] })
    }
  }
  if (game.userDir) {
    const modDir = join(game.userDir, 'mod')
    const files = existsSync(modDir) ? (await namesIn(modDir, 'The mod folder', game.problems)).filter((f) => f.endsWith('.mod')) : []
    const unread: [string, string][] = []
    for (const f of files) {
      const { text, why } = await readModFile(join(modDir, f))
      if (text === undefined) {
        if (why) unread.push([f, why])
        continue
      }
      const reg = parseDescriptor(text)
      const target = reg.path ?? reg.archive ?? ''
      if (/\/workshop\/content\//i.test(target)) continue // the launcher's registry entry of a Workshop item
      if (!target) continue // a registry file that points nowhere
      const dir = existsSync(target) ? target : join(modDir, basename(target))
      if (!existsSync(dir)) continue // its folder was deleted: not installed any more
      const d = (await readDescriptorIn(dir)) ?? reg
      mods.push({ id: `local:${basename(dir).toLowerCase()}`, name: d.name ?? reg.name ?? basename(dir), source: 'local', dir, version: d.version ?? reg.version,
        supportedVersion: d.supportedVersion ?? reg.supportedVersion, status: declaredStatus(d.supportedVersion ?? reg.supportedVersion, compat),
        tags: d.tags.length ? d.tags : reg.tags, remoteId: reg.remoteFileId ?? d.remoteFileId,
        ...(existsSync(join(dir, 'app-merged-mod.json')) ? { made: 'merged-mod' as const } : existsSync(join(dir, 'app-merge-patch.json')) ? { made: 'merge-patch' as const } : {}) })
    }
    // a mod's own folder may be called <name>.mod: fine when another registry file points at it
    const used = new Set(mods.map((m) => basename(m.dir).toLowerCase()))
    for (const [f, why] of unread) if (!used.has(f.toLowerCase())) game.problems.push(`"${f}" in the mod folder (${modDir}) was left out: ${why}.`)
  }
  return mods.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Playsets of the Paradox launcher (launcher-v2.sqlite), read from a temporary copy so the launcher's own file
 * is never locked or changed.
 */
export async function listPlaysets(game: GameInfo, mods: InstalledMod[]): Promise<Playset[]> {
  const file = game.userDir && join(game.userDir, 'launcher-v2.sqlite')
  if (!file || !existsSync(file)) return []
  const tmp = await mkdtemp(join(tmpdir(), 'stlpb-'))
  const copy = join(tmp, 'launcher.sqlite')
  try {
    await copyFile(file, copy)
    // Loaded on demand: if this Electron's Node lacks node:sqlite, only the playsets are missing.
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(copy, { readOnly: true })
    const byDir = new Map(mods.map((m) => [m.dir.replace(/\\/g, '/').toLowerCase(), m.id]))
    // launcher versions differ in their columns (a player's database lacked mods.isMetadataApplied, 2026-11-20)
    const has = new Set((db.prepare('pragma table_info(playsets)').all() as { name: string }[]).map((c) => c.name.toLowerCase()))
    const sets = db.prepare(`select id, name, ${has.has('isactive') ? 'isActive' : '0 as isActive'}, ${has.has('description') ? 'description' : 'null as description'}
      from playsets ${has.has('isremoved') ? 'where isRemoved = 0' : ''} order by name`).all() as { id: string; name: string; isActive: number; description: string | null }[]
    const rows = db.prepare(`select pm.position, pm.enabled, m.displayName, m.name, m.dirPath from playsets_mods pm join mods m on m.id = pm.modId
      where pm.playsetId = ? order by pm.position`)
    const result = sets.map((s) => ({
      id: s.id, name: s.name, active: !!s.isActive, made: s.description === 'Made with the Stellaris Lewd Playset Builder',
      mods: (rows.all(s.id) as { enabled: number; displayName: string | null; name: string | null; dirPath: string | null }[]).map((r) => ({
        id: r.dirPath ? byDir.get(r.dirPath.replace(/\\/g, '/').toLowerCase()) : undefined, name: r.displayName ?? r.name ?? '?', enabled: !!r.enabled
      }))
    }))
    db.close()
    return result
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

export async function scan(targetCompat?: string, documents?: string, chosen?: FolderChoice): Promise<Scan> {
  const game = await findGame(chosen, documents)
  const mods = await listMods(game, targetCompat)
  let playsets: Playset[] = []
  try {
    playsets = await listPlaysets(game, mods)
  } catch (e) {
    game.problems.push(`The launcher's playsets could not be read: ${(e as Error).message}`)
  }
  return { game, mods, playsets }
}
