import type { Catalog } from '@catalog/schema'
import type { Scan } from '@shared/api'
import { compareGameVersions } from '@core/version'

/**
 * Which Stellaris version the app supports (2026-11-26, the maintainer: only the newest is supported, and the app should
 * say so clearly): the catalog's version, the player's game against it, and the catalog's note about the next version.
 */
export function supportState(catalog: Catalog, scan?: Scan): { installed?: string; fit: 'same' | 'newer' | 'older' | 'unknown' } {
  const installed = scan?.game.version?.raw
  if (!installed) return { fit: 'unknown' }
  const c = compareGameVersions(installed, catalog.game.version)
  // the same major.minor counts as supported (4.5.4 vs 4.5.3 is a hotfix apart); a newer or older minor is not
  if (scan!.game.version!.compat === catalog.game.compat) return { installed, fit: 'same' }
  return { installed, fit: c > 0 ? 'newer' : 'older' }
}

const name = (catalog: Catalog) => `Stellaris ${catalog.game.version}${catalog.game.codename ? ` "${catalog.game.codename}"` : ''}`

/** The line in the top bar. */
export function SupportedVersionLine({ catalog, scan }: { catalog: Catalog; scan?: Scan }) {
  const s = supportState(catalog, scan)
  return (
    <span title={catalog.game.note ?? 'The catalog and every check are for this version. The catalog updates itself (checked every two hours).'}>
      Supports <b className="supported-version">{name(catalog)}</b>
      {s.fit === 'same' && <span className="good-text"> · your game ✓</span>}
      {s.fit === 'newer' && <span className="bad-text"> · your game {s.installed} – not supported yet</span>}
      {s.fit === 'older' && <span className="bad-text"> · your game {s.installed} – older</span>}
      <span className="muted"> · catalog {catalog.generatedAt.slice(0, 10)}</span>
    </span>
  )
}

/** The box on the start page. */
export function SupportedVersionBox({ catalog, scan }: { catalog: Catalog; scan?: Scan }) {
  const s = supportState(catalog, scan)
  return (
    <div className={`support-box ${s.fit === 'newer' || s.fit === 'older' ? 'bad' : ''}`}>
      <p>
        <b>This app supports {name(catalog)}.</b> The catalog, its checks and the merge patch are made for this one
        version of the game.
      </p>
      {s.fit === 'same' && <p className="good-text">Your game is {s.installed} – that fits.</p>}
      {s.fit === 'newer' && <p className="bad-text">Your game is {s.installed}, which is not supported yet. Many mods do not work on it yet.</p>}
      {s.fit === 'older' && <p className="bad-text">Your game is {s.installed}, older than {catalog.game.version}. Update it in Steam.</p>}
      {catalog.game.note && <p className="muted">{catalog.game.note}</p>}
    </div>
  )
}
