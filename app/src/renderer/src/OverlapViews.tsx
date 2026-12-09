import { useMemo, useState } from 'react'
import type { Catalog, Mod, Overlap } from '@catalog/schema'
import { resolveOverlap, type ResolvedGroup } from '@core/loadorder'

const n = (x: number, one: string, many = one + 's') => `${x.toLocaleString('en')} ${x === 1 ? one : many}`

/** What the mod adds to the game and how much of the game it changes (read from its files). */
export function ProvidesLine({ mod }: { mod: Mod }) {
  const [open, setOpen] = useState(false)
  const p = mod.provides
  if (!p) return null
  const adds = [
    p.portraits && n(p.portraits, 'portrait'),
    p.portraitSets?.length && n(p.portraitSets.length, 'portrait set'),
    p.species?.length && n(p.species.length, 'species class', 'species classes'),
    p.origins?.length && n(p.origins.length, 'origin'),
    p.civics?.length && n(p.civics.length, 'civic'),
    p.traits?.length && n(p.traits.length, 'trait'),
    p.jobs?.length && n(p.jobs.length, 'job'),
    p.buildings?.length && n(p.buildings.length, 'building'),
    p.eventNamespaces?.length && n(p.eventNamespaces.length, 'event namespace')
  ].filter(Boolean)
  const changes = [
    p.overwritesFiles?.length && n(p.overwritesFiles.length, 'game file'),
    p.overwritesObjects?.length && n(p.overwritesObjects.length, 'game object')
  ].filter(Boolean)
  if (!adds.length && !changes.length) return null
  const list = (label: string, xs?: string[], max = 60) =>
    xs?.length ? <p><span className="muted">{label}:</span> {xs.slice(0, max).map((x) => <code key={x}>{x} </code>)}{xs.length > max && <span className="muted">… and {xs.length - max} more</span>}</p> : null
  return (
    <div className="check-line">
      <button className="link" onClick={() => setOpen(!open)}>
        {adds.length > 0 && <>Adds {adds.join(', ')}</>}{adds.length > 0 && changes.length > 0 && '; '}{changes.length > 0 && <>changes {changes.join(' and ')}</>} {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="check-details">
          <p className="muted">Read from: {p.copy}.</p>
          {list('Portrait sets', p.portraitSets)}
          {list('Species classes', p.species)}
          {list('Origins', p.origins)}
          {list('Civics', p.civics)}
          {list('Traits', p.traits)}
          {list('Jobs', p.jobs)}
          {list('Buildings', p.buildings)}
          {list('Event namespaces', p.eventNamespaces)}
          {list('Game files it replaces', p.overwritesFiles, 30)}
          {list('Game objects it redefines', p.overwritesObjects, 30)}
        </div>
      )}
    </div>
  )
}

export function overlapIndex(catalog: Catalog): Map<string, Overlap[]> {
  const m = new Map<string, Overlap[]>()
  for (const o of catalog.overlaps ?? []) for (const id of [o.a, o.b]) (m.get(id) ?? m.set(id, []).get(id)!).push(o)
  return m
}

/** Other mods that change the same files or objects (who wins depends on the playset order). */
export function OverlapsLine({ mod, catalog, index }: { mod: Mod; catalog: Catalog; index: Map<string, Overlap[]> }) {
  const [open, setOpen] = useState(false)
  const all = (index.get(mod.id) ?? []).filter((o) => !o.related)
  if (!all.length) return null
  const name = (id: string) => catalog.mods.find((m) => m.id === id)?.name ?? id
  return (
    <div className="check-line">
      <button className="link" onClick={() => setOpen(!open)}>
        Changes the same files or objects as {n(all.length, 'other mod')} {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="check-details">
          <p className="muted">Which version the game uses depends on the playset order – the "Your mods" tab shows it for a playset.</p>
          <ul>
            {all.slice(0, 40).map((o) => {
              const other = o.a === mod.id ? o.b : o.a
              return (
                <li key={other}>
                  <strong>{name(other)}</strong>: {[o.files && n(o.files, 'file'), o.objects && n(o.objects, 'object')].filter(Boolean).join(', ')}
                  {o.meantAfter && <span className="muted"> – {o.meantAfter === mod.id ? 'this one' : 'the other one'} is meant to load later</span>}
                </li>
              )
            })}
          </ul>
          {all.length > 40 && <p className="muted">… and {all.length - 40} more</p>}
        </div>
      )}
    </div>
  )
}

