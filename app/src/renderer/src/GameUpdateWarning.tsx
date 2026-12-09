import { useState } from 'react'
import { compareGameVersions } from '@core/version'

const SEEN = 'app.gameUpdateSeen'

/**
 * The game was updated past the version the catalog is checked against (2026-11-20, the maintainer: very prominent, with
 * how to go back; once dismissed it stays away until the next game update). Steam keeps Stellaris' older versions as beta
 * branches named by their number (2.1.3 … 4.0.23, 4.4.6, 4.5.2 – read from Steam's app info on the maintainer's PC).
 */
export function GameUpdateWarning({ installed, target }: { installed?: string; target?: string }) {
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(SEEN) ?? '' } catch { return '' } })
  if (!installed || !target || compareGameVersions(installed, target) <= 0 || seen === installed) return null
  const compat = target.split('.').slice(0, 2).join('.')
  const patchOnly = installed.split('.').slice(0, 2).join('.') === compat
  const hide = () => { setSeen(installed); try { localStorage.setItem(SEEN, installed) } catch { /* shown again next start */ } }
  return (
    <div className="gate" role="alertdialog" aria-modal="true" aria-labelledby="gu-title">
      <div className="gate-box game-update">
        <div className="gu-head">
          <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3 2 21h20L12 3z" /><path d="M12 10v5" /><path d="M12 18h.01" /></svg>
          <h1 id="gu-title">Stellaris was updated to {installed}</h1>
        </div>
        <p className="gu-lead">
          This app, its catalog, the merge patch and its repairs are checked against <strong>Stellaris {target}</strong>.{' '}
          {patchOnly
            ? <>{installed} is a patch for {compat}: most mods keep working, but patches have renamed things before (4.5.2 renamed the upkeep variables) – until the catalog is checked against it, nobody knows which mods it breaks.</>
            : <>After a game update many mods break until their authors update them – crashes, endless pop-ups, missing texts and buttons – and the app cannot tell which yet.</>}
        </p>
        <p className="gu-lead">Saves made in {installed} cannot be loaded in {target}.</p>
        {!patchOnly && <p className="gu-lead">Until then the app holds back the merge patch: it is made for {target} and is not written again for {installed} unless you say so.</p>}
        <h2>Go back to {target} (recommended until the catalog is updated)</h2>
        <ol className="gu-steps">
          <li>Close the game and the Paradox launcher.</li>
          <li>In Steam: <strong>Library</strong> → right-click <strong>Stellaris</strong> → <strong>Properties…</strong> → <strong>Betas</strong>.</li>
          <li>Under <strong>Beta Participation</strong> choose <strong>{target}</strong>. Paradox keeps the older versions there, named by their number; if {target} is not listed yet, take the newest {compat} one.</li>
          <li>Steam downloads that version. Start the launcher as usual – your playsets, the merge patch and the merged mod stay as they are.</li>
        </ol>
        <p className="muted small">
          Later, to get the newest version again: the same place, Beta Participation → <strong>None</strong>. Workshop mods update by
          themselves – a mod its author has already updated for {installed} may not work on {target}; the catalog shows how each one stands.
          The app tells you when a new version with an updated catalog is out.
        </p>
        <div className="gate-actions">
          <button className="btn primary" onClick={() => void window.api.openExternal('steam://nav/games/details/281990')}>Open Stellaris in Steam</button>
          <button className="btn" onClick={hide}>Got it – hide until the next game update</button>
        </div>
      </div>
    </div>
  )
}
