import { readFile, rename, rm } from 'node:fs/promises'
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron'
import type { Catalog } from '@catalog/schema'
import { folderFromChoice, scan, type FolderChoice, type FolderKind } from './game'
import { writePlayset } from './launcher'
import { installArchive, repairRegistryPaths, type InstalledFolder } from './install'
import { planPlayset, summarize, writePatch } from './mergepatch'
import { llClose, llDownload, llFiles, llLogin, llStatus, type LlFile } from './loverslab'
import { stopSubscribing, subscribeWorkshop } from './steam'
import { buildMergedMod, changedSince, checkMergedMod } from './mergemod'
import { checkAppUpdate, installUpdateNow, startAutoUpdate } from './appUpdate'
import { catalogStatus, getAnnouncements, getCatalog, getUploads, startCatalogCheck } from './catalog'
import { gameAhead } from '@core/version'
import { runUninstall } from './uninstall'
import { writeFile } from 'node:fs/promises'
import type { InstallInfo, Scan } from '@shared/api'
import { fileKey, pickFile } from '@shared/llfile'
import { catalogIndex } from '@shared/match'
import { resolveOverlap } from '@core/loadorder'
import { initialWindow, keepWindowState, MIN } from './windowState'

// The app's own folder (picks, LoversLab login, what it installed, launcher backups): named after the package, as in
// development – an installed app would otherwise take its product name and start without any of it.
app.setPath('userData', join(app.getPath('appData'), 'stellaris-lewd-playset-builder'))

/** The app's icon (app/resources: icon.svg is the source, render-icon.cjs makes icon.png / icon.ico); shipped next to the catalog. */
const iconFile = () => [join(process.resourcesPath ?? '', 'icon.png'), join(__dirname, '../../resources/icon.png')].find((f) => existsSync(f))

function createWindow(hidden = false): BrowserWindow {
  // the window grows with the player's interface size (a larger size in a small window would leave little room)
  const area = screen.getPrimaryDisplay().workAreaSize
  const z = (() => { try { const s = JSON.parse(readFileSync(settingsFile(), 'utf8')); if (typeof s.zoom === 'number') return s.zoom } catch { /* none kept */ } return 1 })()
  // where and how big it was last time (windowState.ts); the first start as before: 1680 × 1080 at the interface size
  const place = hidden ? { width: Math.min(area.width, Math.round(1680 * z)), height: Math.min(area.height, Math.round(1080 * z)), maximized: false } : initialWindow({ width: Math.round(1680 * z), height: Math.round(1080 * z) })
  const win = new BrowserWindow({
    ...(place.x !== undefined ? { x: place.x, y: place.y } : {}),
    width: place.width,
    height: place.height,
    useContentSize: true,
    minWidth: MIN.width,
    minHeight: MIN.height,
    // no system frame: the app draws its own title bar (renderer/src/TitleBar.tsx), as the WH3 app does
    frame: false,
    show: !hidden,
    title: 'Stellaris Lewd Playset Builder',
    backgroundColor: '#0b0d10',
    icon: iconFile(),
    // the default File / Edit / View / Window menu has nothing for players; Alt still shows it
    autoHideMenuBar: true,
    // hidden (screenshots): rendered offscreen, so it keeps painting after clicks
    // screenshot runs (development) keep their picks apart from the player's own
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, offscreen: hidden, ...(hidden ? { partition: 'persist:devtest' } : {}) }
  })
  if (!hidden) {
    if (place.maximized) win.maximize()
    // Windows adds a few pixels when it makes a frameless window on a scaled screen: set the size once more
    else { const c = win.getContentBounds(); if (c.width !== place.width || c.height !== place.height) win.setContentSize(place.width, place.height) }
    keepWindowState(win, place)
  }
  const sendMax = () => win.webContents.send('win:max', win.isMaximized())
  win.on('maximize', sendMax)
  win.on('unmaximize', sendMax)
  // the window shows the app and nothing else: a dropped link or file must not load another page into it (it would
  // get the app's API)
  // the interface size: on every load (a reload resets it), and kept when the player zooms with Ctrl + wheel
  win.webContents.on('did-finish-load', () => { void applyZoom(win) })
  win.webContents.on('zoom-changed', (_e, dir) => { const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, win.webContents.getZoomFactor() + (dir === 'in' ? 0.1 : -0.1))); win.webContents.setZoomFactor(z); void saveZoom(z).then(() => win.webContents.send('ui:zoom', { zoom: z, auto: false })) })
  win.webContents.on('before-input-event', (ev, input) => {
    if (!input.control || input.type !== 'keyDown') return
    const step = input.key === '+' || input.key === '=' ? 0.1 : input.key === '-' ? -0.1 : input.key === '0' ? 0 : undefined
    if (step === undefined) return
    ev.preventDefault()
    const z = step === 0 ? undefined : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, win.webContents.getZoomFactor() + step))
    void saveZoom(z).then(() => applyZoom(win, z)).then((r) => win.webContents.send('ui:zoom', r))
  })
  win.webContents.on('will-navigate', (ev, url) => {
    if (url === win.webContents.getURL()) return
    ev.preventDefault()
    if (/^https?:/.test(url)) void shell.openExternal(url)
  })
  // Links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  const hash = process.argv.find((a) => a.startsWith('--open='))?.slice(7)
  if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void win.loadURL(process.env.ELECTRON_RENDERER_URL + (hash ? `#${hash}` : ''))
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
  return win
}

