import { useEffect, useState } from 'react'
import type { Catalog } from '@catalog/schema'
import type { Scan } from '@shared/api'
import icon from '../../../resources/icon.png'
import { WizardView } from './WizardView'
import { GameUpdateWarning } from './GameUpdateWarning'
import { FolderWarning } from './FolderWarning'
import { supportState } from './SupportedVersion'
import { Announcements } from './Announcements'
import { TitleBar } from './TitleBar'
import { LibraryView, SettingsView, type LibraryTab } from './Sections'
import { compareGameVersions } from '@core/version'
import { GameView } from './GameView'

/** Where the menu at the bottom leads: the four steps of building a playset, the library (the old tabs), settings. */
export type Section = 'build' | 'library' | 'settings'
const LIB_TABS: LibraryTab[] = ['catalog', 'installed', 'changes', 'game']

// "#wizard/<step>?picks=id,id" opens a step directly, "#catalog" (…) a library tab, "#settings" the settings – used by the --screenshot check
const hash = (() => {
  const m = window.location.hash.match(/^#(\w+)(?:\/([\w-]+))?(?:\?picks=(.*))?$/)
  return m ? { tab: m[1], step: m[2], picks: m[3] ? decodeURIComponent(m[3]).split(',') : undefined } : undefined
})()

export function App() {
  const [section, setSection] = useState<Section>(hash?.tab === 'settings' ? 'settings' : hash && LIB_TABS.includes(hash.tab as LibraryTab) ? 'library' : 'build')
  const [libTab, setLibTab] = useState<LibraryTab>(hash && LIB_TABS.includes(hash.tab as LibraryTab) ? hash.tab as LibraryTab : 'catalog')
  const [catalog, setCatalog] = useState<Catalog>()
  // a newer catalog downloaded while the app runs: used from the next start (main/catalog.ts)
  const [catalogNewer, setCatalogNewer] = useState(false)
  useEffect(() => window.api.onCatalogNewer?.(() => setCatalogNewer(true)), [])
  const [scan, setScan] = useState<Scan>()
  const [error, setError] = useState<string>()
  // the scan failed: said with "Try again", and Game & folders still offers the folder choice
  const [scanError, setScanError] = useState<string>()
  const rescan = () => window.api.scan().then((s) => { setScan(s); setScanError(undefined) }, (e: Error) => { setScanError(e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); throw e })

  useEffect(() => {
    window.api.getCatalog().then(setCatalog, (e: Error) => setError(e.message))
    void window.api.catalogStatus?.().then((s) => setCatalogNewer(s.newerReady), () => undefined)
    rescan().catch(() => undefined)
  }, [])

  // older than the catalog's version: a note; newer (the game was updated): the warning dialog, very prominent
  const outdatedGame = scan?.game.version && catalog && scan.game.version.compat !== catalog.game.compat && compareGameVersions(scan.game.version.raw, catalog.game.version) < 0
  // adults only: asked once per viewer (kept in this app's storage)
  const [adult, setAdult] = useState(() => { try { return localStorage.getItem('app.adult') === 'yes' || !!hash } catch { return false } })
  const confirmAdult = () => { setAdult(true); try { localStorage.setItem('app.adult', 'yes') } catch { /* asked again next time */ } }
  // blurred pictures (a screen others can see), kept per viewer – in Settings
  const [blur, setBlur] = useState(() => { try { return localStorage.getItem('app.blur') === 'yes' } catch { return false } })
  const setBlurKept = (b: boolean) => { setBlur(b); try { localStorage.setItem('app.blur', b ? 'yes' : 'no') } catch { /* not kept */ } }
  // the large picture view is put on the page's body (a portal), outside the app's frame: it is blurred through the body
  useEffect(() => { document.body.classList.toggle('blur-pictures', blur) }, [blur])
  // a copy that does not update itself (portable exe, Linux folder, source): the title bar links the new release
  const [update, setUpdate] = useState<{ version: string; url: string } | null>(null)
  const [version, setVersion] = useState<string>()
  useEffect(() => {
    void (window.api.autoUpdate?.() ?? Promise.resolve(false)).then((auto) => { if (!auto) void window.api.appUpdate?.().then(setUpdate, () => undefined) }, () => undefined)
    void window.api.appVersion?.().then(setVersion, () => undefined)
  }, [])

  const s = catalog ? supportState(catalog, scan) : undefined
  const game = catalog && (
    <span title={catalog.game.note ?? 'The catalog and every check are for this version. The catalog updates itself (checked every two hours).'}>
      {s?.installed ? `Stellaris ${s.installed}` : `Supports Stellaris ${catalog.game.version}`}
      {s?.fit === 'same' && <span className="good-text"> ✓ supported</span>}
      {s?.fit === 'newer' && <span className="bad-text"> – not supported yet (the app is for {catalog.game.version})</span>}
      {s?.fit === 'older' && <span className="bad-text"> – older than {catalog.game.version}</span>}
      <span> · catalog {catalog.generatedAt.slice(0, 10)}</span>
    </span>
  )
  const openFolders = () => { setLibTab('game'); setSection('library') }
  const other = !catalog ? undefined
    : section === 'library' ? <LibraryView catalog={catalog} scan={scan} scanError={scanError} tab={libTab} setTab={setLibTab} onRescan={rescan} />
    : section === 'settings' ? <SettingsView catalog={catalog} scan={scan} blur={blur} setBlur={setBlurKept} openFolders={openFolders} />
    : undefined

  return (
    <div className={blur ? 'app blur-pictures' : 'app'}>
      <TitleBar game={game} update={update} openSettings={() => setSection('settings')} notice={catalogNewer ? 'newer catalog ready – restart the app' : undefined} />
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
      {outdatedGame && (
        <div className="banner warn">
          Your game is {scan!.game.version!.raw}; the catalog is checked against {catalog!.game.version}. Everything here
          is about the newest version.
        </div>
      )}
      {catalog && <Announcements catalog={catalog} scan={scan} appVersion={version} />}
      {error && <div className="banner error">{error}</div>}
      {scanError && (
        <div className="banner error">
          The app could not read your game and mods: {scanError}{' '}
          <button className="btn small" onClick={() => void rescan().catch(() => undefined)}>Try again</button>{' '}
          {!(section === 'library' && libTab === 'game') && <button className="btn small" onClick={openFolders}>Choose the folders</button>}
        </div>
      )}
      {scan && <FolderWarning key={`${scan.game.userDir}|${scan.game.workshopDir}|${scan.game.gameDir}`} game={scan.game} onGameTab={section === 'library' && libTab === 'game'} />}
      {scan && !(section === 'library' && libTab === 'game') && (!scan.game.userDir || !scan.game.gameDir || scan.game.problems.some((p) => p.includes('you chose'))) && (
        <div className="banner warn">
          {!scan.game.userDir ? 'The Stellaris user folder was not found – the app cannot see your local mods and launcher playsets or install anything.' : !scan.game.gameDir ? 'Stellaris was not found.' : 'A folder you chose is no longer there.'}{' '}
          <button className="btn small" onClick={openFolders}>Choose the folders</button>
        </div>
      )}
      <main className="shell">
        {catalog
          ? <WizardView catalog={catalog} scan={scan} onRescan={rescan} initial={hash?.tab === 'wizard' ? hash : undefined}
              section={section} setSection={setSection} other={other} appVersion={version} />
          // without a catalog (it could not be read) the game and its folders still are – the folders may be the reason
          : error && (scan || scanError)
            ? <div className="cols" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}><div className="col-main lib-main"><GameView scan={scan} target={scan?.game.version?.compat} onRescan={rescan} /></div></div>
            : <p className="muted" style={{ padding: 30 }}>Loading the catalog…</p>}
      </main>
    </div>
  )
}
