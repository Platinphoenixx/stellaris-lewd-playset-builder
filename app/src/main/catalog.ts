import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type { Catalog } from '@catalog/schema'
import { usableCatalog } from '@shared/appversion'
import { parseAnnouncements, type Announcement } from '@shared/announcements'
import { parseUploads, type Uploads } from '@shared/uploads'

/**
 * The catalog updates itself, apart from the app's releases (as in the WH3 app, 2026-11-25): the files are published in
 * the public repository's catalog/ folder (curator/publish-catalog.ts) and the app asks for them at most every two hours, with
 * an ETag – an unchanged catalog costs one small request per file. The newest accepted copy (downloaded or shipped with
 * the app) is used; an older one never. STELLARIS_CATALOG_URL sets another base ("off": no downloads; in development an
 * http://127.0.0.1 address for tests).
 */
export const CATALOG_BASE = 'https://raw.githubusercontent.com/Platinphoenixx/stellaris-lewd-playset-builder/main/catalog/'
/**
 * The catalog, the two data files the merge patch reads with it (each names the game version it was made for), and the
 * lines shown in the app without a release (shared/announcements.ts; used at once, not only from the next start), and the
 * new uploads the catalog has not checked yet (shared/uploads.ts – written daily by a GitHub job, never shipped with the app).
 */
export const CATALOG_FILES = ['catalog.json', 'old-game-objects.json', 'game-names.json', 'announcements.json', 'uploads.json'] as const
type CatalogFile = (typeof CATALOG_FILES)[number]
/** How often the files are asked for, at the start and while the app runs (an unchanged file is a 304; GitHub's raw files are cached 5 minutes). */
export const CHECK_INTERVAL_MS = 2 * 60 * 60 * 1000
/** In development STELLARIS_CATALOG_EVERY_MS shortens it (tests). */
const every = () => (!app.isPackaged && Number(process.env.STELLARIS_CATALOG_EVERY_MS)) || CHECK_INTERVAL_MS
/** How long the first catalog waits for the check at start; a slower download is used from the next start. */
const WAIT_MS = 5000

const cacheDir = () => join(app.getPath('userData'), 'catalog-cache')
const cachePath = (name: string) => join(cacheDir(), name)
const metaPath = () => join(cacheDir(), 'meta.json')
interface Meta { base: string; checkedAt: number; etags: Partial<Record<CatalogFile, string>> }

/** The copy shipped with the app (development: the repository's catalog/<name>). */
function bundledPath(name: string): string | undefined {
  return [join(process.resourcesPath ?? '', name), join(__dirname, '../../../catalog', name)].find((f) => existsSync(f))
}
async function readJson<T>(file: string | undefined): Promise<T | undefined> {
  if (!file || !existsSync(file)) return undefined
  try { return JSON.parse(await readFile(file, 'utf8')) as T } catch { return undefined }
}

export function catalogBase(): string | undefined {
  const env = process.env.STELLARIS_CATALOG_URL
  if (env === 'off') return undefined
  const base = (env || CATALOG_BASE).replace(/\/?$/, '/')
  return /^https:\/\//.test(base) || (!app.isPackaged && /^http:\/\/127\.0\.0\.1[:/]/.test(base)) ? base : undefined
}

/** A data file of the merge patch: an object naming its game version. */
const usableData = (d: unknown): boolean => !!d && typeof d === 'object' && (typeof (d as { version?: unknown }).version === 'string' || typeof (d as { to?: unknown }).to === 'string')

async function bundledCatalog(): Promise<Catalog> {
  const c = await readJson<Catalog>(bundledPath('catalog.json'))
  if (!c) throw new Error('catalog.json not found')
  return c
}
/** The newest usable catalog on the disk: the downloaded one when it is newer than the one shipped with the app. */
async function newestCatalog(): Promise<{ catalog: Catalog; source: 'bundled' | 'downloaded' }> {
  const bundled = await bundledCatalog()
  const cached = await readJson<Catalog>(cachePath('catalog.json'))
  return usableCatalog(cached, bundled.schemaVersion, app.getVersion()) && cached.generatedAt > bundled.generatedAt
    ? { catalog: cached, source: 'downloaded' } : { catalog: bundled, source: 'bundled' }
}

async function writeAtomic(file: string, text: string) {
  await mkdir(cacheDir(), { recursive: true })
  await writeFile(`${file}.part`, text, 'utf8')
  await rename(`${file}.part`, file)
}

/**
 * Asks for newer files (at most every CHECK_INTERVAL_MS). Returns whether a newer catalog was downloaded. Never throws: offline or
 * unreachable, the app keeps what it has and asks again at the next start.
 */