let mainWindow: BrowserWindow | undefined

/**
 * The size of the interface: 100 % = what the Windows scaling makes of it (the app's own sizes are made for that); the
 * player can make it larger or smaller (A− / A+, Ctrl + / − / 0, Ctrl + wheel), kept in the app's settings.
 */
const settingsFile = () => join(app.getPath('userData'), 'settings.json')
const ZOOM_MIN = 0.7, ZOOM_MAX = 3
async function readSettings(): Promise<{ zoom?: number; folders?: FolderChoice }> { try { return JSON.parse(await readFile(settingsFile(), 'utf8')) } catch { return {} } }
async function applyZoom(win: BrowserWindow, zoom?: number): Promise<{ zoom: number; auto: boolean }> {
  const saved = (await readSettings()).zoom
  const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom ?? saved ?? 1))
  win.webContents.setZoomFactor(z)
  return { zoom: z, auto: zoom === undefined && saved === undefined }
}
async function saveZoom(zoom: number | undefined): Promise<void> {
  const s = await readSettings()
  if (zoom === undefined) delete s.zoom; else s.zoom = Math.round(zoom * 100) / 100
  await writeFile(settingsFile(), JSON.stringify(s, null, 1))
}

/** Calls that change something are taken only from the app's own page (never from a page that got into a window some other way). */
function ownPage(e: Electron.IpcMainInvokeEvent): void {
  const url = (e.senderFrame?.url ?? '').replace(/[#?].*$/, '')
  const ok = url.startsWith('file://') ? url.endsWith('/renderer/index.html') : !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL)
  if (!ok) throw new Error('This call is only open to the app itself.')
}

/** Mods the app installed from LoversLab: installed mod id ("local:<folder>") → catalog entry id. */
const installsFile = () => join(app.getPath('userData'), 'll-installs.json')
async function readInstalls(): Promise<Record<string, InstallInfo>> {
  // No file: nothing installed by the app yet. Any other failure is tried again and then reported – an empty list would
  // make every mod the app installed look missing or old (seen 2026-11-18 in the installed app once: "9 to download",
  // gone on the next start; that PC syncs its user folder).
  for (let i = 1; ; i++) {
    try { return JSON.parse(await readFile(installsFile(), 'utf8')) } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
      if (i >= 5) throw new Error(`The app's list of the mods it installed (${installsFile()}) could not be read: ${(e as Error).message}`)
      await new Promise((r) => setTimeout(r, 300 * i))
    }
  }
}
/** The scan with what the app installed itself – every part of the app matches installed mods to the catalog with it. */
async function fullScan(): Promise<Scan> {
  const s = await scan((await getCatalog()).game.compat, app.getPath('documents'), (await readSettings()).folders)
  const installInfo = await readInstalls()
  // registry files the app wrote with an absolute path the game cannot open (a non-ASCII Documents folder): relative now
  if (s.game.userDir) { try { const fixed = await repairRegistryPaths(s.game.userDir, new Set(Object.keys(installInfo))); if (fixed.length) console.log(`registry paths made relative: ${fixed.join(', ')}`) } catch { /* left as they are */ } }
  // one line per scan (the last 200), to find out afterwards what the app saw when something looked wrong
  const appMade = Object.keys(installInfo)
  const line = `${new Date().toISOString()} v${app.getVersion()}${app.isPackaged ? '' : ' dev'} pid ${process.pid} cwd ${process.cwd()} | documents ${app.getPath('documents')} | user dir ${s.game.userDir ?? '-'} | ` +
    `mods ${s.mods.length} (local ${s.mods.filter((m) => m.source === 'local').length}) | app installs ${appMade.length}, on disk ${appMade.filter((id) => s.mods.some((m) => m.id === id)).length} | playsets ${s.playsets.length} | ` +
    `install list ${installsFile()} ${existsSync(installsFile()) ? 'there' : 'NOT THERE'} | appData ${app.getPath('appData')} | APPDATA ${process.env.APPDATA}\n`
  try {
    const log = join(app.getPath('userData'), 'scan.log')
    const old = existsSync(log) ? (await readFile(log, 'utf8')).split('\n').filter(Boolean).slice(-199).join('\n') + '\n' : ''
    await writeFile(log, old + line)
  } catch { /* the log is a help only */ }
  return { ...s, installs: Object.fromEntries(Object.entries(installInfo).map(([k, v]) => [k, v.catalogId])), installInfo }
}
/** Appends files to one (the parts of a split archive), without holding them in memory. */
async function joinFiles(parts: string[], whole: string): Promise<void> {
  const out = createWriteStream(whole)
  for (const p of parts) await pipeline(createReadStream(p), out, { end: false })
  await new Promise<void>((done, fail) => { out.on('error', fail); out.end(done) })
}

