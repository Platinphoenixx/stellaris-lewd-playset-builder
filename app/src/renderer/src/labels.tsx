import type { Mod, Source, VerdictKind } from '@catalog/schema'
import type { DeclaredStatus } from '@core/version'

export const VERDICT: Record<VerdictKind, { label: string; tone: 'good' | 'ok' | 'warn' | 'bad' }> = {
  current: { label: 'Up to date', tone: 'good' },
  'likely-ok': { label: 'Likely works', tone: 'ok' },
  check: { label: 'Needs a test', tone: 'warn' },
  updated: { label: 'Newer version', tone: 'warn' },
  replaced: { label: 'Has a successor', tone: 'warn' },
  broken: { label: 'Broken', tone: 'bad' },
  dead: { label: 'Discontinued', tone: 'bad' },
  gone: { label: 'Removed', tone: 'bad' }
}

/** A mod's declared version against the catalog's game version (`target`, e.g. "4.5"). */
export function declaredLabel(status: DeclaredStatus, target: string): string {
  return status === 'current' ? `made for ${target}` : status === 'outdated' ? `not made for ${target}` : status === 'newer' ? `made for a newer game than ${target}` : 'no version given'
}

export function VerdictBadge({ kind }: { kind?: VerdictKind }) {
  if (!kind) return <span className="badge none">Not checked</span>
  const v = VERDICT[kind]
  return <span className={`badge ${v.tone}`}>{v.label}</span>
}

export function sourceUrl(s: Source): string {
  if (s.site === 'workshop') return `https://steamcommunity.com/sharedfiles/filedetails/?id=${s.id}`
  if (s.site === 'loverslab') return `https://www.loverslab.com/files/file/${s.fileId}-x/`
  return s.url
}

export function sourceLabel(s: Source): string {
  return s.site === 'workshop' ? 'Workshop' : s.site === 'loverslab' ? 'LoversLab' : (s.label ?? 'Download')
}

export function SourceLinks({ mod }: { mod: Mod }) {
  return (
    <span className="links">
      {mod.sources.map((s, i) => (
        <a key={i} href={sourceUrl(s)} onClick={(e) => { e.preventDefault(); void window.api.openExternal(sourceUrl(s)) }}>
          {sourceLabel(s)}
        </a>
      ))}
    </span>
  )
}

/** The page a player reads about a mod: its Workshop / LoversLab page – for a file posted in a support thread, the thread. */
export function pageUrl(mod: Mod): string | undefined {
  const s = mod.sources[0]
  if (!s) return undefined
  return s.site === 'loverslab' && s.attachment && s.supportTopic ? s.supportTopic : sourceUrl(s)
}

/** A mod's name that opens its page (in the player's browser); clicking it inside a checkbox label does not tick it. */
export function ModName({ mod, strong = true }: { mod: Mod; strong?: boolean }) {
  const url = pageUrl(mod)
  const text = strong ? <strong>{mod.name}</strong> : <>{mod.name}</>
  if (!url) return text
  return <a className="mod-link" href={url} title="Open its page" onClick={(e) => { e.preventDefault(); e.stopPropagation(); void window.api.openExternal(url) }}>{text}</a>
}