interface PlaysetPair { o: Overlap; first: string; second: string; resolved: ResolvedGroup[]; wins: Record<string, number>; open: number; wrongOrder: boolean }

/**
 * The overlaps inside one playset, with the playset's order applied: for each pair, whose version the game uses.
 * `order` = catalog entry ids of the enabled mods, in load order.
 */
export function PlaysetConflicts({ order, catalog }: { order: string[]; catalog: Catalog }) {
  const [shown, setShown] = useState<string | null>(null)
  const pairs = useMemo(() => {
    const pos = new Map(order.map((id, i) => [id, i]))
    const out: PlaysetPair[] = []
    for (const o of catalog.overlaps ?? []) {
      const pa = pos.get(o.a), pb = pos.get(o.b)
      if (pa === undefined || pb === undefined) continue
      const aFirst = pa < pb
      const resolved = resolveOverlap(o.groups, aFirst)
      const wins: Record<string, number> = { [o.a]: 0, [o.b]: 0 }
      let undecided = 0
      for (const g of resolved) if (g.winner) wins[g.winner === 'a' ? o.a : o.b] += g.count; else undecided += g.count
      const later = aFirst ? o.b : o.a
      out.push({ o, first: aFirst ? o.a : o.b, second: later, resolved, wins, open: undecided, wrongOrder: !!o.meantAfter && o.meantAfter !== later })
    }
    return out.sort((x, y) => Number(y.wrongOrder) - Number(x.wrongOrder) || Number(!!y.o.related) - Number(!!x.o.related) || (y.o.files + y.o.objects) - (x.o.files + x.o.objects))
  }, [order, catalog])
  if (!pairs.length) return <p className="muted">No two mods of this playset change the same files or objects (as far as the catalog has read them).</p>
  const name = (id: string) => catalog.mods.find((m) => m.id === id)?.name ?? id
  const posOf = (id: string) => order.indexOf(id) + 1
  const wrong = pairs.filter((p) => p.wrongOrder).length, related = pairs.filter((p) => p.o.related).length
  return (
    <div className="conflicts">
      <h3>Overlaps in this playset</h3>
      <p className="muted">
        {n(pairs.length, 'pair')} of mods change the same files or objects{wrong ? `; ${wrong} in an order the mods do not intend` : ''}{related ? `; ${related} are two versions of the same mod` : ''}.
        Overlaps are normal for patches and big mods; they matter where the losing mod needs its version.
      </p>
      <ul className="mods">
        {pairs.slice(0, 200).map((p) => {
          const key = `${p.o.a}|${p.o.b}`
          return (
            <li key={key} className="mod">
              <button className={`link ${p.wrongOrder || p.o.related ? 'bad-text' : ''}`} onClick={() => setShown(shown === key ? null : key)}>
                #{posOf(p.first)} {name(p.first)} ↔ #{posOf(p.second)} {name(p.second)}: {[p.o.files && n(p.o.files, 'file'), p.o.objects && n(p.o.objects, 'object')].filter(Boolean).join(', ')}
                {' '}– the game uses {name(p.second)} for {p.wins[p.second]}, {name(p.first)} for {p.wins[p.first]}{p.open ? `, ${p.open} unclear` : ''} {shown === key ? '▴' : '▾'}
              </button>
              {p.wrongOrder && <p className="note">{name(p.o.meantAfter!)} is meant to load after {name(p.o.meantAfter === p.o.a ? p.o.b : p.o.a)} (a patch or requirement) – move it down.</p>}
              {p.o.related && <p className="note">These are two versions or copies of the same mod – keep only one.</p>}
              {shown === key && (
                <div className="check-details">
                  <ul>
                    {p.resolved.map((g, i) => {
                      const winner = g.winner && name(g.winner === 'a' ? p.o.a : p.o.b)
                      return (
                        <li key={i}>
                          {g.kind === 'file' ? n(g.count, 'file') : n(g.count, 'object')} in <code>{g.folder}</code>: {winner ? <><strong>{winner}</strong> wins – {g.why}</> : <span className="bad-text">{g.why}</span>}
                          <div className="muted small">e.g. {g.examples.join(', ')}{g.kind === 'object' && ` (files ${g.a} / ${g.b})`}</div>
                        </li>
                      )
                    })}
                  </ul>
                  {(p.o.identical > 0 || p.o.merged > 0) && <p className="muted">Not counted: {p.o.identical} identical, {p.o.merged} merged by the game (both kept).</p>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
