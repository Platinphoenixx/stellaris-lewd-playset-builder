import { BrowserWindow, session, type DownloadItem } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * LoversLab inside the app: plain HTTP requests get a Cloudflare 403 and downloads need a login, so everything runs in a
 * real Chromium session of the app ("persist:loverslab", kept between starts). The player logs in once in a window of
 * the app; file lists and downloads then use that session. Nothing is sent anywhere else.
 */
const PARTITION = 'persist:loverslab'
const BASE = 'https://www.loverslab.com'
let page: BrowserWindow | undefined

/** The LoversLab session gets nothing but the web: no camera, microphone, notifications, location, … – set once. */
let hardened = false
function llSession() {
  const s = session.fromPartition(PARTITION)
  if (!hardened) {
    hardened = true
    s.setPermissionRequestHandler((_wc, _permission, answer) => answer(false))
    s.setPermissionCheckHandler(() => false)
  }
  return s
}
/** Closes the hidden LoversLab page (when the app's window closes – it would keep the app running unseen). */
export function llClose(): void {
  if (page && !page.isDestroyed()) page.destroy()
  page = undefined
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A hidden window on a LoversLab page – fetches made inside it carry the session's cookies and Cloudflare clearance. */
async function llPage(): Promise<BrowserWindow> {
  if (page && !page.isDestroyed()) return page
  llSession()
  const p = new BrowserWindow({ show: false, webPreferences: { partition: PARTITION, sandbox: true } })
  // a page nobody sees: silent, and it opens no further windows
  p.webContents.setAudioMuted(true)
  p.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // a page that did not load (offline) is not kept: the next call tries again
  try { await p.loadURL(`${BASE}/files/category/192-stellaris/`) } catch (e) { p.destroy(); throw new Error(`LoversLab could not be reached: ${(e as Error).message}`) }
  page = p
  // Cloudflare's "Just a moment…" check finishes by itself in a real browser
  for (let i = 0; i < 30 && /just a moment/i.test(page.getTitle()); i++) await sleep(1000)
  return page
}

export async function llStatus(): Promise<{ loggedIn: boolean; user?: string }> {
  const p = await llPage()
  await p.reload()
  for (let i = 0; i < 30 && /just a moment/i.test(p.getTitle()); i++) await sleep(1000)
  return p.webContents.executeJavaScript(`(() => { const u = document.querySelector('#elUserLink'); return { loggedIn: !!u, user: u ? u.textContent.trim() : undefined } })()`)
}

/** Opens the LoversLab login page in a window of the app; resolves when the player is logged in or closes it. */
export function llLogin(parent?: BrowserWindow): Promise<boolean> {
  llSession()
  return new Promise((done) => {
    const win = new BrowserWindow({ width: 1000, height: 800, parent, title: 'Log in to LoversLab', webPreferences: { partition: PARTITION, sandbox: true } })
    win.setMenuBarVisibility(false)
    win.webContents.setAudioMuted(true)
    let finished = false
    const finish = (ok: boolean) => { if (finished) return; finished = true; clearInterval(timer); if (!win.isDestroyed()) win.close(); page?.destroy(); page = undefined; done(ok) }
    const timer = setInterval(async () => {
      if (win.isDestroyed()) return finish(false)
      try {
        const ok = await win.webContents.executeJavaScript(`!!document.querySelector('#elUserLink')`)
        if (ok) finish(true)
      } catch { /* page still loading */ }
    }, 1500)
    win.on('closed', () => finish(false))
    void win.loadURL(`${BASE}/login/`)
  })
}

/** A LoversLab page's HTML, read inside the session (for the curator: what the daily upload check parses – development only). */
export async function llHtml(url: string): Promise<string> {
  const p = await llPage()
  return p.webContents.executeJavaScript(`fetch(${JSON.stringify(url)}, { credentials: 'include' }).then((r) => r.text())`)
}

export interface LlFile { name: string; size?: string; url: string }

/** The same address, however it is written (order of the query's parts, an encoded character, a #fragment). */
export function sameAddress(a: string, b: string): boolean {
  try {
    const x = new URL(a), y = new URL(b)
    const query = (u: URL) => [...u.searchParams].map(([k, v]) => `${k}=${v}`).sort().join('&')
    return x.host === y.host && decodeURIComponent(x.pathname) === decodeURIComponent(y.pathname) && query(x) === query(y)
  } catch { return a === b }
}

/**
 * The files of a LoversLab file page: `?do=download` answers either the file itself (one file) or a page listing the
 * files with their own download links. Read inside the LoversLab page; a file answer is cut off after its headers.
 */
export async function llFiles(fileId: number): Promise<{ needsLogin: boolean; files: LlFile[] }> {
  const p = await llPage()
  const url = `${BASE}/files/file/${fileId}-x/?do=download`
  return p.webContents.executeJavaScript(`(async () => {
    const ctrl = new AbortController()
    const r = await fetch(${JSON.stringify(url)}, { signal: ctrl.signal, credentials: 'include' })
    const type = r.headers.get('content-type') || ''
    if (!type.includes('text/html')) {
      const cd = r.headers.get('content-disposition') || ''
      const name = decodeURIComponent((cd.match(/filename\\*=UTF-8''([^;]+)/i) || cd.match(/filename="?([^";]+)/i) || [, 'download'])[1])
      ctrl.abort()
      return { needsLogin: false, files: [{ name, url: r.url }] }
    }
    const html = await r.text()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    if (doc.querySelector('#elSignInLink, form[action*="login"]') && !doc.querySelector('#elUserLink')) return { needsLogin: true, files: [] }
    const files = [...doc.querySelectorAll('a[href*="do=download"][href*="r="]')].map((a) => {
      const item = a.closest('li, .ipsDataItem, tr') || a.parentElement
      const title = item && item.querySelector('.ipsDataItem_title, h4, .ipsType_break')
      const meta = item && item.querySelector('.ipsDataItem_meta, .ipsType_light')
      return { name: (title ? title.textContent : a.textContent).trim(), size: meta ? meta.textContent.trim() : undefined, url: new URL(a.getAttribute('href'), location.href).href }
    })
    const seen = new Set()
    return { needsLogin: false, files: files.filter((f) => !seen.has(f.url) && seen.add(f.url)) }
  })()`)
}

/**
 * Downloads a LoversLab file with the session into `dir`; reports progress. Only the download this call asked for is
 * taken (by its address); when none starts within a minute – a login page or an error page came instead – it gives up.
 */
export async function llDownload(url: string, dir: string, progress: (received: number, total: number) => void): Promise<string> {
  await mkdir(dir, { recursive: true })
  const s = llSession()
  return new Promise((done, fail) => {
    const giveUp = setTimeout(() => { s.removeListener('will-download', onDownload); fail(new Error('LoversLab did not send a file (not logged in any more, or the file is gone).')) }, 60_000)
    const onDownload = (_e: unknown, item: DownloadItem) => {
      // another download of this session (the player clicked one in the login window): not ours
      if (!item.getURLChain().some((u) => sameAddress(u, url))) return
      clearTimeout(giveUp)
      s.removeListener('will-download', onDownload)
      const target = join(dir, item.getFilename().replace(/[<>:"/\\|?*]/g, '_'))
      item.setSavePath(target)
      // no progress for 2 minutes: give up instead of waiting forever
      let last = Date.now()
      const watch = setInterval(() => { if (Date.now() - last > 120_000) item.cancel() }, 10_000)
      item.on('updated', () => { last = Date.now(); progress(item.getReceivedBytes(), item.getTotalBytes()) })
      item.once('done', (_ev, state) => { clearInterval(watch); state === 'completed' ? done(target) : fail(new Error(`Download ${state}: ${item.getFilename()}`)) })
    }
    s.on('will-download', onDownload)
    s.downloadURL(url)
  })
}
