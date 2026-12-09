import { useEffect, useMemo, useState } from 'react'
import type { Catalog, Mod } from '@catalog/schema'
import type { InstalledMod, Scan } from '@shared/api'
import { catalogIndex } from '@shared/match'
import { blocked, CENTER, isLvAddon, isOwn, stepOf, STEPS } from '@shared/wizard'
import { VerdictBadge } from './labels'
import { SupportedVersionBox } from './SupportedVersion'

type Group = 'own' | 'works' | 'check' | 'newer' | 'broken' | 'out' | 'unknown' | 'off'
const GROUPS: { id: Group; title: string; help: string }[] = [
  { id: 'own', title: 'Your own mods', help: 'Your own updates of other mods and your own packs. The catalog knows them and they were tested like the others; where a version for this game was made, it goes into the new playset instead of the old copy.' },
  { id: 'works', title: 'Should work', help: 'Up to date or very likely fine with this game version.' },
  { id: 'check', title: 'Not confirmed yet', help: 'They may work – nothing is known against them, but nobody has confirmed them for this version.' },
  { id: 'newer', title: 'A newer version exists', help: 'What you have is outdated. Ticking it takes the newer version (or the mod that continues it) into your playset – the old copy is never used.' },
  { id: 'broken', title: 'Do not work', help: 'Broken, discontinued or removed – they cannot be taken over.' },
  { id: 'out', title: 'Not for a Lustful Void playset', help: 'Total conversions and what needs them: they replace most of the game and do not work together with Lustful Void.' },
  { id: 'off', title: 'Disabled in that playset', help: 'They were in the playset but switched off in the launcher, so they are not taken over. Suggested again (first in the list) are those that work with this game version now, or got a newer version or a successor; the rest says why not.' },
  { id: 'unknown', title: 'Not in the catalog', help: 'The catalog knows nothing about them yet, so they cannot be checked. You can keep them anyway; they go at the end of the list.' }
]

/** `kind`: what the mod is (its catalog status); `group`: where it is listed – a mod disabled in the launcher playset is listed apart ("off"). */
/** Status groups, best first (the order inside a kinds-of-mods section). */
const ORDER: Group[] = ['own', 'works', 'check', 'newer', 'broken', 'out', 'unknown', 'off']

/** The kind of mod a row is (the wizard's step of the mod, or of its successor), for the kinds-of-mods view. */
function kindOf(r: Row): string {
  if (r.off) return 'off'
  if (r.kind === 'unknown' || r.kind === 'out') return r.kind
  const m = r.use ?? r.entry!
  if (m.id === CENTER || m.id.startsWith(`${CENTER}/`) || isLvAddon(m)) return 'lv'
  if (m.categories.includes('translation')) return 'translations'
  if (m.categories.includes('patch')) return 'patches'
  return stepOf(m)?.id ?? 'other'
}

export interface Row { inst: InstalledMod; entry?: Mod; use?: Mod; kind: Group; group: Group; off?: boolean }

/** The playset to start from: the launcher playset with the most mods (the one played with, not a small test one). */
export const defaultSource = (scan: Scan) => [...scan.playsets].sort((a, b) => b.mods.length - a.mods.length)[0]?.id ?? ''

/** The player's mods (all installed, or one launcher playset in its order), each with its catalog entry and group. */
export function installedRows(catalog: Catalog, scan: Scan, playsetId: string): Row[] {
  const lookup = catalogIndex(catalog, scan.installs)
  const byId = new Map(catalog.mods.map((m) => [m.id, m]))
  const playset = scan.playsets.find((p) => p.id === playsetId)
  const byInst = new Map(scan.mods.map((m) => [m.id, m]))
  // a launcher playset in its order, the disabled entries too (listed apart); without a playset: all installed mods
  const installed = playset ? playset.mods.filter((e) => e.id && byInst.has(e.id)).map((e) => ({ inst: byInst.get(e.id!)!, off: !e.enabled })) : scan.mods.map((inst) => ({ inst, off: false }))
  // what the app made from a playset (its merge patch, its merged mod) is no mod to take over: it is made again for the new playset
  return installed.filter(({ inst }) => !inst.made).map(({ inst, off }) => {
    const entry = lookup(inst)
    const row = (kind: Group, use?: Mod): Row => ({ inst, entry, use, kind, group: off ? 'off' : kind, ...(off ? { off } : {}) })
    if (entry && isOwn(entry)) return row('own')
    if (!entry || entry.hidden) return row('unknown')
    if (entry.outOfScope) return row('out')
    const k = entry.verdict?.kind
    if (k === 'updated' || k === 'replaced') return row('newer', entry.verdict?.use ? byId.get(entry.verdict.use) : undefined)
    if (k === 'broken' || k === 'dead' || k === 'gone') return row('broken')
    if (k === 'current' || k === 'likely-ok') return row('works')
    return row('check')
  })
}

