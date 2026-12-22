import { useEffect, useState } from 'react'
import type { Catalog } from '@catalog/schema'
import { SUPPORT_URL, type Scan } from '@shared/api'
import { CatalogView } from './CatalogView'
import { InstalledView } from './InstalledView'
import { GameView } from './GameView'
import { GameChangesView } from './GameChangesView'
import { SupportedVersionBox } from './SupportedVersion'

/** The old tabs, now under "Library" in the menu (2026-12-11): the whole catalog, the installed mods, game changes, the game. */
export type LibraryTab = 'catalog' | 'installed' | 'changes' | 'game'
const LIB: { id: LibraryTab; label: string; sub: string }[] = [
  { id: 'catalog', label: 'Catalog', sub: 'every mod the app knows' },
  { id: 'installed', label: 'Your mods', sub: 'installed and in your playsets' },
  { id: 'changes', label: 'Game changes', sub: 'what the game changed for mods' },
  { id: 'game', label: 'Game & folders', sub: 'where the app found what' }
]

export function LibraryView({ catalog, scan, scanError, tab, setTab, onRescan }: { catalog: Catalog; scan?: Scan; scanError?: string; tab: LibraryTab; setTab: (t: LibraryTab) => void; onRescan: () => Promise<void> }) {
  return (
    <div className="cols" style={{ gridTemplateColumns: '250px minmax(0, 1fr)' }}>
      <nav className="col-side slist" aria-label="Library">
        <div className="head"><span className="kicker">Library</span></div>
        {LIB.map((l) => (
          <button key={l.id} className={l.id === tab ? 'it on' : 'it'} onClick={() => setTab(l.id)}>
            <span>{l.label}<span className="sub">{l.sub}</span></span>
          </button>
        ))}
      </nav>
      <div className="col-main lib-main">
        {tab === 'catalog' && <CatalogView catalog={catalog} />}
        {tab === 'installed' && (scan ? <InstalledView scan={scan} catalog={catalog} /> : <p className="muted">{scanError ? 'Your mods could not be read – see the message above.' : 'Reading your mods…'}</p>)}
        {tab === 'changes' && <GameChangesView catalog={catalog} />}
        {tab === 'game' && (scan || scanError ? <GameView scan={scan} target={catalog.game.compat} onRescan={onRescan} /> : <p className="muted">Looking for the game…</p>)}
      </div>
    </div>
  )
}

/** Settings (2026-12-11): what was in the top bar – text size, blurred pictures, support – plus the version and the folders. */
export function SettingsView({ catalog, scan, blur, setBlur, openFolders }: { catalog: Catalog; scan?: Scan; blur: boolean; setBlur: (b: boolean) => void; openFolders: () => void }) {
  const [version, setVersion] = useState('')
  useEffect(() => { void window.api.appVersion?.().then(setVersion, () => undefined) }, [])
  const open = (url: string) => (e: React.MouseEvent) => { e.preventDefault(); void window.api.openExternal(url) }
  return (
    <div className="cols" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div className="col-main settings">
        <header className="phead"><h1>Settings</h1></header>
        <section className="set-group">
          <h2>Display</h2>
          <div className="set-row"><span><b>Text size</b><span className="muted small">Also Ctrl + / Ctrl − / Ctrl 0 and Ctrl + mouse wheel</span></span><ZoomControl /></div>
          <label className="set-row"><span><b>Blur pictures</b><span className="muted small">For a screen others can see – the mods' pictures are blurred everywhere</span></span><input type="checkbox" checked={blur} onChange={(e) => setBlur(e.target.checked)} /></label>
        </section>
        <section className="set-group">
          <h2>Game and folders</h2>
          <SupportedVersionBox catalog={catalog} scan={scan} />
          <div className="set-row"><span><b>Folders</b><span className="muted small">{scan?.game.userDir ?? 'The Stellaris user folder was not found'}</span></span><button className="btn" onClick={openFolders}>Choose the folders…</button></div>
        </section>
        <section className="set-group">
          <h2>Updates</h2>
          <div className="set-row"><span><b>Version {version}</b><span className="muted small">The installed app updates itself: a new version downloads in the background and installs when you close the app. The catalog updates itself every two hours (now {catalog.generatedAt.slice(0, 10)}).</span></span></div>
        </section>
        <section className="set-group">
          <h2>Support</h2>
          <div className="set-row"><span><b>Support the app</b><span className="muted small">The mods belong to their authors – the last step of Install &amp; play lists the ones who accept support.</span></span><a className="btn primary" href={SUPPORT_URL} onClick={open(SUPPORT_URL)}>♥ Ko-fi</a></div>
        </section>
      </div>
    </div>
  )
}

/** Text size: smaller / the size (click: back to automatic) / larger. Also Ctrl + / − / 0 and Ctrl + mouse wheel. */
export function ZoomControl() {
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
