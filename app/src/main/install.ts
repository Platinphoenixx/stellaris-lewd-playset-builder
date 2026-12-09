import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path'
import { parseDescriptor, type Descriptor } from '@core/descriptor'

/** Folders the game reads from a mod: a folder that holds one of them directly is a mod folder. */
const GAME_ROOTS = ['common', 'events', 'gfx', 'interface', 'localisation', 'localisation_synced', 'music', 'sound', 'flags', 'map', 'prescripted_countries', 'fonts']

export interface FoundMod {
  dir: string
  /** Folder name to install it under when `dir` is the unpacked archive itself (the mod's files at the archive's top). */
  folderName?: string
  /** From descriptor.mod inside the folder, else from a <name>.mod next to it whose path ends in the folder's name. */
  descriptor: Descriptor
}

/**
 * Unpacks an archive (zip, rar, 7z – Windows' own tar.exe, libarchive) into `outDir`. Nothing in it is run.
 * tar refuses absolute paths and ".." in entries by default.
 */
export async function extractArchive(archive: string, outDir: string): Promise<string[]> {
  // Windows' tar.exe is libarchive; on Linux GNU tar reads none of zip, rar, 7z – bsdtar (libarchive) does
  const linux = process.platform !== 'win32'
  const tar = linux ? 'bsdtar' : join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe')
  // tar.exe cannot open an archive whose path has characters outside the system code page (新しいフォルダー.7z): a copy
  // with a plain name
  let src = archive, copy: string | undefined
  if (/[^ -~]/.test(archive)) {
    copy = join(await mkdtemp(join(tmpdir(), 'stlpb-arc-')), `archive${extname(archive).replace(/[^.\w]/g, '')}`)
    await cp(archive, copy)
    src = copy
  }
  try {
    const warnings = await new Promise<string[]>((done, fail) =>
      execFile(linux || existsSync(tar) ? tar : 'tar', ['-xf', src, '-C', outDir], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, async (err, _out, stderr) => {
        if (!err) return done([])
        if (linux && (err as NodeJS.ErrnoException).code === 'ENOENT')
          return fail(new Error('Unpacking LoversLab downloads needs bsdtar – install it (Debian / Ubuntu: libarchive-tools; Fedora, Arch: bsdtar / libarchive) and try again.'))
        // entries with names tar cannot read (old Japanese/Chinese archives without UTF-8 names) are skipped; the rest is
        // unpacked – usable when something came out, reported as a warning
        if (/unreadable filename/i.test(stderr) && (await readdir(outDir)).length) return done([`some files in ${basename(archive)} have unreadable names and were skipped`])
        const why = (stderr || err.message).split('\n')[0]
        // Windows 10's tar.exe (libarchive 3.5 without liblzma) cannot read .7z archives packed with LZMA – "LZMA codec
        // is unsupported" (a player's Family Oriented 1.1.7z, 2026-12-09). 7-Zip's own 7zr.exe, shipped with the app,
        // unpacks them instead.
        const exe = linux ? undefined : sevenZip()
        if (exe && await is7z(src)) {
          try { await extract7z(exe, src, outDir); return done([]) } catch (e) { return fail(new Error(`Could not unpack ${basename(archive)}: ${why}; 7-Zip: ${(e as Error).message}`)) }
        }
        fail(new Error(`Could not unpack ${basename(archive)}: ${why}`))
      }))
    // a mod is files and folders. A link (it could point anywhere on the disk and would be copied into the mod folder
    // as a link) is not part of one: such an archive is refused
    for (const e of await readdir(outDir, { withFileTypes: true, recursive: true })) {
      if (e.isSymbolicLink() || (await lstat(join(e.parentPath, e.name))).isSymbolicLink()) throw new Error(`${basename(archive)} contains a link (${e.name}) – not installed.`)
    }
    return warnings
  } finally {
    if (copy) await rm(dirname(copy), { recursive: true, force: true })
  }
}

/** 7-Zip's 7zr.exe (unpacks .7z only), shipped with the Windows app in resources/7zip; `STELLARIS_7ZR` for tests. */
export function sevenZip(): string | undefined {
  if (process.platform !== 'win32') return undefined
  return [process.env.STELLARIS_7ZR, join(process.resourcesPath ?? '', '7zip', '7zr.exe'), join(__dirname, '../../resources/7zip/7zr.exe')]
    .find((f): f is string => !!f && existsSync(f))
}

