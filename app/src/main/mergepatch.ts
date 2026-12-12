import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Catalog } from '@catalog/schema'
import { catalogRelations, indexMod, oldGameFromFingerprints, OUTCOMES, planMergePatch, writeMergePatch, type ModIndex, type OldFingerprint, type PatchMod, type PatchResult } from '@core/merge-patch'
import { parseDescriptor } from '@core/descriptor'
import { FIX_RULES, fixText, playsetRepairs, playsetRules, type FixedFile, type FixRule } from '@core/fixes'
import { lostTexts, type LostTexts } from '@core/lost-texts'
import { cutDuplicateSystems } from '@core/duplicate-systems'
import { PATCH_FORMAT, type MergePlan, type MergeWriteResult, type Scan } from '@shared/api'
import { catalogIndex } from '@shared/match'
import { descriptorText, registryPath } from './install'
import { launcherRunning } from './launcher'
import { catalogData } from './catalog'

/** Marks a folder as the app's own merge patch (only such a folder is ever replaced). */
const MARKER = 'app-merge-patch.json'
const isOwnPatch = (dir: string) => existsSync(join(dir, MARKER))

// indexes of game and mod folders, kept while the app runs (indexing a big playset takes a while)
const cache = new Map<string, { at: string; index: ModIndex }>()
/**
 * A folder's script files as a signature: how many there are, their sizes and the newest change time. Until 2026-11-20
 * only the folders' own change times were looked at – a file edited in place (an editor that saves into the same file,
 * a repair by hand) does not change its folder's time, and the patch was planned from the copy read before.
 */
function changedAt(dir: string): string {
  let newest = 0, files = 0, bytes = 0
  const down = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) { down(p); continue }
      if (!/\.txt$/i.test(e.name)) continue
      const st = statSync(p)
      newest = Math.max(newest, st.mtimeMs); files++; bytes += st.size
    }
  }
  for (const top of ['common', 'events']) if (existsSync(join(dir, top))) down(join(dir, top))
  return `${files}|${bytes}|${newest}`
}
async function cachedIndex(dir: string, rules: Catalog['overrideRules']['rules']): Promise<ModIndex> {
  const at = changedAt(dir)
  const hit = cache.get(dir)
  if (hit && hit.at === at) return hit.index
  await new Promise((r) => setImmediate(r)) // let the window breathe between mods
  const index = indexMod(dir, rules)
  cache.set(dir, { at, index })
  return index
}

async function fingerprints(catalog: Catalog): Promise<{ objects: Record<string, OldFingerprint>; more?: Record<string, OldFingerprint[]> } | undefined> {
  return await catalogData<{ to?: string; objects: Record<string, OldFingerprint>; more?: Record<string, OldFingerprint[]> }>('old-game-objects.json', (d) => d.to === catalog.game.version)
}
let namesCache: { engine: Set<string>; removed: Set<string>; added: Set<string> } | undefined
async function gameNames(catalog: Catalog) {
  if (namesCache) return namesCache
  const data = await catalogData<{ version: string; engine: string[]; removed: string[]; added?: string[] }>('game-names.json', (d) => d.version === catalog.game.version)
  if (data) namesCache = { engine: new Set(data.engine), removed: new Set(data.removed), added: new Set(data.added ?? []) }
  return namesCache
}

/**
 * Plans the merge patch for installed mods in load order (InstalledMod ids): reads the player's game and the copies they
 * have, combines what can be combined and lists the rest. The app's own merge patch in the list is left out.
 */
