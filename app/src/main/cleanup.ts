import { readdir, readFile, rm, lstat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { parseDescriptor } from '@core/descriptor'
import type { InstallInfo } from '@shared/api'

/** Something the app put on the PC outside its program folder. */
export interface MadeItem {
  /** "<kind>:<folder>", "playset:<launcher id>" or "app-data". */
  id: string
  kind: 'merge-patch' | 'merged-mod' | 'll-mod' | 'launcher-playset' | 'app-data'
  name: string
  path: string
  files?: number
  bytes?: number
  /** Registry files (<name>.mod) in the Stellaris mod folder that point at the folder. */
  registry?: string[]
  catalogId?: string
  detail?: string
}

/**
 * A clean uninstall (2026-11-22, a player: "implementing a clean uninstall would not hurt"; the maintainer: through the
 * Windows uninstaller and an uninstall exe for the portable app, with questions – no button in the app): what the app
 * put on the PC outside its own program folder – the merge patches and merged mods (folders with the app's marker), the
 * mods it downloaded from LoversLab (its install list), the launcher playsets it made (listed by the caller from the
 * scan) and its own data folder. Nothing else is ever listed: Workshop subscriptions stay with Steam, the player's own
 * mods and playsets are never touched.
 */
export const PATCH_MARKER = 'app-merge-patch.json'
export const MERGED_MARKER = 'app-merged-mod.json'

export async function listMadeFiles(modRoot: string, installs: Record<string, InstallInfo>, userData: string): Promise<MadeItem[]> {
  const items: MadeItem[] = []
  if (existsSync(modRoot)) {
    const regs = await registryFiles(modRoot)
    for (const e of await readdir(modRoot, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const dir = join(modRoot, e.name)
      const files = (regs.get(dir.toLowerCase()) ?? []).map((f) => join(modRoot, f))
      const kind = existsSync(join(dir, PATCH_MARKER)) ? 'merge-patch' : existsSync(join(dir, MERGED_MARKER)) ? 'merged-mod'
        : installs[`local:${e.name.toLowerCase()}`] ? 'll-mod' : undefined
      if (!kind) continue
      const size = await treeSize(dir)
      const info = installs[`local:${e.name.toLowerCase()}`]
      items.push({
        id: `${kind}:${e.name}`, kind, name: kind === 'll-mod' ? await modName(dir, e.name) : e.name, path: dir, files: size.files,
        // a merged mod is hard links to the mods' own files: removing it frees only what was copied
        bytes: kind === 'merged-mod' ? size.ownBytes : size.bytes, registry: files,
        ...(info ? { catalogId: info.catalogId, detail: `${info.file}, installed ${info.at.slice(0, 10)}` } : {})
      })
    }
  }
  if (existsSync(userData)) {
    const size = await treeSize(userData)
    const backups = existsSync(join(userData, 'launcher-backups')) ? (await readdir(join(userData, 'launcher-backups'))).filter((f) => f.endsWith('.sqlite')).length : 0
    items.push({ id: 'app-data', kind: 'app-data', name: 'The app\'s own data', path: userData, files: size.files, bytes: size.bytes,
      detail: `Settings and picks, the LoversLab login, ${backups} launcher database backup${backups === 1 ? '' : 's'}` })
  }
  return items
}

/** Removes the listed folders and their registry files – only folders directly in the mod folder that are still the app's. */
export async function removeMadeFiles(modRoot: string, installs: Record<string, InstallInfo>, items: MadeItem[]): Promise<{ removed: string[]; failed: { name: string; error: string }[] }> {
  const removed: string[] = []
  const failed: { name: string; error: string }[] = []
  const root = resolve(modRoot).toLowerCase()
  for (const it of items) {
    try {
      if (it.kind === 'app-data' || it.kind === 'launcher-playset') continue
      const dir = resolve(it.path)
      if (dirname(dir).toLowerCase() !== root) throw new Error('not in the Stellaris mod folder')
      // checked again right before removing: the marker or the install list must still say it is the app's
      const still = it.kind === 'merge-patch' ? existsSync(join(dir, PATCH_MARKER)) : it.kind === 'merged-mod' ? existsSync(join(dir, MERGED_MARKER))
        : !!installs[`local:${basename(dir).toLowerCase()}`]
      if (!still) throw new Error('no longer recognised as made by the app')
      for (const f of it.registry ?? []) {
        const file = resolve(f)
        if (dirname(file).toLowerCase() === root && file.toLowerCase().endsWith('.mod')) await rm(file, { force: true })
      }
      await removeDir(dir)
      removed.push(it.name)
    } catch (e) {
      failed.push({ name: it.name, error: (e as Error).message })
    }
  }
  return { removed, failed }
}

/** A freshly written folder can be held for a moment by a virus scanner or a sync tool: tried again for a while. */
async function removeDir(dir: string): Promise<void> {
  for (let i = 1; ; i++) {
    try { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); return } catch (e) {
      if (i >= 5) throw e
      await new Promise((r) => setTimeout(r, 1000 * i))
    }
  }
}

/** Registry files (<name>.mod) by the folder they point at (absolute, lower case). */
async function registryFiles(modRoot: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (const f of (await readdir(modRoot)).filter((x) => x.toLowerCase().endsWith('.mod'))) {
    try {
      const d = parseDescriptor(await readFile(join(modRoot, f), 'utf8'))
      const p = d.path ?? d.archive
      if (!p) continue
      const abs = (/^[a-z]:[\\/]/i.test(p) ? resolve(p) : resolve(dirname(modRoot), p)).toLowerCase()
      out.set(abs, [...(out.get(abs) ?? []), f])
    } catch { /* not readable: not one of the app's */ }
  }
  return out
}

async function modName(dir: string, fallback: string): Promise<string> {
  try { return parseDescriptor(await readFile(join(dir, 'descriptor.mod'), 'utf8')).name ?? fallback } catch { return fallback }
}

/** Files and bytes below a folder; ownBytes counts only files with a single link (copies, not hard links). */
async function treeSize(dir: string): Promise<{ files: number; bytes: number; ownBytes: number }> {
  let files = 0, bytes = 0, ownBytes = 0
  const walk = async (d: string): Promise<void> => {
    let entries
    try { entries = await readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = d + sep + e.name
      if (e.isDirectory()) await walk(p)
      else if (e.isFile()) {
        try { const s = await lstat(p); files++; bytes += s.size; if (s.nlink <= 1) ownBytes += s.size } catch { /* gone meanwhile */ }
      }
    }
  }
  await walk(dir)
  return { files, bytes, ownBytes }
}