ipcMain.handle('catalog:get', () => getCatalog())
ipcMain.handle('catalog:status', () => catalogStatus())
ipcMain.handle('announcements:get', () => getAnnouncements())
ipcMain.handle('uploads:get', () => getUploads())
// a newer release of the app (a link to its page; nothing is downloaded by itself) – not asked from a development build
ipcMain.handle('app:update', () => (app.isPackaged ? checkAppUpdate() : null))
// the installed app updates itself (appUpdate.ts): true when it does, so the renderer shows no download link
ipcMain.handle('update:auto', (e) => { const win = BrowserWindow.fromWebContents(e.sender); return win ? startAutoUpdate(win) : false })
ipcMain.handle('update:install', () => installUpdateNow())
ipcMain.handle('app:version', () => app.getVersion())
// the app's own title bar: minimize, maximize or restore, close (of the window that asks)
ipcMain.handle('win:minimize', (e) => { ownPage(e); BrowserWindow.fromWebContents(e.sender)?.minimize() })
ipcMain.handle('win:toggleMax', (e) => { ownPage(e); const w = BrowserWindow.fromWebContents(e.sender); if (w) (w.isMaximized() ? w.unmaximize() : w.maximize()) })
ipcMain.handle('win:close', (e) => { ownPage(e); BrowserWindow.fromWebContents(e.sender)?.close() })
ipcMain.handle('win:isMax', (e) => !!BrowserWindow.fromWebContents(e.sender)?.isMaximized())
ipcMain.handle('ui:getZoom', async (e) => { const win = BrowserWindow.fromWebContents(e.sender); return win ? applyZoom(win) : { zoom: 1, auto: true } })
// a number: that size; null: back to the automatic size for the screen
ipcMain.handle('ui:setZoom', async (e, zoom: number | null) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) return { zoom: 1, auto: true }
  const z = zoom === null ? undefined : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(zoom) || 1))
  await saveZoom(z)
  return applyZoom(win, z)
})
ipcMain.handle('game:scan', () => fullScan())
/**
 * A folder picked by hand (2026-11-22, a player on Linux / Proton: the user folder is not where Windows keeps it): the
 * player's pick or a known place below it, kept in settings.json; `reset` goes back to the automatic search.
 */