export async function planPlayset(catalog: Catalog, scan: Scan, modIds: string[], choices: Record<string, string>, progress: (done: number, total: number) => void):
  Promise<{ results: PatchResult[]; indexes: ModIndex[]; problems: string[]; mods: number; fingerprints: boolean; repairs: { mod: string; files: FixedFile[] }[]; fixRules: FixRule[]; texts: LostTexts[]; gameCompat?: string; copies: { label: string; dir: string }[] }> {
  const problems: string[] = []
  if (!scan.game.gameDir) throw new Error('The Stellaris game folder was not found.')
  if (scan.game.version && scan.game.version.raw !== catalog.game.version)
    problems.push(`Your game is ${scan.game.version.raw}, the catalog's is ${catalog.game.version} – the patch is made against your game's files.`)
  const rules = catalog.overrideRules.rules
  const lookup = catalogIndex(catalog, scan.installs)
  const byId = new Map(scan.mods.map((m) => [m.id, m]))
  const list = modIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => !!m && !isOwnPatch(m.dir))
  const usable = list.filter((m) => existsSync(m.dir) && statSync(m.dir).isDirectory())
  if (usable.length < list.length) problems.push(`${list.length - usable.length} mod(s) are archives, not folders, and were not read: ${list.filter((m) => !usable.includes(m)).map((m) => m.name).join(', ')}.`)
  const total = usable.length + 1
  progress(0, total)
  const game = await cachedIndex(scan.game.gameDir, rules)
  const mods: PatchMod[] = []
  for (const m of usable) {
    const entry = lookup(m)
    mods.push({ id: entry?.id ?? m.id, label: entry?.name ?? m.name, isPatch: !!entry && (entry.categories.includes('patch') || entry.relations.some((r) => r.type === 'patches')), index: await cachedIndex(m.dir, rules) })
    progress(mods.length + 1, total)
  }
  const fp = await fingerprints(catalog)
  if (!fp) problems.push('No fingerprints of the older game version: outdated copies of game objects inside mods cannot be recognised.')
  // objects whose merge broke in the curator's launch test with the same mods: left to the load order
  const ids = new Set(mods.map((m) => m.id))
  const excluded = Object.fromEntries((catalog.mergeExclusions ?? []).filter((x) => x.mods.every((id) => ids.has(id))).map((x) => [x.key, x.reason]))
  // the game's names: merged objects are checked for references to things that do not exist (core/merge-patch.ts checkMerged)
  const names = await gameNames(catalog)
  if (!names) problems.push('No list of the game\'s names: merged objects cannot be checked for references to things that do not exist.')
  const results = planMergePatch(game, mods, { ...catalogRelations(catalog.mods), choices, excluded, names }, fp ? oldGameFromFingerprints(fp.objects, fp.more) : undefined)
  // repairs of renamed game names (core/fixes.ts): only for the file the game really uses – the last mod in the order
  // that ships that path – so the fixed copy in the patch replaces exactly that file
  // (a rename is left out when a mod of the playset still defines the old name)
  const fixRules = playsetRules(usable.map((m) => m.dir), scan.game.gameDir)
  const repairs = playsetRepairs(usable.map((m) => m.dir), fixRules).map((files, i) => ({ mod: mods[i].label, files })).filter((r) => r.files.length)
  // texts that are gone because a mod ships a localisation file at the game's (or another mod's) path without them
  const copies = [{ label: 'the game', dir: scan.game.gameDir }, ...usable.map((m, i) => ({ label: mods[i].label, dir: m.dir }))]
  const texts = lostTexts(copies)
  return { results, indexes: [game, ...mods.map((m) => m.index)], problems, mods: mods.length, fingerprints: !!fp, repairs, fixRules, texts, gameCompat: scan.game.version?.compat, copies }
}

export function summarize(p: Awaited<ReturnType<typeof planPlayset>>): MergePlan {
  const byRule: Record<string, { mods: number; places: number }> = {}
  for (const r of p.repairs) {
    const t: Record<string, number> = {}
    for (const f of r.files) for (const [k, n] of Object.entries(f.applied)) t[k] = (t[k] ?? 0) + n
    for (const [k, n] of Object.entries(t)) { byRule[k] = byRule[k] ?? { mods: 0, places: 0 }; byRule[k].mods++; byRule[k].places += n }
  }
  return {
    repairs: { mods: p.repairs.length, files: p.repairs.reduce((n, r) => n + r.files.length, 0), rules: FIX_RULES.filter((r) => byRule[r.id]).map((r) => ({ id: r.id, why: r.why, ...byRule[r.id] })), list: p.repairs.map((r) => ({ mod: r.mod, files: r.files.length })) },
    texts: { keys: p.texts.reduce((n, t) => n + t.keys, 0), files: p.texts.flatMap((t) => t.from.map((f) => ({ ...f, language: t.language.slice(2) }))) },
    mods: p.mods, objects: p.results.length, fingerprints: p.fingerprints, problems: p.problems,
    summary: Object.fromEntries(OUTCOMES.map((k) => [k, p.results.filter((r) => r.outcome === k).length])),
    decisions: p.results.filter((r) => r.versions || r.outcome === 'chosen' || r.outcome === 'left to load order').map((r) => ({
      key: r.key, folder: r.folder, id: r.id, outcome: r.outcome, detail: r.detail, winner: r.winner,
      versions: r.versions ?? { game: '', mods: r.modIds.map((id, i) => ({ id, label: r.mods[i], text: '' })) }
    }))
  }
}