async function is7z(path: string): Promise<boolean> {
  if (/\.7z$/i.test(path)) return true
  const fh = await open(path, 'r')
  try {
    const b = Buffer.alloc(6)
    await fh.read(b, 0, 6, 0)
    return b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c
  } finally { await fh.close() }
}

const run = (exe: string, args: string[]) => new Promise<string>((done, fail) =>
  execFile(exe, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, out, stderr) =>
    err ? fail(new Error((stderr || out || err.message).split(/\r?\n/).map((l) => l.trim()).filter((l) => /error|unsupported|cannot|wrong/i.test(l))[0] ?? err.message)) : done(out)))

/** The first entry of a `7zr l -slt` listing whose name is absolute or climbs out with "..", if any. */
export function unsafe7zEntry(listing: string): string | undefined {
  const entries = listing.split(/\r?\n----------\r?\n/)[1] ?? ''
  for (const m of entries.matchAll(/^Path = (.*)$/gm)) {
    const p = m[1].trim()
    if (isAbsolute(p) || /^[a-z]:/i.test(p) || p.split(/[\\/]/).includes('..')) return p
  }
}

/**
 * Unpacks a .7z archive with 7-Zip into `outDir` (emptied first: tar may have left half of it). The list of entries is
 * read first and the archive refused when a name is absolute or climbs out with ".." – the same rule tar keeps by
 * default; links are refused afterwards like tar's (extractArchive).
 */
export async function extract7z(exe: string, src: string, outDir: string): Promise<void> {
  const bad = unsafe7zEntry(await run(exe, ['l', '-slt', '-sccUTF-8', '--', src]))
  if (bad) throw new Error(`refused – an entry points outside the archive (${bad})`)
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })
  await run(exe, ['x', '-y', '-bd', '-sccUTF-8', `-o${outDir}`, '--', src])
}

const ARCHIVE = /\.(zip|rar|7z)$/i

/**
 * Whether a file is an archive the installer unpacks: by its extension, or by its first bytes (zip "PK", RAR
 * "Rar!", 7z "7z¼¯") – the parts of a split archive named "….001" join into a file without an extension.
 */
export async function isArchiveFile(path: string): Promise<boolean> {
  if (ARCHIVE.test(path)) return true
  const fh = await open(path, 'r')
  try {
    const b = Buffer.alloc(6)
    await fh.read(b, 0, 6, 0)
    return (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) || b.subarray(0, 4).toString('latin1') === 'Rar!' ||
      (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c)
  } finally { await fh.close() }
}

/**
 * Unpacks an archive into `outDir` and finds its mod folders: also a mod whose files sit at the archive's top (installed
 * under `name`, the archive's name without extension) and archives inside the archive (one level).
 */
export async function unpackMods(archive: string, outDir: string, name = basename(archive).replace(ARCHIVE, '').trim()): Promise<{ found: FoundMod[]; warnings: string[] }> {
  const warnings = await extractArchive(archive, outDir)
  let found = await findModFolders(outDir)
  if (!found.length && (await isModFolder(outDir))) found = [{ ...(await readFound(outDir)), folderName: name }]
  if (!found.length) {
    const inner = (await readdir(outDir, { withFileTypes: true, recursive: true })).filter((e) => e.isFile() && ARCHIVE.test(e.name))
    for (const e of inner) {
      const p = join(e.parentPath, e.name)
      const sub = join(outDir, `_${e.name.replace(ARCHIVE, '').trim()}`)
      await mkdir(sub, { recursive: true })
      try {
        const r = await unpackMods(p, sub, e.name.replace(ARCHIVE, '').trim())
        found.push(...r.found)
        warnings.push(...r.warnings)
      } catch (x) { warnings.push((x as Error).message) }
    }
  }
  // a translation that is only a language folder ("russian/…_l_russian.yml", meant to be copied into the original's
  // localisation folder by hand): wrapped into a small mod of its own (localisation/<language>/…), loaded with the original
  if (!found.length) {
    const lang = await languageFolders(outDir)
    if (lang.length) {
      const dir = join(outDir, '_translation')
      for (const l of lang) await cp(l.path, join(dir, 'localisation', l.lang), { recursive: true })
      found.push({ dir, folderName: name, descriptor: { name, tags: ['Translation'], dependencies: [] } })
      warnings.push(`${basename(archive)} holds only ${lang.map((l) => l.lang).join(', ')} texts – installed as a translation mod of its own`)
    }
  }
  return { found, warnings }
}

