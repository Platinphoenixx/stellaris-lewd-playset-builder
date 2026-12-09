import { useEffect, useState } from 'react'
import type { Catalog } from '@catalog/schema'
import { SUPPORT_URL, type Scan } from '@shared/api'
import icon from '../../../resources/icon.png'
import { CatalogView } from './CatalogView'
import { InstalledView } from './InstalledView'
import { GameView } from './GameView'
import { GameChangesView } from './GameChangesView'
import { WizardView } from './WizardView'
import { GameUpdateWarning } from './GameUpdateWarning'
import { FolderWarning } from './FolderWarning'
import { SupportedVersionLine } from './SupportedVersion'
import { Announcements } from './Announcements'
import { compareGameVersions } from '@core/version'

type Tab = 'wizard' | 'catalog' | 'installed' | 'changes' | 'game'
const TABS: { id: Tab; label: string }[] = [
  { id: 'wizard', label: 'Build your playset' },
  { id: 'catalog', label: 'Catalog' },
  { id: 'installed', label: 'Your mods' },
  { id: 'changes', label: 'Game changes' },
  { id: 'game', label: 'Game' }
]

// "#wizard/<step>?picks=id,id" opens a tab (and wizard step) directly – used by the --screenshot check
const hash = (() => {
  const m = window.location.hash.match(/^#(\w+)(?:\/([\w-]+))?(?:\?picks=(.*))?$/)
  return m ? { tab: m[1] as Tab, step: m[2], picks: m[3] ? decodeURIComponent(m[3]).split(',') : undefined } : undefined
})()

export function App() {
  const [tab, setTab] = useState<Tab>(hash && TABS.some((t) => t.id === hash.tab) ? hash.tab : 'wizard')
  const [catalog, setCatalog] = useState<Catalog>()
  // a newer catalog downloaded while the app runs: used from the next start (main/catalog.ts)
  const [catalogNewer, setCatalogNewer] = useState(false)
  useEffect(() => window.api.onCatalogNewer?.(() => setCatalogNewer(true)), [])
  const [scan, setScan] = useState<Scan>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    window.api.getCatalog().then(setCatalog, (e: Error) => setError(e.message))
    void window.api.catalogStatus?.().then((s) => setCatalogNewer(s.newerReady), () => undefined)
    window.api.scan().then(setScan, (e: Error) => setError(e.message))
  }, [])

  // older than the catalog's version: a note; newer (the game was updated): the warning below, very prominent
  const outdatedGame = scan?.game.version && catalog && scan.game.version.compat !== catalog.game.compat && compareGameVersions(scan.game.version.raw, catalog.game.version) < 0
  const newerGame = !!scan?.game.version && !!catalog && compareGameVersions(scan.game.version.raw, catalog.game.version) > 0
  // adults only: asked once per viewer (kept in this app's storage)
  const [adult, setAdult] = useState(() => { try { return localStorage.getItem('app.adult') === 'yes' || !!hash } catch { return false } })
  const confirmAdult = () => { setAdult(true); try { localStorage.setItem('app.adult', 'yes') } catch { /* asked again next time */ } }
  // blurred pictures (a screen others can see), kept per viewer
  const [blur, setBlur] = useState(() => { try { return localStorage.getItem('app.blur') === 'yes' } catch { return false } })
  const setBlurKept = (b: boolean) => { setBlur(b); try { localStorage.setItem('app.blur', b ? 'yes' : 'no') } catch { /* not kept */ } }
  const [update, setUpdate] = useState<{ version: string; url: string } | null>(null)
  const [updateReady, setUpdateReady] = useState<string>()
  const [version, setVersion] = useState<string>()
  useEffect(() => {
    // the installed app updates itself (downloads in the background, installs on close); the portable exe and a build
    // from source get the link to the release page
    const off = window.api.onUpdateReady?.((u) => setUpdateReady(u.version))
    void (window.api.autoUpdate?.() ?? Promise.resolve(false)).then((auto) => { if (!auto) void window.api.appUpdate?.().then(setUpdate, () => undefined) }, () => undefined)
    void window.api.appVersion?.().then(setVersion, () => undefined)
    return () => off?.()
  }, [])

  return (
    <div className={blur ? 'app blur-pictures' : 'app'}>
      {!adult && (
        <div className="gate" role="dialog" aria-modal="true" aria-labelledby="gate-title">
          <div className="gate-box">
            <img src={icon} alt="" width={72} height={72} />
            <h1 id="gate-title">Stellaris Lewd Playset Builder</h1>
            <p>This app is about adult mods for Stellaris: it shows sexual content, in pictures and in words. It is for adults only.</p>
            <p className="muted small">Beta version – things may still break. It changes nothing in your game or your mods without you clicking it, and backs up the launcher's database before it writes a playset.</p>
            <div className="gate-actions">
              <button className="btn primary" onClick={confirmAdult}>I am 18 or older</button>
              <button className="btn ghost" onClick={() => window.close()}>Leave</button>
            </div>
          </div>
        </div>
      )}
      {adult && <GameUpdateWarning installed={scan?.game.version?.raw} target={catalog?.game.version} />}
      {updateReady && (
        <div className="banner info">
          Version {updateReady} is downloaded and is installed when you close the app.{' '}
          <button className="btn small primary" onClick={() => void window.api.installUpdate()}>Restart now</button>
        </div>
      )}
      {update && !updateReady && (
        <div className="banner info">
          Version {update.version} is out. <a href={update.url} onClick={(e) => { e.preventDefault(); void window.api.openExternal(update.url) }}>Get it on its release page</a> – this copy of the app (the portable exe or the Linux folder) does not update itself.
        </div>
      )}
      <header className="top">
        <button className="brand" onClick={() => setTab('wizard')} title="Build your playset">
          <img className="logo" src={icon} alt="" width={30} height={30} />
          <span>Lewd Playset Builder</span>
          <span className="alpha" title={version ? `Version ${version}` : undefined}>Beta</span>
        </button>
        <span className="version">
          {catalog ? <SupportedVersionLine catalog={catalog} scan={scan} /> : ''}
          {catalogNewer && <span className="good-text" title="It was downloaded while the app runs"> · newer catalog ready – restart the app</span>}
        </span>
        <nav aria-label="More">
          {TABS.map((t) => (
            <button key={t.id} className={t.id === tab ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <label className="blur-toggle" title="Blur the mods' pictures (for a screen others can see)">
          <input type="checkbox" checked={blur} onChange={(e) => setBlurKept(e.target.checked)} /> Blur pictures
        </label>
        <ZoomControl />
        <a className="support" href={SUPPORT_URL} title="Support the app on Ko-fi" onClick={(e) => { e.preventDefault(); void window.api.openExternal(SUPPORT_URL) }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.5h2c.7-1.3 2.2-2.5 4.3-2.5 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" /></svg>
          Support on Ko-fi
        </a>
      </header>
      {outdatedGame && (
        <div className="banner warn">
          Your game is {scan!.game.version!.raw}; the catalog is checked against {catalog!.game.version}. Everything here
          is about the newest version.
        </div>
      )}
      {catalog && <Announcements catalog={catalog} scan={scan} appVersion={version} />}
      {error && <div className="banner error">{error}</div>}
      {scan && <FolderWarning key={`${scan.game.userDir}|${scan.game.workshopDir}|${scan.game.gameDir}`} game={scan.game} onGameTab={tab === 'game'} />}
      {scan && tab !== 'game' && (!scan.game.userDir || !scan.game.gameDir || scan.game.problems.some((p) => p.includes('you chose'))) && (
        <div className="banner warn">
          {!scan.game.userDir ? 'The Stellaris user folder was not found – the app cannot see your local mods and launcher playsets or install anything.' : !scan.game.gameDir ? 'Stellaris was not found.' : 'A folder you chose is no longer there.'}{' '}
          <button className="btn small" onClick={() => setTab('game')}>Choose the folders</button>
        </div>
      )}
      <main className={tab === 'wizard' ? 'wiz-host' : undefined}>
        {tab === 'wizard' && (catalog ? <WizardView catalog={catalog} scan={scan} onRescan={() => window.api.scan().then(setScan)} initial={hash?.tab === 'wizard' ? hash : undefined} /> : <p className="muted">Loading the catalog…</p>)}
        {tab === 'catalog' && (catalog ? <CatalogView catalog={catalog} /> : <p className="muted">Loading the catalog…</p>)}
        {tab === 'installed' && (scan && catalog ? <InstalledView scan={scan} catalog={catalog} /> : <p className="muted">Reading your mods…</p>)}
        {tab === 'changes' && (catalog ? <GameChangesView catalog={catalog} /> : <p className="muted">Loading the catalog…</p>)}
        {tab === 'game' && (scan ? <GameView scan={scan} target={catalog?.game.compat} onRescan={() => window.api.scan().then(setScan)} /> : <p className="muted">Looking for the game…</p>)}
      </main>
    </div>
  )
}

/** Text size: smaller / the size (click: back to automatic) / larger. Also Ctrl + / − / 0 and Ctrl + mouse wheel. */
function ZoomControl() {
  const [z, setZ] = useState<{ zoom: number; auto: boolean }>()
  // (a window opened before an update of the app has no size control: then none is shown)
  useEffect(() => { if (!window.api.getZoom) return; void window.api.getZoom().then(setZ); return window.api.onZoom(setZ) }, [])
  if (!z) return null
  const set = (v: number | null) => void window.api.setZoom(v).then(setZ)
  return (
    <span className="zoom" title="Text size – Ctrl + / Ctrl − / Ctrl 0">
      <button className="zoom-btn" aria-label="Smaller" onClick={() => set(Math.round((z.zoom - 0.1) * 10) / 10)}>A−</button>
      <button className="zoom-val" onClick={() => set(null)} title={z.auto ? 'The size your Windows display setting gives' : 'Click: back to the size your Windows display setting gives'}>{Math.round(z.zoom * 100)} %</button>
      <button className="zoom-btn" aria-label="Larger" onClick={() => set(Math.round((z.zoom + 0.1) * 10) / 10)}>A+</button>
    </span>
  )
}
