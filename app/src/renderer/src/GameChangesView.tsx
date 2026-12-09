import { useMemo, useState } from 'react'
import type { Catalog, GameChange, Mod } from '@catalog/schema'

const KNOWN: Record<GameChange['known'], string> = {
  both: 'patch notes + game files',
  'patch-notes': 'patch notes',
  files: 'game files only (no patch note names it)'
}

/** What changed in the game since the older versions, and which catalog mods it affects. */
export function GameChangesView({ catalog }: { catalog: Catalog }) {
  const [lewdOnly, setLewdOnly] = useState(false)
  const affected = useMemo(() => {
    const m = new Map<string, Mod[]>()
    for (const mod of catalog.mods) {
      if (mod.hidden || (lewdOnly && !mod.lewd)) continue
      for (const id of mod.staticCheck?.changes ?? []) m.set(id, [...(m.get(id) ?? []), mod])
    }
    return m
  }, [catalog, lewdOnly])

  return (
    <section>
      <div className="filters">
        <span className="muted">
          {catalog.gameChanges.length} changes that matter to mods, up to Stellaris {catalog.game.version}
        </span>
        <label className="check"><input type="checkbox" checked={lewdOnly} onChange={(e) => setLewdOnly(e.target.checked)} /> Count lewd mods only</label>
      </div>
      <ul className="mods">
        {catalog.gameChanges.map((c) => {
          const mods = affected.get(c.id) ?? []
          return (
            <li key={c.id} id={`change-${c.id}`} className="mod">
              <div className="mod-head">
                <strong>{c.version}</strong>
                <span className="tag">{c.area}</span>
                {c.date && <span className="muted small">{c.date}</span>}
                <span className={mods.length ? 'badge warn' : 'badge none'}>{mods.length} mod{mods.length === 1 ? '' : 's'} affected</span>
              </div>
              <p className="note">{c.summary}</p>
              {c.modImpact && <p className="note"><span className="muted">What mods must change: </span>{c.modImpact}</p>}
              <div className="mod-meta muted">
                <span>Known from: {KNOWN[c.known]}</span>
                {c.sources.filter((s) => s.url).map((s) => (
                  <a key={s.url} href={s.url} onClick={(e) => { e.preventDefault(); void window.api.openExternal(s.url!) }}>{s.title}</a>
                ))}
              </div>
              {mods.length > 0 && <p className="note small">Affects: {mods.map((m) => m.name).join(', ')}</p>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