const LANGS = ['english', 'braz_por', 'french', 'german', 'polish', 'russian', 'spanish', 'japanese', 'simp_chinese', 'korean']
/** Folders named after a game language that hold localisation files (up to three levels down). */
async function languageFolders(root: string, depth = 0): Promise<{ lang: string; path: string }[]> {
  const out: { lang: string; path: string }[] = []
  for (const e of await readdir(root, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('_')) continue
    const p = join(root, e.name)
    if (LANGS.includes(e.name.toLowerCase()) && (await readdir(p, { recursive: true })).some((f) => /_l_\w+\.yml$/i.test(String(f)))) out.push({ lang: e.name.toLowerCase(), path: p })
    else if (depth < 3) out.push(...(await languageFolders(p, depth + 1)))
  }
  return out
}

async function isModFolder(dir: string): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true })
  return entries.some((e) => (e.isDirectory() && GAME_ROOTS.includes(e.name.toLowerCase())) || (e.isFile() && e.name === 'descriptor.mod'))
}
async function readFound(root: string): Promise<FoundMod> {
  const files = await readdir(root)
  const descriptor = files.includes('descriptor.mod') ? parseDescriptor(await readFile(join(root, 'descriptor.mod'), 'utf8')) : undefined
  return { dir: root, descriptor: descriptor?.name ? descriptor : { ...(descriptor ?? { tags: [], dependencies: [] }), name: basename(root) } as Descriptor }
}

/** Mod folders inside an unpacked archive (not looking inside a found mod folder). */
export async function findModFolders(root: string, depth = 0): Promise<FoundMod[]> {
  const entries = await readdir(root, { withFileTypes: true })
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name)
  const files = entries.filter((e) => e.isFile()).map((e) => e.name)
  if (depth > 0 && (dirs.some((d) => GAME_ROOTS.includes(d.toLowerCase())) || files.includes('descriptor.mod'))) {
    let descriptor: Descriptor | undefined
    if (files.includes('descriptor.mod')) descriptor = parseDescriptor(await readFile(join(root, 'descriptor.mod'), 'utf8'))
    if (!descriptor?.name) {
      // a registry file next to the folder: <name>.mod with path="mod/<folder>"
      const parent = dirname(root)
      for (const f of (await readdir(parent)).filter((x) => x.toLowerCase().endsWith('.mod'))) {
        const d = parseDescriptor(await readFile(join(parent, f), 'utf8'))
        if (d.path && basename(d.path).toLowerCase() === basename(root).toLowerCase()) { descriptor = { ...d, ...(descriptor?.name ? descriptor : {}) }; break }
      }
    }
    return [{ dir: root, descriptor: descriptor ?? { name: basename(root), tags: [], dependencies: [] } }]
  }
  if (depth >= 4) return []
  const out: FoundMod[] = []
  for (const d of dirs) out.push(...(await findModFolders(join(root, d), depth + 1)))
  return out
}

const quote = (s: string) => `"${s.replace(/"/g, "'")}"`
/** descriptor.mod / registry file text (registry files also get the absolute path). */
/**
 * The path a registry file (<name>.mod) gives for a mod folder: "mod/<folder>" – relative to the Stellaris user folder,
 * as the launcher used to write them – when the folder is in the user folder's mod folder, else the absolute path.
 * 2026-11-25: a player's Documents folder was "OneDrive/Документы"; with that absolute path in the .mod files the game
 * loaded none of the app's mods (only the Workshop ones, whose paths are in the Steam folder), while the launcher showed
 * them all. His own older registry file with path="mod/Lustful Void" had worked.
 */
export function registryPath(modRoot: string, dir: string): string {
  const rel = relative(modRoot, dir)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? `mod/${rel.replace(/\\/g, '/')}` : dir
}

/**
 * Registry files the app made earlier with an absolute path that holds other than ASCII characters (see registryPath):
 * the path becomes "mod/<folder>". Only the app's own: folders it installed (`ownIds`, "local:<folder>") and its merge
 * patches and merged mods (marker files). Returns the files changed.
 */
export async function repairRegistryPaths(userDir: string, ownIds: Set<string>): Promise<string[]> {
  const modRoot = join(userDir, 'mod')
  if (!existsSync(modRoot)) return []
  const changed: string[] = []
  for (const f of (await readdir(modRoot)).filter((x) => x.toLowerCase().endsWith('.mod'))) {
    try {
      const file = join(modRoot, f)
      const text = await readFile(file, 'utf8')
      const path = parseDescriptor(text).path
      if (!path || !/^[a-z]:[\\/]/i.test(path) || /^[\x00-\x7f]*$/.test(path)) continue
      const rel = registryPath(modRoot, path)
      if (rel === path) continue
      const folder = rel.slice(4)
      if (!ownIds.has(`local:${folder.toLowerCase()}`) && !existsSync(join(modRoot, folder, 'app-merge-patch.json')) && !existsSync(join(modRoot, folder, 'app-merged-mod.json'))) continue
      if (!existsSync(join(modRoot, folder))) continue
      const next = text.replace(/^path\s*=\s*"[^"\r\n]*"/m, `path="${rel}"`)
      if (next === text) continue
      await writeFile(file, next, 'utf8')
      changed.push(f)
    } catch { /* left as it is */ }
  }
  return changed
}