async function refresh(): Promise<boolean> {
  const base = catalogBase()
  if (!base) return false
  const meta = await readJson<Meta>(metaPath())
  const same = meta?.base === base
  if (same && Date.now() - meta!.checkedAt < every()) return false
  const next: Meta = { base, checkedAt: Date.now(), etags: same ? { ...meta!.etags } : {} }
  const before = (await newestCatalog()).catalog
  let newer = false, reached = false
  for (const name of CATALOG_FILES) {
    // the catalog's ETag is sent also when no copy was kept: a catalog that was not newer than the shipped one is not
    // kept, and without the ETag it would be downloaded again every two hours (14 MB). The data files go only with a copy.
    try {
      const res = await fetch(base + name, { signal: AbortSignal.timeout(120000), headers: { 'user-agent': 'stellaris-playset-builder', ...(next.etags[name] && (name === 'catalog.json' || existsSync(cachePath(name))) ? { 'if-none-match': next.etags[name]! } : {}) } })
      reached = true
      if (res.status === 304 || !res.ok) continue
      const text = await res.text()
      const data = JSON.parse(text) as unknown
      if (name === 'catalog.json') {
        // only a catalog newer than the one in use is kept (an app update can ship a newer one than the download)
        if (!usableCatalog(data as Catalog, before.schemaVersion, app.getVersion()) || (data as Catalog).generatedAt <= before.generatedAt) { next.etags[name] = res.headers.get('etag') ?? undefined; continue }
        newer = true
      } else if (name === 'announcements.json') {
        if (!parseAnnouncements(data)) continue
        announcementsChanged = true
      } else if (name === 'uploads.json') {
        if (!parseUploads(data)) continue
        announcementsChanged = true // the same notice: the page reads both again
      } else if (!usableData(data)) continue
      await writeAtomic(cachePath(name), text)
      next.etags[name] = res.headers.get('etag') ?? undefined
    } catch { /* this file next time */ }
  }
  if (reached) { try { await writeAtomic(metaPath(), JSON.stringify(next)) } catch { /* asked again next start */ } }
  return newer
}

let announcementsChanged = false
let checking: Promise<boolean> | undefined
let active: Promise<{ catalog: Catalog; source: 'bundled' | 'downloaded' }> | undefined
let newerReady = false

/**
 * Starts the check (once per run: at the start, then every CHECK_INTERVAL_MS while the app runs); `onNewer` is called
 * when a newer catalog than the one in use arrived – it is used from the next start.
 */
export function startCatalogCheck(onNewer?: () => void, onAnnouncements?: () => void): void {
  if (checking) return
  const notify = async (newer: boolean) => {
    if (announcementsChanged) { announcementsChanged = false; onAnnouncements?.() }
    if (!newer || !active || newerReady) return
    const used = (await active).catalog.generatedAt
    if ((await newestCatalog()).catalog.generatedAt > used) { newerReady = true; onNewer?.() }
  }
  checking = refresh().catch(() => false)
  void checking.then(notify)
  setInterval(() => { void refresh().catch(() => false).then(notify) }, every() + Math.min(60000, every() / 10)).unref?.()
}

/** The catalog this run uses: read once (a newer one that arrives later is used from the next start). */
export function getCatalog(): Promise<Catalog> {
  return catalogInUse().then((a) => a.catalog)
}
export function catalogInUse(): Promise<{ catalog: Catalog; source: 'bundled' | 'downloaded' }> {
  active ??= (async () => {
    if (checking) await Promise.race([checking, new Promise((r) => setTimeout(r, WAIT_MS))])
    return newestCatalog()
  })()
  return active
}
/** Where the catalog in use comes from, and whether a newer one waits for the next start. */
export async function catalogStatus(): Promise<{ source: 'bundled' | 'downloaded'; generatedAt: string; newerReady: boolean }> {
  const a = await catalogInUse()
  return { source: a.source, generatedAt: a.catalog.generatedAt, newerReady }
}

/**
 * A data file of the catalog (the merge patch's old-game fingerprints and game names) that fits the catalog in use:
 * the downloaded copy first, then the shipped one; `fits` checks the game version it was made for.
 */
export async function catalogData<T>(name: Exclude<CatalogFile, 'catalog.json' | 'announcements.json' | 'uploads.json'>, fits: (d: T) => boolean): Promise<T | undefined> {
  for (const file of [cachePath(name), bundledPath(name)]) {
    const d = await readJson<T>(file)
    if (d && fits(d)) return d
  }
  return undefined
}

/**
 * The lines to show (shared/announcements.ts): the downloaded file, or the one shipped with the app when it is newer by
 * its "updated" field or nothing was downloaded. Filtering by date, app version and game is the page's job.
 */
export async function getAnnouncements(): Promise<Announcement[]> {
  const cached = await readJson<{ updated?: string }>(cachePath('announcements.json'))
  const bundled = await readJson<{ updated?: string }>(bundledPath('announcements.json'))
  const pick = parseAnnouncements(cached) && (!parseAnnouncements(bundled) || (cached!.updated ?? '') >= (bundled!.updated ?? '')) ? cached : bundled
  return parseAnnouncements(pick) ?? []
}

/** The new uploads the catalog has not checked yet (shared/uploads.ts): only ever downloaded, never shipped with the app. */
export async function getUploads(): Promise<Uploads | undefined> {
  return parseUploads(await readJson(cachePath('uploads.json')))
}
