import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { isNewerVersion } from '@shared/appversion'

/** Where the app's releases are published (GitHub "owner/name"). Without a release there, nothing is shown. */
export const RELEASES_REPO = 'Platinphoenixx/stellaris-lewd-playset-builder'
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
const metaPath = () => join(app.getPath('userData'), 'app-update.json')

interface UpdateMeta {
  repo: string
  checkedAt: number
  etag?: string
  latest?: { version: string; url: string }
}

/**
 * A newer release of the app on GitHub, if there is one (as in the WH3 app). Asked at most once a day, with an ETag;
 * used where the app does not update itself (the portable exe, a build run from source): it shows a link to the release
 * page. Pre-releases count:
 * older versions were published as GitHub pre-releases, so the list of releases is read, not only "latest".
 */
export async function checkAppUpdate(repo = RELEASES_REPO): Promise<{ version: string; url: string } | null> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null
  let meta: UpdateMeta | null = null
  try { meta = JSON.parse(await readFile(metaPath(), 'utf8')) as UpdateMeta } catch { /* first check */ }
  const same = meta?.repo === repo
  if (!same || Date.now() - meta!.checkedAt >= CHECK_INTERVAL_MS) {
    const next: UpdateMeta = { repo, checkedAt: Date.now(), etag: same ? meta?.etag : undefined, latest: same ? meta?.latest : undefined }
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
        signal: AbortSignal.timeout(15000),
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'stellaris-playset-builder', ...(next.etag ? { 'if-none-match': next.etag } : {}) }
      })
      if (res.ok) {
        const list = (await res.json()) as { tag_name?: string; html_url?: string; draft?: boolean }[]
        next.etag = res.headers.get('etag') ?? undefined
        const newest = list.filter((r) => !r.draft && r.tag_name && r.html_url).map((r) => ({ version: r.tag_name!.replace(/^v/, ''), url: r.html_url! }))
          .reduce<{ version: string; url: string } | undefined>((best, r) => (!best || isNewerVersion(r.version, best.version) ? r : best), undefined)
        next.latest = newest
      } else if (res.status === 404) {
        next.latest = undefined // no repository or no release yet
      }
      // 304: unchanged since the last check
      await writeFile(metaPath(), JSON.stringify(next), 'utf8')
      meta = next
    } catch { /* offline: try again at the next start */ }
  }
  const latest = meta?.repo === repo ? meta.latest : undefined
  return latest && isNewerVersion(latest.version, app.getVersion()) ? latest : null
}

/**
 * Automatic updates (since 0.5.5, as in the WH3 app): the installed Windows app reads the newest GitHub release's
 * latest.yml (electron-updater; `publish` in package.json), downloads a new version in the background and installs it
 * when the app closes, or at once with "Restart now". Not for the portable exe (it cannot replace itself), the Linux
 * build (a folder, no AppImage) or a build run from source – they keep the link to the release page.
 * STELLARIS_UPDATE_URL points it at another place with the same files (tests; https, or http://127.0.0.1).
 */
export function canAutoUpdate(): boolean {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_DIR) return false
  return process.platform === 'win32' || (process.platform === 'linux' && !!process.env.APPIMAGE)
}

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
let started = false
let ready: string | null = null

/** Starts the background updater once; false where the app does not update itself. */
export function startAutoUpdate(win: BrowserWindow): boolean {
  if (!canAutoUpdate()) return false
  if (started) {
    if (ready) win.webContents.send('update:ready', { version: ready })
    return true
  }
  started = true
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  const url = process.env.STELLARIS_UPDATE_URL
  if (url && /^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/.test(url)) autoUpdater.setFeedURL({ provider: 'generic', url })
  autoUpdater.on('update-downloaded', (info) => {
    ready = info.version
    if (!win.isDestroyed()) win.webContents.send('update:ready', { version: info.version })
  })
  autoUpdater.on('error', (e) => console.error('update:', e?.message ?? e))
  const check = () => void autoUpdater.checkForUpdates().catch((e) => console.error('update check:', e?.message ?? e))
  check()
  setInterval(check, CHECK_EVERY_MS)
  return true
}

/** "Restart now": closes the app, installs the downloaded version and starts it again. */
export function installUpdateNow(): void {
  if (ready) autoUpdater.quitAndInstall(true, true)
}