/**
 * Writes the merge patch as a mod into the Stellaris mod folder ("App Merge Patch (<playset>)") and registers it. The
 * app's earlier patch of that name is replaced; a folder of that name that is not the app's own is never touched.
 */
export async function writePatch(p: Awaited<ReturnType<typeof planPlayset>>, userDir: string, playsetName: string): Promise<MergeWriteResult> {
  const running = launcherRunning()
  if (running === 'stellaris.exe') throw new Error('Close the game first – it has the mod files open.')
  const files = writeMergePatch(p.results, p.indexes, playsetName, p.gameCompat)
  // every object written must read back as it was meant; a patch that does not is not written
  const meant = p.results.filter((r) => r.at).length
  if (files.parseErrors || files.reparsed !== meant) throw new Error(`The patch could not be verified (${files.parseErrors} parse problems, ${meant - files.reparsed} of ${meant} objects read back differently) – nothing was written.`)
  const modRoot = join(userDir, 'mod')
  const base = `App Merge Patch (${playsetName})`.replace(/[<>:"/\\|?*]/g, '_').trim()
  let folder = base
  for (let i = 2; existsSync(join(modRoot, folder)) && !isOwnPatch(join(modRoot, folder)); i++) folder = `${base} ${i}`
  // written next to its place and moved there when complete: a failure half way leaves the earlier patch as it was
  const final = join(modRoot, folder)
  const dir = join(modRoot, `${folder}.writing`)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  // the merged objects come from the mods' own (unrepaired) versions: the same repairs apply to them
  const own = files.files.map((f) => ({ path: f.path, text: fixText(f.text, f.path, p.fixRules).text }))
  for (const f of own) {
    await mkdir(join(dir, f.path.slice(0, f.path.lastIndexOf('/'))), { recursive: true })
    await writeFile(join(dir, f.path), f.text) // UTF-8 without BOM
  }
  // repaired copies of the files the playset uses, at their own paths (they replace the mod's file: the patch loads last)
  for (const r of p.repairs) for (const f of r.files) {
    await mkdir(join(dir, f.path.slice(0, f.path.lastIndexOf('/'))), { recursive: true })
    await writeFile(join(dir, f.path), f.text)
  }
  // solar systems defined twice (the patch's merged ones and the original, or two mods'): since 4.6 the second definition
  // costs the rest of its file, so those files come without it (core/duplicate-systems.ts)
  const systems = cutDuplicateSystems(p.copies, [...own, ...p.repairs.flatMap((r) => r.files)])
  for (const f of systems) {
    await mkdir(join(dir, f.path.slice(0, f.path.lastIndexOf('/'))), { recursive: true })
    await writeFile(join(dir, f.path), f.text)
  }
  // texts put back (their own file per language; localisation files are UTF-8 with BOM)
  for (const t of p.texts) {
    await mkdir(join(dir, t.path.slice(0, t.path.lastIndexOf('/'))), { recursive: true })
    await writeFile(join(dir, t.path), t.text)
  }
  const d = { ...parseDescriptor(files.descriptor), name: `App Merge Patch (${playsetName})` }
  await writeFile(join(dir, 'descriptor.mod'), descriptorText(d))
  const summary = Object.fromEntries(OUTCOMES.map((k) => [k, p.results.filter((r) => r.outcome === k).length]))
  await writeFile(join(dir, MARKER), JSON.stringify({ format: PATCH_FORMAT, playset: playsetName, written: new Date().toISOString(), summary,
    objects: p.results.filter((r) => r.at).map((r) => ({ key: r.key, outcome: r.outcome, mods: r.mods, at: r.at })),
    repairs: p.repairs.map((r) => ({ mod: r.mod, files: r.files.map((f) => ({ path: f.path, applied: f.applied })) })),
    systems: systems.map((f) => ({ path: f.path, from: f.from, cut: f.cut })),
    texts: p.texts.map((t) => ({ path: t.path, keys: t.keys, from: t.from })) }, null, 1))
  await rm(final, { recursive: true, force: true })
  await rename(dir, final)
  await writeFile(join(modRoot, `${folder}.mod`), descriptorText(d, registryPath(modRoot, final)))
  return { modId: `local:${folder.toLowerCase()}`, folder, files: files.files.length + p.repairs.reduce((n, r) => n + r.files.length, 0) + systems.length + p.texts.length, objects: p.results.filter((r) => r.at).length, summary, reparsed: files.reparsed, parseErrors: files.parseErrors }
}