const FOLDER_TITLES: Record<FolderKind, string> = {
  gameDir: 'Choose the Stellaris game folder (it holds launcher-settings.json)',
  workshopDir: 'Choose the Workshop folder of Stellaris (steamapps/workshop/content/281990)',
  userDir: 'Choose the Stellaris user folder (Paradox Interactive/Stellaris – it holds "mod" and launcher-v2.sqlite)'
}
const FOLDER_HINTS: Record<FolderKind, string> = {
  gameDir: 'no launcher-settings.json in it or in steamapps/common/Stellaris below it',
  workshopDir: 'no Workshop items in it (folders named by their number) and no 281990 folder below it',
  userDir: 'no "mod" folder, launcher-v2.sqlite or settings.txt in it or in Paradox Interactive/Stellaris below it'
}
ipcMain.handle('folders:choose', async (e, kind: FolderKind, reset: boolean) => {
  ownPage(e)
  if (!(kind in FOLDER_TITLES)) throw new Error('Unknown folder.')
  const s = await readSettings()
  if (reset) {
    if (s.folders) { delete s.folders[kind]; if (!Object.keys(s.folders).length) delete s.folders }
    await writeFile(settingsFile(), JSON.stringify(s, null, 1))
    return {}
  }
  const win = BrowserWindow.fromWebContents(e.sender) ?? mainWindow
  const current = s.folders?.[kind] ?? (await scan(undefined, app.getPath('documents'), s.folders)).game[kind]
  const opts: Electron.OpenDialogOptions = { title: FOLDER_TITLES[kind], properties: ['openDirectory', 'dontAddToRecent'], ...(current ? { defaultPath: current } : {}) }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (r.canceled || !r.filePaths[0]) return { canceled: true }
  const dir = folderFromChoice(kind, r.filePaths[0])
  if (!dir) return { error: `That does not look like it: ${FOLDER_HINTS[kind]}.` }
  s.folders = { ...s.folders, [kind]: dir }
  await writeFile(settingsFile(), JSON.stringify(s, null, 1))
  return { dir }
})
ipcMain.handle('ll:status', () => llStatus())
ipcMain.handle('ll:login', () => llLogin(mainWindow))
/**
 * Installs a catalog entry from LoversLab: picks its file on the file page (the entry's file name, else the only file,
 * else the player's choice `fileUrl`), downloads it with the app's LoversLab session, unpacks it and installs its mod
 * folder(s) into the Stellaris mod folder (see install.ts).
 */