export interface Had {
  pos: number; name: string
  /** the very entry was in the playset (not an older version of it) */
  same: boolean
  /** not in the playset itself: the player has their own version of it (`name`), which continues it */
  ownVersion?: boolean
  /** it was in the playset, but disabled in the launcher */
  off?: boolean
}
/** What the player had: catalog id (or its successor's) → position in the old playset and the old mod's name. */
export function hadMods(rows: Row[]): Map<string, Had> {
  const out = new Map<string, Had>()
  // the mods themselves first: a mod the player has counts as "had this" even when an older mod of theirs points to it too
  // enabled ones first: a mod the player had both on and off counts as on
  const order = [...rows.map((r, i) => ({ r, i })).filter((x) => !x.r.off), ...rows.map((r, i) => ({ r, i })).filter((x) => x.r.off)]
  order.forEach(({ r, i }) => { const id = r.entry?.id; if (id && (!r.entry!.hidden || isOwn(r.entry!)) && !out.has(id)) out.set(id, { pos: i + 1, name: r.inst.name, same: true, ...(r.off ? { off: true } : {}) }) })
  order.forEach(({ r, i }) => { const id = r.use?.id; if (id && !out.has(id)) out.set(id, { pos: i + 1, name: r.inst.name, same: false, ...(r.off ? { off: true } : {}) }) })
  // the originals the player's own mods are versions of
  rows.forEach((r, i) => { if (r.kind === 'own' && !r.off) for (const rel of r.entry!.relations.filter((x) => x.type === 'continues')) for (const t of [rel.target].flat()) if (!out.has(t)) out.set(t, { pos: i + 1, name: r.inst.name, same: false, ownVersion: true }) })
  return out
}
/** What a start playset leaves out: entries disabled in the launcher and mods that are no longer on the disk. */
export function leftOut(scan: Scan, playsetId: string): { disabled: number; gone: number } {
  const p = scan.playsets.find((x) => x.id === playsetId)
  const on = new Set(scan.mods.map((m) => m.id))
  return { disabled: p?.mods.filter((e) => !e.enabled).length ?? 0, gone: p?.mods.filter((e) => e.enabled && (!e.id || !on.has(e.id))).length ?? 0 }
}

