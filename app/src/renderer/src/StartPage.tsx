import { useMemo } from 'react'
import type { Catalog, Mod } from '@catalog/schema'
import type { Scan } from '@shared/api'
import { CENTER, type ResolvedPlayset } from '@shared/wizard'
import { Announcements } from './Announcements'
import { supportState } from './SupportedVersion'
import { OtherApps } from './OtherApps'
import { defaultSource } from './InstalledStep'

/**
 * The start page (2026-12-11, mocks/m1-start): "Continue" with the playset in progress, two ways to start a new one
 * (from scratch / from a playset the player has), and on the right the player's game and the news.
 */
export function StartPage({ catalog, scan, resolved, name, toGet, notes, patchStale, appVersion, inProgress, onContinue, onCheck, onScratch, onFromPlayset, onStartOver }: {
  catalog: Catalog; scan?: Scan; resolved: ResolvedPlayset; name: string; toGet: number; notes: number; patchStale: boolean; appVersion?: string; inProgress: boolean
  onContinue: () => void; onCheck: () => void; onScratch: () => void; onFromPlayset: () => void; onStartOver: () => void
}) {
  const byId = useMemo(() => new Map(catalog.mods.map((m) => [m.id, m])), [catalog])
  const picture = (m?: Mod) => m?.images?.[0]
  const collage = resolved.entries.map((e) => picture(e.mod)).filter((u): u is string => !!u).slice(0, 4)
  const lv = byId.get(CENTER)
  // the launcher playset a start from "a playset you have" proposes, and pictures of its mods
  const src = scan ? defaultSource(scan) : ''
  const srcSet = scan?.playsets.find((p) => p.id === src)
  const srcPics = useMemo(() => {
    const names = new Set((srcSet?.mods ?? []).map((m) => (m.name ?? '').toLowerCase()))
    const own = catalog.mods.filter((m) => !m.hidden && m.images?.length && names.has(m.name.toLowerCase())).map((m) => m.images![0])
    const any = catalog.mods.filter((m) => !m.hidden && m.categories[0] === 'portraits' && m.images?.length).map((m) => m.images![0])
    return [...own, ...any].slice(0, 8)
  }, [catalog, srcSet])
  const s = supportState(catalog, scan)
  const olderN = toGet
  return (
    <div className="cols" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(280px, 380px)' }}>
      <div className="col-main start-main">
        {inProgress && (
          <section>
            <div className="kicker">Continue</div>
            <div className="dcard start-continue">
              <div className="start-collage">{collage.map((u) => <img key={u} src={u} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />)}</div>
              <div className="sc-text">
                <h1>{name}</h1>
                <div className="t2">{resolved.entries.length} mods · built around Lustful Void</div>
                <div className="small sc-state">
                  {scan && <span className={toGet ? 'warn-text' : 'good-text'}>● {toGet ? `${toGet} still to get` : 'every mod is there'}</span>}
                  <span className={notes ? 'warn-text' : 'good-text'}>● {notes ? `${notes} note${notes > 1 ? 's' : ''} to look at` : 'no notes'}</span>
                  {patchStale && <span className="warn-text">● merge patch out of date</span>}
                </div>
              </div>
              <div className="sc-actions">
                <button className="btn primary big" onClick={onContinue}>Continue ▸</button>
                <button className="btn" onClick={onCheck}>Open the check</button>
                <button className="link small" onClick={onStartOver}>Start over</button>
              </div>
            </div>
          </section>
        )}
        <section>
          <div className="section-title"><h2>Start a new playset</h2><span className="muted">Every playset is built around Lustful Void</span></div>
          <div className="start-tiles">
            <button className="start-tile" onClick={onScratch}>
              <div className="st-pic">{picture(lv) && <img src={picture(lv)} alt="" referrerPolicy="no-referrer" />}</div>
              <div className="st-body"><h3>From scratch</h3><span className="t2">Lustful Void and what it needs – then pick species, lewd features, ships and the rest, step by step.</span></div>
            </button>
            <button className="start-tile" onClick={onFromPlayset} disabled={!scan?.mods.length}>
              <div className="st-pic grid">{srcPics.map((u, i) => <img key={u + i} src={u} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />)}</div>
              <div className="st-body"><h3>From a playset you have</h3>
                <span className="t2">{srcSet ? `${srcSet.name} · ${srcSet.mods.length} mods` : scan?.mods.length ? `All your installed mods (${scan.mods.length})` : 'No installed mods found'}</span>
                <span className="muted small">Keeps what still works, brings newer versions, leaves out what is broken.</span></div>
            </button>
          </div>
        </section>
      </div>
      <aside className="col-right start-right">
        <div className="kicker">Your game</div>
        <div className="dcard news-item">
          <b>{s.installed ? `Stellaris ${s.installed}` : 'Stellaris not found'}</b>
          {s.fit === 'same' && <span className="good-text small">✓ supported – the catalog is checked against {catalog.game.version}</span>}
          {s.fit === 'newer' && <span className="bad-text small">not supported yet – the app is for {catalog.game.version}</span>}
          {s.fit === 'older' && <span className="bad-text small">older than {catalog.game.version} – update it in Steam</span>}
          {catalog.game.note && <span className="muted small">{catalog.game.note}</span>}
        </div>
        <div className="kicker">News</div>
        <Announcements catalog={catalog} scan={scan} appVersion={appVersion} variant="news" />
        <div className="dcard news-item"><b>Catalog of {catalog.generatedAt.slice(0, 10)}</b><span className="muted small">{catalog.mods.filter((m) => !m.hidden).length} mods, checked on Stellaris {catalog.game.version} – it updates itself</span></div>
        {olderN > 0 && <div className="dcard news-item"><b>{olderN} mod{olderN > 1 ? 's' : ''} of your playset to get</b><span className="muted small">not installed yet or in an older copy – Install &amp; play gets them</span></div>}
        <div className="start-other"><OtherApps /></div>
      </aside>
    </div>
  )
}
