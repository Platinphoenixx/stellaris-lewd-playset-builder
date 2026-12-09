import { useMemo, useState } from 'react'
import type { Catalog, CategoryId, GameChange, Mod, Overlap, VerdictKind } from '@catalog/schema'
import { SourceLinks, VERDICT, VerdictBadge } from './labels'
import { OverlapsLine, overlapIndex, ProvidesLine } from './OverlapViews'

export function CatalogView({ catalog }: { catalog: Catalog }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CategoryId | ''>('')
  const [verdict, setVerdict] = useState<VerdictKind | ''>('')
  const [lewdOnly, setLewdOnly] = useState(false)
  const byId = useMemo(() => new Map(catalog.mods.map((m) => [m.id, m])), [catalog])
  const overlaps = useMemo(() => overlapIndex(catalog), [catalog])

  const mods = useMemo(() => {
    const q = query.trim().toLowerCase()
    return catalog.mods
      .filter((m) => !m.hidden)
      .filter((m) => !lewdOnly || m.lewd)
      .filter((m) => !category || m.categories.includes(category))
      .filter((m) => !verdict || m.verdict?.kind === verdict)
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.creators.some((c) => c.name.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.lewd) - Number(a.lewd) || a.name.localeCompare(b.name))
  }, [catalog, query, category, verdict, lewdOnly])

  return (
    <section>
      <div className="filters">
        <input placeholder="Search mods or creators" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value as CategoryId | '')}>
          <option value="">All categories</option>
          {catalog.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={verdict} onChange={(e) => setVerdict(e.target.value as VerdictKind | '')}>
          <option value="">Any status</option>
          {Object.entries(VERDICT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={lewdOnly} onChange={(e) => setLewdOnly(e.target.checked)} /> Lewd mods only</label>
        <span className="muted">{mods.length} mods</span>
      </div>
      <ul className="mods">
        {mods.map((m) => <ModRow key={m.id} mod={m} use={m.verdict?.use ? byId.get(m.verdict.use) : undefined} catalog={catalog} overlaps={overlaps} />)}
      </ul>
    </section>
  )
}

function ModRow({ mod, use, catalog, overlaps }: { mod: Mod; use?: Mod; catalog: Catalog; overlaps: Map<string, Overlap[]> }) {
  const cats = mod.categories.map((c) => catalog.categories.find((x) => x.id === c)?.name ?? c)
  return (
    <li className="mod">
      <div className="mod-head">
        <strong>{mod.name}</strong>
        {mod.lewd && <span className="tag lewd">18+</span>}
        {cats.map((c) => <span key={c} className="tag">{c}</span>)}
        <VerdictBadge kind={mod.verdict?.kind} />
      </div>
      <div className="mod-meta muted">
        {mod.creators.length > 0 && <span>by {mod.creators.map((c) => c.name).join(', ')}</span>}
        {mod.descriptor?.supportedVersion && <span>declares {mod.descriptor.supportedVersion}</span>}
        {mod.updated && <span>updated {mod.updated}</span>}
        <SourceLinks mod={mod} />
      </div>
      {mod.verdict?.note && <p className="note">{mod.verdict.note}</p>}
      {use && <p className="note">Use instead: <strong>{use.name}</strong></p>}
      <StaticCheckLine mod={mod} catalog={catalog} />
      <LaunchTestLine mod={mod} />
      <RuntimeTestLine mod={mod} />
      <ThreadLine mod={mod} />
      <CommentsLine mod={mod} />
      <ProvidesLine mod={mod} />
      <OverlapsLine mod={mod} catalog={catalog} index={overlaps} />
    </li>
  )
}

/** What starting the game with the mod showed (load-time only: main menu reached, new error.log lines). */
export function LaunchTestLine({ mod }: { mod: Mod }) {
  const [open, setOpen] = useState(false)
  const t = mod.launchTest
  if (!t) return null
  const head = t.mainMenu
    ? `Launch test ${t.game} (${t.date}): main menu reached in ${t.startupSeconds ?? '?'} s, ${t.newErrors ? `${t.newErrors} new error.log lines` : 'no new errors'}`
    : `Launch test ${t.game} (${t.date}): ${t.crashed ? 'the game crashed' : 'no main menu'}`
  const tone = !t.copyIsCurrent ? 'old' : !t.mainMenu ? 'bad' : t.newErrors ? 'warn' : 'good'
  return (
    <div className="check-line">
      <button className={`link launch ${tone}`} onClick={() => setOpen(!open)} disabled={!t.examples.length && !Object.keys(t.bySource).length}>
        {!t.copyIsCurrent && 'Older copy – '}{head}{t.withMods ? ` (with ${t.withMods} required mod${t.withMods > 1 ? 's' : ''})` : ''} {t.examples.length ? (open ? '▴' : '▾') : ''}
      </button>
      {open && (
        <div className="check-details">
          <p className="muted">Started: {t.copy}. Compared with: {t.comparedWith}. A launch test shows load errors only, not what happens in a running game.</p>
          {Object.keys(t.bySource).length > 0 && <p>Reported by: {Object.entries(t.bySource).map(([s, n]) => `${s} ${n}`).join(', ')}</p>}
          <ul>{t.examples.map((e, i) => <li key={i}><code>{e}</code></li>)}</ul>
        </div>
      )}
    </div>
  )
}

/** What players posted in the support thread after the file page's last update: files (often newer versions) and reports. */
export function ThreadLine({ mod }: { mod: Mod }) {
  const [open, setOpen] = useState(false)
  const t = mod.thread
  if (!t || (!t.files.length && !t.reports.length)) return null
  const open_ = (url: string) => (e: React.MouseEvent) => { e.preventDefault(); void window.api.openExternal(url) }
  const parts = [t.files.length && `${t.files.length} post${t.files.length > 1 ? 's' : ''} with files or links`, t.reports.length && `${t.reports.length} player post${t.reports.length > 1 ? 's' : ''}, not checked`].filter(Boolean)
  return (
    <div className="check-line">
      <button className={`link launch ${mod.playerSignal ? 'warn' : ''}`} onClick={() => setOpen(!open)}>
        Support thread since the last update ({mod.updated ?? '?'}): {parts.join(', ')}{t.complete ? '' : ' (long thread – last 15 pages read)'} {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="check-details">
          <p className="muted">Fixes and newer versions are often posted in the thread instead of on the file page. Checked {t.checked}.</p>
          {t.files.length > 0 && (
            <ul>
              {t.files.map((p, i) => (
                <li key={i}>
                  {p.date} {p.author && <strong>{p.author}</strong>}: {p.files.map((f, j) => <a key={j} href={f.url} onClick={open_(f.url)}>{f.label} </a>)}
                  <div className="muted small">{p.text}</div>
                </li>
              ))}
            </ul>
          )}
          {t.reports.length > 0 && (
            <ul>
              {t.reports.map((r, i) => (
                <li key={i}><span className="muted small">{r.tone === 'problem' ? 'mentions a problem' : 'says it works'}</span> {r.date} {r.author}: <span className="muted">{r.text}</span></li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** What players wrote in the Workshop comments after the page's last update. */
export function CommentsLine({ mod }: { mod: Mod }) {
  const [open, setOpen] = useState(false)
  const c = mod.comments
  if (!c || !c.reports.length) return null
  // players' comments are shown as what they are – unchecked; only many reports in a short time are a warning (Mod.playerSignal)
  const s = mod.playerSignal
  return (
    <div className="check-line">
      <button className={`link launch ${s ? 'warn' : ''}`} onClick={() => setOpen(!open)}>
        Workshop comments since the last update ({c.updated}): {c.reports.length} saved, not checked{s ? ` · ${s.players} players reported problems within ${s.days} days` : ''}{c.complete ? '' : ' (newest 300 read)'} {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="check-details">
          <p className="muted">What players wrote, picked by keywords and not checked – a single comment can be wrong (a question, a different mod, a mistake the writer took back). The mod's author knows best. Read {c.checked}.</p>
          <ul>
            {c.reports.map((r, i) => (
              <li key={i}><span className="muted small">{r.tone === 'problem' ? 'mentions a problem' : 'says it works'}</span> {r.date} {r.author}: <span className="muted">{r.text}</span></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Runtime errors assigned to the mod in a test game of a whole playset. */
export function RuntimeTestLine({ mod }: { mod: Mod }) {
  const [open, setOpen] = useState(false)
  const t = mod.runtimeTest
  if (!t) return null
  const tone = t.incident ? 'bad' : t.lines ? 'warn' : 'good'
  return (
    <div className="check-line">
      <button className={`link launch ${tone}`} onClick={() => setOpen(!open)}>
        Test game {t.game} ({t.date}, {t.days ?? '?'} days, {t.playsetSize} mods): {t.lines} runtime error{t.lines === 1 ? '' : 's'}
        {t.incident ? ' – ' + t.incident : ''} {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="check-details">
          <p className="muted">Errors assigned to this mod by the file, event or object they name. Only what happened in these days is covered.</p>
          <ul>{t.kinds.map((k, i) => <li key={i}>{k.count}× <code>{k.example}</code> <span className="muted small">({k.by})</span></li>)}</ul>
        </div>
      )}
    </div>
  )
}

/** One line on what reading the mod's files found against the game's changes; details on click. */
export function StaticCheckLine({ mod, catalog }: { mod: Mod; catalog: Catalog }) {
  const [open, setOpen] = useState(false)
  const c = mod.staticCheck
  if (!c) return null
  const stale = Object.values(c.staleRedefinitions).reduce((s, n) => s + n, 0)
  const guiMissing = (c.gui ?? []).filter((g) => g.missingNew > 0)
  const inlineBad = (c.inlineCalls ?? []).filter((x) => x.missing.length)
  const parts = [
    c.usesRemoved.length && `uses ${c.usesRemoved.length} game definition${c.usesRemoved.length > 1 ? 's' : ''} removed since ${c.from}`,
    c.staleOverrides.length && `replaces ${c.staleOverrides.length} game file${c.staleOverrides.length > 1 ? 's' : ''} with the ${c.from} version`,
    stale && `${stale} object${stale > 1 ? 's' : ''} copied from ${c.from}`,
    guiMissing.length && `${guiMissing.length} interface window${guiMissing.length > 1 ? 's' : ''} missing new elements`,
    inlineBad.length && `${inlineBad.length} inline script call${inlineBad.length > 1 ? 's' : ''} missing parameters`
  ].filter(Boolean)
  if (!parts.length) return <p className="check-line muted">Files checked against {c.to}: nothing outdated found ({c.copy}).</p>
  // An older installed copy says nothing about the current download: shown, but toned down and said so.
  const changes = (c.changes ?? []).map((id) => catalog.gameChanges.find((g) => g.id === id)).filter((g): g is GameChange => !!g)
  const lead = c.copyIsCurrent ? `Files checked against ${c.to}:` : `An older copy was checked, not the current download (${c.copy}):`
  return (
    <div className="check-line">
      <button className={c.copyIsCurrent ? 'link' : 'link old-copy'} onClick={() => setOpen(!open)}>
        {lead} {parts.join(', ')} {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="check-details">
          <p className="muted">Checked: {c.copy}, {c.date}.</p>
          {changes.length > 0 && (
            <p>
              Caused by:{' '}
              {changes.map((g, i) => <span key={g.id}>{i > 0 && '; '}<strong>{g.version}</strong> {g.summary.split(/[.:;]/)[0]}</span>)}
            </p>
          )}
          {c.usesRemoved.length > 0 && (
            <ul>
              {c.usesRemoved.map((h) => (
                <li key={h.id}>
                  <code>{h.id}</code> <span className="muted">({h.folder.replace('common/', '')}, {h.uses}×)</span>
                  {h.renamedTo && <> – {(h.renameScore ?? 0) >= 0.9 ? 'now' : 'possibly now'} <code>{h.renamedTo}</code></>}
                  {h.providedBy && <span className="muted"> – another mod in the playset re-adds it</span>}
                  {h.change && <span className="muted"> [{catalog.gameChanges.find((g) => g.id === h.change)?.version}]</span>}
                  {mod.acceptedFindings?.some((a) => a.id === h.id) && <span className="muted"> – harmless: {mod.acceptedFindings.find((a) => a.id === h.id)!.reason}</span>}
                  <div className="muted small">{h.example}</div>
                </li>
              ))}
            </ul>
          )}
          {c.staleOverrides.length > 0 && <p>Old copies of game files: {c.staleOverrides.map((f) => <code key={f}>{f} </code>)}</p>}
          {stale > 0 && <p>Old copies of game objects: {Object.entries(c.staleRedefinitions).map(([f, n]) => `${f.replace('common/', '')} ${n}`).join(', ')}</p>}
          {(c.gui ?? []).length > 0 && (
            <>
              <p>Interface windows it replaces:</p>
              <ul>
                {c.gui!.map((g) => (
                  <li key={g.type}>
                    <code>{g.type}</code> <span className="muted">({g.file})</span>: {g.missingNew} element{g.missingNew === 1 ? '' : 's'} the game added are missing, {g.staleElements} kept in the {c.from} version
                    {g.examples.length > 0 && <div className="muted small">e.g. {g.examples.join(', ')}</div>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {(c.inlineCalls ?? []).length > 0 && (
            <>
              <p>Inline script calls that do not fit the {c.to} scripts:</p>
              <ul>
                {c.inlineCalls!.map((x) => (
                  <li key={x.script + x.example}>
                    <code>{x.script}</code>{x.missing.length > 0 && <> – missing <code>{x.missing.join(', ')}</code></>}{x.unused.length > 0 && <> – no longer used <code>{x.unused.join(', ')}</code></>}
                    <div className="muted small">{x.example}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  )
}