/** The player's installed mods (all, or one launcher playset), grouped by whether they should work, with a choice which to take over. */
export function InstalledStep({ catalog, scan, picked, setPicked, kept, setKept, playsetId, setPlaysetId, onDone }: {
  catalog: Catalog; scan: Scan; picked: string[]; setPicked: (f: (p: string[]) => string[]) => void; kept: string[]; setKept: (f: (k: string[]) => string[]) => void
  playsetId: string; setPlaysetId: (id: string) => void
  /** on to the next step */
  onDone: () => void
}) {
  const rows: Row[] = useMemo(() => (playsetId === 'none' ? [] : installedRows(catalog, scan, playsetId)), [catalog, scan, playsetId])
  // Lustful Void is in every playset anyway
  const always = (r: Row) => r.entry?.id === CENTER || r.use?.id === CENTER

  const target = (r: Row) => (r.kind === 'newer' ? r.use?.id : r.kind === 'unknown' || r.kind === 'broken' || r.kind === 'out' ? undefined : r.entry?.id)
  const isOn = (r: Row) => always(r) || (r.kind === 'unknown' ? kept.includes(r.inst.id) : !!target(r) && picked.includes(target(r)!))
  const toggle = (r: Row) => {
    if (r.kind === 'unknown') return setKept((k) => (k.includes(r.inst.id) ? k.filter((x) => x !== r.inst.id) : [...k, r.inst.id]))
    const t = target(r)
    if (!t || (r.use && blocked(r.use)) || (r.entry && !r.use && blocked(r.entry))) return
    setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]))
  }
  // "take all" leaves out what cannot be used (an unmet requirement such as a broken mod it needs)
  // … and what another mod of the playset already contains (an own choice pack made from other packs)
  const containedIn = (r: Row) => rows.find((o) => o !== r && o.entry && r.entry && o.entry.relations.some((x) => x.type === 'includes' && [x.target].flat().includes(r.entry!.id)))
  const usable = (r: Row) => !!target(r) && !(r.use && blocked(r.use)) && !(r.entry && !r.use && blocked(r.entry)) && !always(r) && !containedIn(r)
  // several old mods can point to one successor: each id once
  const take = (list: Row[]) => { const ids = list.map(target).filter((t): t is string => !!t); setPicked((p) => [...p, ...[...new Set(ids)].filter((t) => !p.includes(t))]) }
  const takeAll = () => take(rows.filter((r) => ['own', 'works', 'check', 'newer'].includes(r.group) && usable(r)))
  // sorted into kinds of mods (the wizard's steps, patches, translations) or by how they stand with the game version
  const [view, setView] = useState<'category' | 'status'>(() => { try { return localStorage.getItem('wizard.startView') === 'status' ? 'status' : 'category' } catch { return 'category' } })
  useEffect(() => { try { localStorage.setItem('wizard.startView', view) } catch { /* not kept */ } }, [view])
  const sectionOf = (r: Row) => (view === 'category' ? kindOf(r) : r.group)
  const sections: { id: string; title: string; help?: string }[] = view === 'status' ? GROUPS : [
    { id: 'lv', title: 'Lustful Void and its add-ons' },
    ...STEPS.filter((x) => x.id !== 'lv').map((x) => ({ id: x.id, title: x.title })),
    { id: 'patches', title: 'Patches and fixes' },
    { id: 'translations', title: 'Translations' },
    { id: 'other', title: 'Other' },
    ...GROUPS.filter((g) => g.id === 'off' || g.id === 'out' || g.id === 'unknown')
  ]
  // a disabled mod worth another look: it works with this game version now, or there is a newer version / a successor
  // that can be used (the reason it was switched off may be gone)
  const suggestOff = (r: Row) => !!r.off && usable(r) && (r.kind === 'works' || r.kind === 'own' || (r.kind === 'newer' && !!r.use && !blocked(r.use)))
  const takeSuggested = () => { const ids = rows.filter(suggestOff).map(target).filter((t): t is string => !!t); setPicked((p) => [...p, ...[...new Set(ids)].filter((t) => !p.includes(t))]) }
  const nUsable = new Set(rows.filter((r) => ['own', 'works', 'check', 'newer'].includes(r.group) && usable(r)).map(target)).size
  const out = { ...leftOut(scan, playsetId), disabled: 0 } // disabled ones are listed in their own group
  // an installed file of a page that is not the page's mod itself but one of its optional extras (Apollo's traits next to his portraits)
  const fileKey = (x: string) => x.toLowerCase().replace(/\.(zip|rar|7z)$/, '').replace(/[^a-z0-9]+/g, '')
  const extraOf = (r: Row) => !!r.entry?.download?.extras?.some((x) => fileKey(x.file) === fileKey(r.inst.name) || fileKey(x.file).startsWith(fileKey(r.inst.name)))
  // players' problem reports count only when many came in a short time (Mod.playerSignal) – a single comment is no warning
  const problems = (m?: Mod) => m?.playerSignal?.players ?? 0

  const largest = defaultSource(scan)
  const fromPlayset = playsetId !== 'none'
  const choice = (
    <div className="start-choice" role="radiogroup" aria-label="How do you want to start?">
      <label className={fromPlayset ? 'start-card' : 'start-card on'}>
        <input type="radio" name="start" checked={!fromPlayset} onChange={() => setPlaysetId('none')} />
        <span><strong>From scratch</strong><span className="muted">Lustful Void and what it needs, then you pick the rest.</span></span>
      </label>
      <label className={fromPlayset ? 'start-card on' : 'start-card'} aria-disabled={!scan.mods.length}>
        <input type="radio" name="start" checked={fromPlayset} disabled={!scan.mods.length} onChange={() => setPlaysetId(largest)} />
        <span><strong>From a playset you have</strong><span className="muted">Keeps what still works, brings newer versions, leaves out what is broken.{scan.playsets.length ? '' : ' (No launcher playset found – all your installed mods are used.)'}</span></span>
      </label>
    </div>
  )
  const head = (
    <header className="page-head">
      <span className="eyebrow">Step 1 of 4 · Start</span>
      <h1 className="page-title">How do you want to start?</h1>
      <SupportedVersionBox catalog={catalog} scan={scan} />
    </header>
  )
  if (!fromPlayset) {
    return (
      <div className="page">
        {head}
        {choice}
        <div className="page-foot"><button className="btn primary" onClick={onDone}>Continue to Choose mods</button></div>
      </div>
    )
  }
  const active = rows.filter((r) => !r.off)
  const tiles = [
    { n: nUsable, label: 'Taken over', sub: 'work with this game version or are not confirmed yet', tone: '' },
    { n: active.filter((r) => r.kind === 'newer' && usable(r)).length, label: 'Newer version', sub: 'taken instead of the old copy', tone: 'accent' },
    { n: active.filter((r) => r.kind === 'own').length, label: 'Your own mods', sub: 'kept as they are', tone: '' },
    { n: active.filter((r) => r.kind === 'broken' || r.kind === 'out' || (r.kind !== 'unknown' && !usable(r) && !always(r) && !containedIn(r))).length, label: 'Left out', sub: 'do not work with this game version', tone: 'warn' }
  ]
  const unknownN = active.filter((r) => r.kind === 'unknown').length
  const offN = rows.filter(suggestOff).length
  // once the player has picks, "take over" is no longer the main action: it would bring back mods they took out since
  const notTaken = new Set(rows.filter((r) => ['own', 'works', 'check', 'newer'].includes(r.group) && usable(r) && !isOn(r)).map(target)).size
  const takenAll = notTaken === 0 || picked.length > 0
  return (
    <div className="page">
      {head}
      {choice}
      <div className="toolbar">
        <label className="field">
          <span className="muted small">Launcher playset</span>
          <select value={playsetId} onChange={(e) => setPlaysetId(e.target.value)}>
            <option value="">All installed mods ({scan.mods.length})</option>
            {scan.playsets.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.mods.length} mods{p.active ? ' – active' : ''}</option>)}
          </select>
        </label>
      </div>

      <section className="section" aria-labelledby="what">
        <h2 id="what">What happens to its {rows.length} mods</h2>
        <div className="tiles">
          {tiles.map((t) => <div key={t.label} className="tile"><span className={`tile-n ${t.tone}`}>{t.n}</span><strong>{t.label}</strong><span className="muted small">{t.sub}</span></div>)}
        </div>
        {out.disabled + out.gone > 0 && <p className="muted small">Not counted: {[out.disabled && `${out.disabled} disabled in the launcher`, out.gone && `${out.gone} no longer on the disk`].filter(Boolean).join(', ')}.</p>}
      </section>

      {(offN > 0 || unknownN > 0) && (
        <section className="section" aria-labelledby="look">
          <h2 id="look">Worth a look</h2>
          {offN > 0 && (
            <div className="info-row">
              <span><strong>{offN} disabled in that playset work again</strong><span className="muted small"> – {rows.filter(suggestOff).map((r) => r.use?.name ?? r.inst.name).slice(0, 3).join(', ')}{offN > 3 ? ` and ${offN - 3} more` : ''}</span></span>
              <button className="btn small" onClick={takeSuggested}>Take {offN > 1 ? 'them' : 'it'}</button>
            </div>
          )}
          {unknownN > 0 && (
            <div className="info-row">
              <span><strong>{unknownN} mod{unknownN > 1 ? 's' : ''} the catalog does not know</strong><span className="muted small"> – they cannot be checked; you can keep them in the list below</span></span>
            </div>
          )}
        </section>
      )}

      <div className="page-foot">
        {takenAll
          ? <button className="btn primary" onClick={onDone}>Continue to Choose mods</button>
          : <button className="btn primary" disabled={!nUsable} onClick={() => { takeAll(); onDone() }}>Take over {nUsable} mods</button>}
        {takenAll && notTaken > 0 && <button className="btn ghost" onClick={() => takeAll()}>Take over the other {notTaken} too</button>}
        <span className="muted small">{!takenAll ? 'You can still change every pick in the next step.' : notTaken ? `${notTaken} that could be taken over are not in your picks – for example ones you took out.` : 'All that can be taken over are in your picks.'}</span>
      </div>

      <details className="panel">
        <summary className="panel-summary"><span>All {rows.length} mods one by one</span><span className="muted small">tick or untick each</span></summary>
        <div className="toolbar">
          <span className="muted small">Sort into:</span>
          <label className="check"><input type="radio" checked={view === 'category'} onChange={() => setView('category')} /> kinds of mods</label>
          <label className="check"><input type="radio" checked={view === 'status'} onChange={() => setView('status')} /> how they stand with {catalog.game.version}</label>
        </div>
      {sections.map((g) => {
        const list = rows.filter((r) => sectionOf(r) === g.id).sort((a, b) => (g.id === 'off' ? Number(suggestOff(b)) - Number(suggestOff(a)) : view === 'category' ? ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) : 0))
        if (!list.length) return null
        const takeable = list.filter((r) => !r.off && ['own', 'works', 'check', 'newer'].includes(r.kind) && usable(r))
        // in the kinds view: how the section's mods stand, in a few words
        const status = view === 'category' && !['off', 'unknown', 'out'].includes(g.id) ? ORDER.filter((k) => list.some((r) => r.kind === k)).map((k) => `${list.filter((r) => r.kind === k).length} ${GROUPS.find((x) => x.id === k)!.title.toLowerCase()}`).join(' · ') : ''
        return (
          <details key={g.id} className={`installed-group ${g.id}`} open={g.id !== 'broken' && g.id !== 'out'}>
            <summary>
              <strong>{g.title}</strong> <span className="muted">({list.length})</span>
              {takeable.length > 0 && g.id !== 'off' && <button className="link" onClick={(e) => { e.preventDefault(); take(takeable) }}>take all</button>}
              {g.id === 'off' && rows.some(suggestOff) && <button className="link" onClick={(e) => { e.preventDefault(); takeSuggested() }}>take the suggested ones ({rows.filter(suggestOff).length})</button>}
              {status && <span className="muted small"> {status}</span>}
            </summary>
            {g.help && <p className="muted small">{g.help}</p>}
            <ul className="installed-list">
              {list.map((r) => {
                const shown = r.use ?? r.entry
                const disabled = always(r) || r.kind === 'broken' || r.kind === 'out' || (r.kind === 'newer' && (!r.use || blocked(r.use))) || (!!r.entry && !r.use && blocked(r.entry))
                return (
                  <li key={r.inst.id} className={disabled ? 'disabled' : ''}>
                    <label className="check">
                      <input type="checkbox" checked={isOn(r)} disabled={disabled} onChange={() => toggle(r)} />
                      {shown?.images?.[0] ? <img src={shown.images[0]} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="thumb-ph" />}
                      <span className="installed-name">
                        <strong>{r.inst.name}</strong>
                        <span className="muted small"> {r.inst.source === 'workshop' ? 'Workshop' : 'local'}{r.inst.supportedVersion ? ` · declares ${r.inst.supportedVersion}` : ''}</span>
                        {view === 'category' && r.kind === 'own' && <span className="small good-text"> · your own mod</span>}
                        {always(r) && !r.use && <span className="small good-text"> – always in your playset</span>}
                        {r.use && <SuccessorNote row={r} on={isOn(r)} isCenter={r.use.id === CENTER} blockedUse={blocked(r.use)} />}
                        {r.kind === 'newer' && !r.use && <span className="small bad-text"> – the catalog names no successor</span>}
                        {r.entry?.unmet && !r.use && <span className="small bad-text"> – cannot be used: {r.entry.unmet}</span>}
                        {problems(shown) > 0 && r.kind !== 'broken' && <span className="small warn-text"> · {problems(shown)} players reported problems within {shown!.playerSignal!.days} days – see the catalog entry</span>}
                        {extraOf(r) && <span className="small muted"> · an optional extra of {r.entry!.name} (the page's main file is {r.entry!.download!.file.replace(/\.(zip|rar|7z)$/i, '')})</span>}
                        {r.kind === 'own' && <OwnNote row={r} catalog={catalog} scan={scan} />}
                        {containedIn(r) && <span className="small warn-text"> · {containedIn(r)!.inst.name} contains a choice of it – not taken over by "take all"</span>}
                        {r.off && (suggestOff(r)
                          ? <span className="small good-text"> · suggested again: {r.kind === 'newer' ? `there is ${r.use!.name} now` : 'it works with this game version'}</span>
                          : <span className="small muted"> · {GROUPS.find((x) => x.id === r.kind)!.title.toLowerCase()}</span>)}
                        {r.entry?.verdict?.note && r.kind !== 'works' && <span className="muted small installed-note">{r.entry.verdict.note}</span>}
                      </span>
                    </label>
                    {r.entry && <VerdictBadge kind={r.entry.verdict?.kind} />}
                  </li>
                )
              })}
            </ul>
          </details>
        )
      })}
      </details>
    </div>
  )
}