export function descriptorText(d: Descriptor, path?: string): string {
  return [
    d.version && `version=${quote(d.version)}`,
    d.tags.length ? `tags={\n${d.tags.map((t) => `\t${quote(t)}`).join('\n')}\n}` : undefined,
    `name=${quote(d.name ?? 'Unnamed mod')}`,
    d.supportedVersion && `supported_version=${quote(d.supportedVersion)}`,
    path && `path=${quote(path.replace(/\\/g, '/'))}`
  ].filter(Boolean).join('\n') + '\n'
}

export interface InstalledFolder {
  /** Id like the scan gives it: "local:<folder in lower case>". */
  id: string
  folder: string
  name: string
  registry: string
}

/**
 * Copies a mod folder into Documents/Paradox Interactive/Stellaris/mod and registers it there (a <folder>.mod file with
 * path="mod/<folder>", see registryPath). An existing folder of the same name – usually an older copy the
 * player still has – is never overwritten: the new one gets "<folder> (<version>)".
 */
export async function installFolder(found: FoundMod, userDir: string, versionHint?: string): Promise<InstalledFolder> {
  const modRoot = join(userDir, 'mod')
  await mkdir(modRoot, { recursive: true })
  // a folder name Windows accepts: no reserved characters, no dot or blank at the end, not a device name
  let base = (found.folderName ?? basename(found.dir)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim()
  if (!base || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = `mod ${base}`.trim()
  // the mod's own version, else the catalog's (many LoversLab mods declare none), else the date
  const tag = (found.descriptor.version || versionHint || new Date().toISOString().slice(0, 10)).replace(/[<>:"/\\|?*]/g, '_')
  let folder = base
  for (let i = 1; existsSync(join(modRoot, folder)) || existsSync(join(modRoot, `${folder}.mod`)); i++) folder = i === 1 ? `${base} (${tag})` : `${base} (${tag}, ${i})`
  const target = join(modRoot, folder)
  // the target did not exist (see above): when the copy fails half way, what was copied is taken away again
  try { await cp(found.dir, target, { recursive: true, errorOnExist: true, force: false }) } catch (e) { await rm(target, { recursive: true, force: true }).catch(() => undefined); throw e }
  const name = folder === base ? (found.descriptor.name ?? base) : `${found.descriptor.name ?? base} (${tag})`
  const d: Descriptor = { ...found.descriptor, name, version: found.descriptor.version || versionHint }
  if (!existsSync(join(target, 'descriptor.mod'))) await writeFile(join(target, 'descriptor.mod'), descriptorText(d))
  const registry = join(modRoot, `${folder}.mod`)
  await writeFile(registry, descriptorText(d, registryPath(modRoot, target)))
  return { id: `local:${folder.toLowerCase()}`, folder, name, registry }
}

/** Unpacks an archive and installs its mod folders (all, or only those named in `onlyFolders`). */
/** `nameHint` (the catalog entry's name) names a mod that has no folder of its own in the archive (files at the top, a bare translation). */
export async function installArchive(archive: string, userDir: string, onlyFolders?: string[], versionHint?: string, nameHint?: string): Promise<InstalledFolder[]> {
  const tmp = await mkdtemp(join(tmpdir(), 'stlpb-install-'))
  try {
    let { found } = await unpackMods(archive, tmp)
    if (nameHint) found = found.map((f) => (f.folderName ? { ...f, folderName: nameHint.replace(/[<>:"/\\|?*]/g, '_').trim(), descriptor: { ...f.descriptor, name: nameHint } } : f))
    if (onlyFolders?.length) found = found.filter((f) => onlyFolders.some((o) => basename(f.dir).toLowerCase() === o.toLowerCase()))
    if (!found.length) throw new Error(`No mod folder found in ${basename(archive)} (a folder with common/, gfx/, … or a descriptor.mod).`)
    const out: InstalledFolder[] = []
    for (const f of found) out.push(await installFolder(f, userDir, found.length === 1 ? versionHint : undefined))
    return out
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