// one install at a time: downloads share the LoversLab session, and the list of installs is one file
let llQueue: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = llQueue.then(job, job)
  llQueue = run.catch(() => undefined)
  return run
}
// subscribing to Workshop items through Steam (the player's own Steam client and account)
ipcMain.handle('steam:subscribe', (e, ids: string[]) => { ownPage(e); return subscribeWorkshop((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && /^\d{6,12}$/.test(x)), e.sender) })
ipcMain.handle('steam:stop', (e) => { ownPage(e); return stopSubscribing() })
ipcMain.handle('ll:install', (e, catalogId: string, opts: { fileUrl?: string; file?: string; extras?: string[] } = {}) => oneAtATime(async () => {
  ownPage(e)
  const { fileUrl } = opts
  const catalog = await getCatalog()
  const entry = catalog.mods.find((m) => m.id === catalogId)
  const src = entry?.sources.find((x) => x.site === 'loverslab')
  if (!entry || !src || src.site !== 'loverslab') throw new Error(`${catalogId} is not a LoversLab mod.`)
  const s = await fullScan()
  if (!s.game.userDir) throw new Error('The Stellaris user folder (Documents/Paradox Interactive/Stellaris) was not found – choose it under Game.')
  const userDir = s.game.userDir
  const send = (phase: string, received = 0, total = 0) => e.sender.send('ll:progress', { catalogId, phase, received, total })
  send('looking for the file')
  const { needsLogin, files } = await llFiles(src.fileId)
  if (needsLogin) return { needsLogin: true }
  // the chosen variant, else the catalog's file of this page (curator/ll-files.ts); a mod that is a folder inside the
  // page's main download (LV Tempting Tides' patches) comes with that download
  const page = src.folder && catalogId.includes('/') ? catalog.mods.find((m) => m.id === catalogId.slice(0, catalogId.indexOf('/'))) : undefined
  const wanted = opts.file ?? entry.download?.file ?? src.fileName ?? page?.download?.file
  let file: LlFile | undefined = fileUrl ? files.find((f) => f.url === fileUrl) : undefined
  // is it the very file the catalog names (then the catalog's version belongs to it)?
  let asInCatalog = false
  if (!file && src.attachment && !opts.file) {
    // posted in the support thread, not on the file page: only that link is the mod – never a file of the page
    if (!/^https:\/\/www\.loverslab\.com\//.test(src.attachment)) throw new Error(`${entry.name}: the catalog's link is not a LoversLab link.`)
    file = { name: src.fileName ?? 'attachment', url: src.attachment }
    asInCatalog = true
  }
  if (!file && wanted) {
    const picked = pickFile(files, wanted, entry.download?.size)
    if (picked.file) { file = picked.file; asInCatalog = picked.exact }
    else if (picked.choose) return { choose: picked.choose }
  }
  // no file name in the catalog: the one file whose name starts like the mod's and carries today's version
  // ("Lustful Void 0.8.0.2 (4.5+).zip" for Lustful Void 0.8.0.2 – not the advisors, older versions or the overwrites)
  if (!file && !wanted && entry.latestVersion) {
    const start = fileKey(entry.name).replace(/\d.*$/, '').slice(0, 10)
    const fits = files.filter((f) => f.name.includes(entry.latestVersion!) && fileKey(f.name).startsWith(start))
    if (fits.length === 1) { file = fits[0]; asInCatalog = true }
  }
  // a page with one file: that file – for the page's own entry, or a mod that is a folder inside the page's download
  if (!file && files.length === 1 && (!catalogId.includes('/') || src.folder)) file = files[0]
  if (!file) return { choose: files }
  const dlDir = join(app.getPath('userData'), 'downloads', `ll-${src.fileId}`)
  const installs = await readInstalls()
  const at = new Date().toISOString()
  const installed: InstalledFolder[] = []
  // every installed folder is noted right away: when a later part fails, the next try knows what is already there
  const note = async (list: InstalledFolder[], fileName: string, role: InstallInfo['role']) => {
    for (const i of list) installs[i.id] = { catalogId, file: fileName, at, role }
    // written next to it and moved into place: a read meanwhile sees the old list or the new one, never half of it
    await writeFile(`${installsFile()}.writing`, JSON.stringify(installs, null, 1))
    await rename(`${installsFile()}.writing`, installsFile())
    installed.push(...list)
  }
  try {
    send('downloading')
    let archive = await llDownload(file.url, dlDir, (r, t) => send('downloading', r, t))
    // a split archive ("….7z.001", ".002", …): the other parts are the entry's required files – download them and put the
    // parts together in order into one archive before unpacking
    const usedParts = new Set<string>()
    if (/\.\d{3}$/.test(file.name)) {
      const stem = file.name.replace(/\.\d{3}$/, '')
      const parts = files.filter((f) => f.name.startsWith(stem + '.') && /\.\d{3}$/.test(f.name) && f.name !== file!.name).sort((x, y) => x.name.localeCompare(y.name))
      const paths = [archive]
      for (const part of parts) {
        send(`downloading ${part.name}`)
        paths.push(await llDownload(part.url, dlDir, (r, t) => send(`downloading ${part.name}`, r, t)))
        usedParts.add(part.name)
      }
      const whole = join(dlDir, `joined-${stem.replace(/[^\w.() -]/g, '_')}`)
      await joinFiles(paths, whole)
      archive = whole
    }
    send('installing')
    await note(await installArchive(archive, userDir, src.folder ? [src.folder] : undefined, asInCatalog ? entry.latestVersion : undefined, entry.name), file.name, 'main')
    // files the mod needs from the same page (always), then the chosen extras: each installed like the main file and
    // remembered for the same entry
    const more: [string, InstallInfo['role']][] = [...(entry.download?.required ?? []).map((r) => [r.file, 'required'] as [string, InstallInfo['role']]), ...(opts.extras ?? []).map((x) => [x, 'extra'] as [string, InstallInfo['role']])]
    for (const [name, role] of more) {
      if (usedParts.has(name)) continue
      const extra = files.find((f) => f.name === name)
      if (!extra) { if (role === 'required') throw new Error(`${name}, which ${entry.name} needs, is no longer on its page.`); continue }
      send(`downloading ${name}`)
      const arc = await llDownload(extra.url, dlDir, (r, t) => send(`downloading ${name}`, r, t))
      send(`installing ${name}`)
      await note(await installArchive(arc, userDir), name, role)
    }
  } finally {
    // the downloaded archives are not kept
    await rm(dlDir, { recursive: true, force: true }).catch(() => undefined)
  }
  send('done')
  return { installed }
}))
ipcMain.handle('launcher:writePlayset', async (e, name: string, modIds: string[], replace?: string) => {
  ownPage(e)
  const s = await fullScan()
  if (!s.game.userDir) throw new Error('The Stellaris user folder (Documents/Paradox Interactive/Stellaris) was not found – choose it under Game.')
  const byId = new Map(s.mods.map((m) => [m.id, m]))
  const mods = modIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => !!m)
  return writePlayset(join(s.game.userDir, 'launcher-v2.sqlite'), join(app.getPath('userData'), 'launcher-backups'), name, mods, typeof replace === 'string' ? replace : undefined)
})
ipcMain.handle('merge:plan', async (e, modIds: string[], choices: Record<string, string>) => {
  const catalog = await getCatalog()
  const s = await fullScan()
  return summarize(await planPlayset(catalog, s, modIds, choices, (done, total) => e.sender.send('merge:progress', { done, total })))
})
ipcMain.handle('merge:write', async (e, modIds: string[], choices: Record<string, string>, playsetName: string, newerGame?: boolean) => {
  ownPage(e)
  const catalog = await getCatalog()
  const s = await fullScan()
  if (!s.game.userDir) throw new Error('The Stellaris user folder (Documents/Paradox Interactive/Stellaris) was not found – choose it under Game.')
  // a newer game version than the catalog's (4.6 against 4.5.4): only with the player's yes
  if (gameAhead(s.game.version?.raw, catalog.game.version) === 'minor' && newerGame !== true)
    throw new Error(`Your game is Stellaris ${s.game.version!.raw}; the merge patch is made for ${catalog.game.version}. Go back to ${catalog.game.version} or write it anyway.`)
  const plan = await planPlayset(catalog, s, modIds, choices, (done, total) => e.sender.send('merge:progress', { done, total }))
  return writePatch(plan, s.game.userDir, playsetName)
})
// one mod from the playset's mods in load order (the files the game would read), for faster loading
ipcMain.handle('mergemod:build', async (e, modIds: string[], playsetName: string, confirmed?: boolean) => {
  ownPage(e)
  const s = await fullScan()
  if (!s.game.userDir) throw new Error('The Stellaris user folder (Documents/Paradox Interactive/Stellaris) was not found – choose it under Game.')
  const byId = new Map(s.mods.map((m) => [m.id, m]))
  const mods = modIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => !!m)
  if (mods.length !== modIds.length) throw new Error(`${modIds.length - mods.length} of the mods are not installed – install them first.`)
  // a merged mod is never made from a merged mod (it would hold everything twice)
  if (mods.some((m) => m.made === 'merged-mod')) throw new Error('One of these mods is a merged mod the app built – take it out of the playset first.')
  return buildMergedMod(mods, s.game.userDir, String(playsetName || 'Playset'), (done, total) => { if (!e.sender.isDestroyed()) e.sender.send('mergemod:progress', { done, total }) }, { confirmed: confirmed === true, gameDir: s.game.gameDir })
})
// whether a merged mod still is what the game would read from these mods (Steam updates mods by itself)
ipcMain.handle('mergemod:check', async (_e, modIds: string[], mergedId: string) => {
  const s = await fullScan()
  const byId = new Map(s.mods.map((m) => [m.id, m]))
  const merged = byId.get(String(mergedId))
  const mods = modIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => !!m)
  if (!merged || merged.made !== 'merged-mod' || mods.length !== modIds.length) return undefined
  return checkMergedMod(mods, merged.dir, s.game.gameDir)
})
// mods updated since a time (the merged mod or the merge patch was built then)
ipcMain.handle('mods:changedSince', async (_e, modIds: string[], since: number) => {
  const s = await fullScan()
  const byId = new Map(s.mods.map((m) => [m.id, m]))
  return changedSince(modIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => !!m), Number(since) || 0)
})
ipcMain.handle('shell:openExternal', (_e, url: string) => {
  if (/^https?:\/\//.test(url)) return shell.openExternal(url)
  // a Workshop page in the Steam client (where the player is logged in): only this one form
  if (/^steam:\/\/url\/CommunityFilePage\/\d{6,12}$/.test(url)) return shell.openExternal(url)
  // Stellaris in the Steam library (to change its version under Properties → Betas)
  if (url === 'steam://nav/games/details/281990') return shell.openExternal(url)
})

// Windows groups the taskbar button and shows the icon by this id
if (process.platform === 'win32') app.setAppUserModelId('app.stellaris-lewd-playset-builder')

app.whenReady().then(async () => {
  // --uninstall: the questions of a clean uninstall, started by the Windows uninstaller or the portable app's uninstall
  // exe (main/uninstall.ts); no window, the exit code says what the caller does next
  if (process.argv.includes('--uninstall') || process.argv.includes('--uninstall-dry')) {
    const code = await runUninstall({ scan: fullScan, installs: readInstalls, installsFile: installsFile(), userData: app.getPath('userData'), dry: process.argv.includes('--uninstall-dry') })
      .catch((e) => { console.error(e); return 3 }) // 3: the uninstaller asks about the data folder itself
    app.exit(code)
    return
  }
  // the catalog updates itself apart from the app's releases (main/catalog.ts): at start and every two hours
  const toAppWindows = (channel: string) => { for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.getURL().includes('loverslab.com')) w.webContents.send(channel) }
  startCatalogCheck(() => toAppWindows('catalog:newer'), () => toAppWindows('announcements:changed'))
  // --selftest: load the catalog and scan the game without a window, print a summary, quit (checks after a change).
  if (process.argv.includes('--selftest')) {
    try {
      const catalog = await getCatalog()
      const s = await fullScan()
      console.log(JSON.stringify({
        catalog: { game: catalog.game.version, mods: catalog.mods.length },
        game: { version: s.game.version?.raw, dir: s.game.gameDir, problems: s.game.problems },
        mods: s.mods.length,
        declared: Object.fromEntries(['current', 'outdated', 'newer', 'no-version'].map((k) => [k, s.mods.filter((m) => m.status === k).length])),
        playsets: s.playsets.map((p) => `${p.name} (${p.mods.length}, ${p.mods.filter((m) => !m.id).length} not on disk)`),
        overlaps: playsetOverlaps(catalog, s)
      }, null, 1))
      app.exit(0)
    } catch (e) {
      console.error(e)
      app.exit(1)
    }
    return
  }
  // --ll-filelists=<out.json>: the file lists of all LoversLab pages in the catalog, read with the app's LoversLab login
  // (for the curator: which file of a page is the mod, which are variants – curator/ll-files.ts)
  // the switches below are tools for the curator and for checking the app: not in a packaged app
  const dev = !app.isPackaged
  const lists = dev ? process.argv.find((a) => a.startsWith('--ll-filelists='))?.slice(15) : undefined
  if (lists) {
    const { writeFile: write } = await import('node:fs/promises')
    const catalog = await getCatalog()
    // --ll-only=<id>,<id>: only these pages (also pages the catalog does not know yet)
    const only = process.argv.find((a) => a.startsWith('--ll-only='))?.slice(10).split(',').map(Number).filter(Boolean)
    const ids = only?.length ? only : [...new Set(catalog.mods.flatMap((m) => m.sources.flatMap((s) => (s.site === 'loverslab' ? [s.fileId] : []))))]
    // the file lists need a login (a guest sees the login form instead): open the login window when there is none
    if (!(await llStatus()).loggedIn) {
      console.log('not logged in to LoversLab – opening the login window')
      if (!(await llLogin())) { console.log('login window closed without a login'); app.exit(1); return }
    }
    const out: Record<number, unknown> = {}
    for (const id of ids) {
      // `read`: when the list was read – a page uploaded again after it is a new upload for the daily check (catalog/check-uploads.mjs)
      try { out[id] = { ...(await llFiles(id)), read: new Date().toISOString() } } catch (e) { out[id] = { error: (e as Error).message } }
      if (Object.keys(out).length % 25 === 0) console.log(`${Object.keys(out).length} of ${ids.length}`)
      await new Promise((r) => setTimeout(r, 400))
    }
    await write(lists, JSON.stringify(out, null, 1))
    console.log(`file lists of ${ids.length} pages written to ${lists}`)
    app.exit(0)
    return
  }
  // --ll-save=<url>|<file>: saves a LoversLab page's HTML as the app's session sees it (to build and test the weekly check's
  // parser against real pages; catalog/check-uploads.mjs)
  const llSave = dev ? process.argv.find((a) => a.startsWith('--ll-save='))?.slice(10) : undefined
  if (llSave) {
    const [url, file] = llSave.split('|')
    const { writeFile: write } = await import('node:fs/promises')
    const { llHtml } = await import('./loverslab')
    await write(file, await llHtml(url))
    console.log(`saved ${url} to ${file}`)
    app.exit(0)
    return
  }
  // --merge-plan=<launcher playset name>: plans the merge patch for an existing launcher playset and prints the summary
  // (reads only; a check of the app's merge patch against curator/merge-patch.ts)
  const mergeArg = process.argv.find((a) => a.startsWith('--merge-plan='))?.slice(13)
  if (mergeArg) {
    try {
      const catalog = await getCatalog()
      const s = await fullScan()
      const ps = s.playsets.find((p) => p.name === mergeArg)
      if (!ps) throw new Error(`no launcher playset "${mergeArg}" (${s.playsets.map((p) => p.name).join(', ')})`)
      const t = Date.now()
      const plan = summarize(await planPlayset(catalog, s, ps.mods.filter((m) => m.enabled && m.id).map((m) => m.id!), {}, () => {}))
      console.log(JSON.stringify({ seconds: Math.round((Date.now() - t) / 1000), repairs: { mods: plan.repairs.mods, files: plan.repairs.files, rules: plan.repairs.rules.map((r) => `${r.id} ${r.places}`) }, mods: plan.mods, objects: plan.objects, summary: plan.summary, problems: plan.problems, decisions: plan.decisions.length, example: plan.decisions[0] && { ...plan.decisions[0], versions: plan.decisions[0].versions.mods.map((m) => `${m.label}: ${m.text.length} chars`) } }, null, 1))
      app.exit(0)
    } catch (e) { console.error(e); app.exit(1) }
    return
  }
  // --ll-fetch=<plan.json> [--ll-out=<dir>]: downloads and unpacks the curator's planned LoversLab files for the
  // catalog's analysis (curator/fetch-plan.ts; default out: the plan's folder)
  const fetchArg = dev ? process.argv.find((a) => a.startsWith('--ll-fetch='))?.slice(11) : undefined
  if (fetchArg) {
    const { fetchPlan } = await import('./fetch')
    const { dirname, resolve } = await import('node:path')
    try {
      if (!(await llStatus()).loggedIn) {
        console.log('not logged in to LoversLab – opening the login window')
        if (!(await llLogin())) { console.log('login window closed without a login'); app.exit(1); return }
      }
      // absolute: Electron's download items need an absolute save path (a relative one never finishes)
      await fetchPlan(resolve(fetchArg), resolve(process.argv.find((a) => a.startsWith('--ll-out='))?.slice(9) ?? dirname(fetchArg)), (s) => console.log(s))
      app.exit(0)
    } catch (e) { console.error(e); app.exit(1) }
    return
  }
  // --screenshot=<file.png> [--open=wizard/species?picks=…] [--wait=<ms>] [--size=<w>x<h>]: renders the window hidden, saves a
  // picture, quits (--size: the content's size, for checking narrow and wide windows)
  const shot = dev ? process.argv.find((a) => a.startsWith('--screenshot='))?.slice(13) : undefined
  if (shot) {
    const win = createWindow(true)
    const size = /^(\d+)x(\d+)$/.exec(process.argv.find((a) => a.startsWith('--size='))?.slice(7) ?? '')
    if (size) win.setContentSize(Number(size[1]), Number(size[2]))
    // a hidden window is throttled and stops painting: the picture would show an old frame
    win.webContents.setBackgroundThrottling(false)
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, Number(process.argv.find((a) => a.startsWith('--wait='))?.slice(7) ?? 6000)))
      // --exec=<javascript>: run in the page before the picture (clicks for checking dialogs and the like), then wait 1.5 s
      const script = process.argv.find((a) => a.startsWith('--exec='))?.slice(7)
      if (script) { console.log("exec:", await win.webContents.executeJavaScript(script).catch((e) => `failed: ${e}`)); await new Promise((r) => setTimeout(r, 1500)) }
      const { writeFile } = await import('node:fs/promises')
      win.webContents.invalidate()
      await new Promise((r) => setTimeout(r, 300))
      await writeFile(shot, (await win.webContents.capturePage()).toPNG())
      app.exit(0)
    })
    return
  }
  mainWindow = createWindow()
  // the hidden LoversLab page is a window too: without this the app would keep running unseen after its window is closed
  mainWindow.on('closed', () => { mainWindow = undefined; llClose(); stopSubscribing(); if (process.platform !== 'darwin') app.quit() })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/** Self-test: the overlaps inside each launcher playset with its order applied (same logic as the "Your mods" tab). */
function playsetOverlaps(catalog: Catalog, s: Scan): Record<string, string> {
  const lookup = catalogIndex(catalog, s.installs)
  const byId = new Map(s.mods.map((m) => [m.id, m]))
  const out: Record<string, string> = {}
  for (const p of s.playsets) {
    const order = p.mods.filter((e) => e.enabled && e.id).map((e) => lookup(byId.get(e.id!)!)?.id).filter((id): id is string => !!id)
    const pos = new Map(order.map((id, i) => [id, i]))
    let pairs = 0, wrong = 0, undecided = 0
    for (const o of catalog.overlaps ?? []) {
      if (!pos.has(o.a) || !pos.has(o.b)) continue
      pairs++
      const aFirst = pos.get(o.a)! < pos.get(o.b)!
      if (o.meantAfter && o.meantAfter !== (aFirst ? o.b : o.a)) wrong++
      undecided += resolveOverlap(o.groups, aFirst).filter((g) => !g.winner).reduce((x, g) => x + g.count, 0)
    }
    out[p.name] = `${order.length} catalog mods, ${pairs} overlapping pairs, ${wrong} in an unintended order, ${undecided} overlaps without a known winner`
  }
  return out
}