/** For an own mod: whether a version for this game is installed (it goes in instead of the old copy), and what it is a version of. */
function OwnNote({ row, catalog, scan }: { row: Row; catalog: Catalog; scan: Scan }) {
  const e = row.entry!
  const lookup = catalogIndex(catalog, scan.installs)
  const fresh = e.latestVersion ? scan.mods.find((m) => m.version === e.latestVersion && lookup(m)?.id === e.id) : undefined
  const byId = new Map(catalog.mods.map((m) => [m.id, m]))
  const of = e.relations.filter((r) => r.type === 'continues').flatMap((r) => [r.target].flat()).map((t) => byId.get(t)).filter((m): m is Mod => !!m)
  const holds = e.relations.filter((r) => r.type === 'includes').flatMap((r) => [r.target].flat()).map((t) => byId.get(t)?.name).filter(Boolean)
  return (
    <>
      {fresh && fresh.id !== row.inst.id && <span className="small good-text"> · version {e.latestVersion} for this game is installed ({fresh.name}) – it goes in</span>}
      {e.latestVersion && !fresh && row.inst.version !== e.latestVersion && <span className="small warn-text"> · version {e.latestVersion} for this game is not installed here</span>}
      {of.map((o) => <span key={o.id} className="muted small"> · your version of {o.name}{o.updated ? ` (its page last updated ${o.updated})` : ''}</span>)}
      {holds.length > 0 && <span className="muted small"> · contains a choice of {holds.join(', ')}</span>}
    </>
  )
}

/**
 * An outdated mod with a successor: what ticking it does – the successor goes into the playset, the old copy never does
 * (the maintainer, 2026-11-18: "it is completely unclear whether to take over mods that have a successor").
 */
function SuccessorNote({ row, on, isCenter, blockedUse }: { row: Row; on: boolean; isCenter: boolean; blockedUse: boolean }) {
  const next = row.use!
  if (isCenter) return <span className="small successor"> · <strong>not needed any more:</strong> Lustful Void (always in your playset) does this itself now – the old copy is not used</span>
  if (blockedUse) return <span className="small bad-text"> · replaced by {next.name}, which does not work with this game version either</span>
  return (
    <span className="small successor">
      {' · '}<strong>replaced by {next.name}</strong>
      {on ? ' – it goes into your playset instead of this old copy' : ' – tick it to get the new one; this old copy is never used'}
    </span>
  )
}
