import { useMemo, useState } from 'react'
import type { Catalog } from '@catalog/schema'
import type { InstalledMod, Scan } from '@shared/api'
import { catalogIndex } from '@shared/match'
import { declaredLabel, SourceLinks, VerdictBadge } from './labels'
import { CommentsLine, LaunchTestLine, RuntimeTestLine, StaticCheckLine, ThreadLine } from './CatalogView'
import { PlaysetConflicts, ProvidesLine } from './OverlapViews'

/** The mods the game can see, optionally limited to one launcher playset, with what the catalog says about each. */
export function InstalledView({ scan, catalog }: { scan: Scan; catalog: Catalog }) {
  const active = scan.playsets.find((p) => p.active)
  const [playsetId, setPlaysetId] = useState<string>(active?.id ?? '')
  const lookup = useMemo(() => catalogIndex(catalog, scan.installs), [catalog, scan])
  const byId = useMemo(() => new Map(scan.mods.map((m) => [m.id, m])), [scan])
  const playset = scan.playsets.find((p) => p.id === playsetId)

  const rows: { mod?: InstalledMod; name: string; enabled: boolean }[] = playset
    ? playset.mods.map((e) => ({ mod: e.id ? byId.get(e.id) : undefined, name: e.name, enabled: e.enabled }))
    : scan.mods.map((m) => ({ mod: m, name: m.name, enabled: true }))
  // catalog entries of the enabled mods, in load order (for the overlaps)
  const order = rows.filter((r) => r.enabled && r.mod).map((r) => lookup(r.mod!)?.id).filter((id): id is string => !!id)

  return (
    <section>
      <div className="filters">
        <select value={playsetId} onChange={(e) => setPlaysetId(e.target.value)}>
          <option value="">All installed mods ({scan.mods.length})</option>
          {scan.playsets.map((p) => <option key={p.id} value={p.id}>Playset: {p.name} ({p.mods.length}){p.active ? ' – active' : ''}</option>)}
        </select>
        <span className="muted">{rows.length} mods</span>
      </div>
      {playset && <PlaysetConflicts order={order} catalog={catalog} />}
      <ul className="mods">
        {rows.map((r, i) => {
          const entry = r.mod && lookup(r.mod)
          return (
            <li key={r.mod?.id ?? `${r.name}-${i}`} className={r.enabled ? 'mod' : 'mod disabled'}>
              <div className="mod-head">
                {playset && <span className="pos">{i + 1}</span>}
                <strong>{r.name}</strong>
                <span className="tag">{r.mod ? (r.mod.source === 'workshop' ? 'Workshop' : 'local') : 'not on disk'}</span>
                {!r.enabled && <span className="tag">disabled</span>}
                <VerdictBadge kind={entry?.verdict?.kind} />
              </div>
              <div className="mod-meta muted">
                {r.mod && <span>declares {r.mod.supportedVersion ?? '–'} ({declaredLabel(r.mod.status, catalog.game.compat)})</span>}
                {entry && <SourceLinks mod={entry} />}
              </div>
              {entry?.verdict?.note && <p className="note">{entry.verdict.note}</p>}
              {entry && <StaticCheckLine mod={entry} catalog={catalog} />}
              {entry && <LaunchTestLine mod={entry} />}
              {entry && <RuntimeTestLine mod={entry} />}
              {entry && <ThreadLine mod={entry} />}
              {entry && <CommentsLine mod={entry} />}
              {entry && <ProvidesLine mod={entry} />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
