import { useState } from 'react'
import type { Scan } from '@shared/api'

type Kind = 'gameDir' | 'workshopDir' | 'userDir'
const FOLDERS: { kind: Kind; label: string; what: string }[] = [
  { kind: 'gameDir', label: 'Game folder', what: 'the folder with launcher-settings.json (steamapps/common/Stellaris)' },
  { kind: 'workshopDir', label: 'Workshop items', what: 'steamapps/workshop/content/281990' },
  { kind: 'userDir', label: 'Stellaris user folder', what: 'Paradox Interactive/Stellaris – with the "mod" folder and launcher-v2.sqlite' }
]

/** `scan` missing: it failed (the message is above) – the folders can be chosen all the same, or looked for again. */
export function GameView({ scan, target, onRescan }: { scan?: Scan; target?: string; onRescan: () => Promise<unknown> }) {
  const game: Scan['game'] = scan?.game ?? { problems: [] }
  const counts = { current: 0, outdated: 0, newer: 0, 'no-version': 0 }
  for (const m of scan?.mods ?? []) counts[m.status]++
  const [busy, setBusy] = useState<Kind>()
  const [note, setNote] = useState<{ kind: Kind; text: string; bad?: boolean }>()
  const choose = async (kind: Kind, reset = false) => {
    setBusy(kind); setNote(undefined)
    try {
      const r = await window.api.chooseFolder(kind, reset)
      if (r.error) setNote({ kind, text: r.error, bad: true })
      else if (!r.canceled) { await onRescan(); setNote({ kind, text: reset ? 'The app looks for it by itself again.' : `Taken: ${r.dir}` }) }
    } catch (e) { setNote({ kind, text: (e as Error).message, bad: true }) } finally { setBusy(undefined) }
  }
  return (
    <section className="game">
      <dl>
        <dt>Version</dt>
        <dd>{game.version ? `${game.version.codename ?? ''} ${game.version.raw}` : '–'}
          {target && <span className="muted"> – the catalog and all checks are for {target}</span>}</dd>
        {FOLDERS.map((f) => {
          const chosen = game.chosen?.includes(f.kind)
          return [
            <dt key={`${f.kind}-t`}>{f.label}</dt>,
            <dd key={`${f.kind}-d`}>
              <span>{game[f.kind] ?? <span className="warn-text">{scan ? 'not found' : 'not read'}</span>}</span>
              <span className="muted small"> · {chosen ? 'chosen by you' : !scan ? f.what : game[f.kind] ? 'found by the app' : f.what}</span>
              <span className="folder-actions">
                <button className="btn small" disabled={!!busy} onClick={() => void choose(f.kind)}>{busy === f.kind ? 'Choosing…' : 'Choose…'}</button>
                {(chosen || !scan) && <button className="btn ghost small" disabled={!!busy} onClick={() => void choose(f.kind, true)}>Find it automatically</button>}
              </span>
              {note?.kind === f.kind && <div className={`small ${note.bad ? 'bad-text' : 'muted'}`}>{note.text}</div>}
            </dd>
          ]
        })}
        {scan && <><dt>Installed mods</dt>
        <dd>
          {scan.mods.length}: {counts.current} made for {target ?? 'this version'}, {counts.outdated} for an older game, {counts.newer > 0 && <>{counts.newer} already for a newer game, </>}{counts['no-version']} without a version
        </dd>
        <dt>Launcher playsets</dt>
        <dd>{scan.playsets.map((p) => p.name).join(', ') || '–'}</dd></>}
      </dl>
      <p className="muted small">
        The app finds these folders by itself on a usual Windows install, and looks in the usual places on Linux (Steam in
        ~/.local/share/Steam, Flatpak, Snap; the user folder in ~/.local/share/Paradox Interactive/Stellaris). Where it cannot
        (another Documents folder, the app or the game running through Proton – there the user folder is inside the game's
        Proton prefix), choose them here; picking a folder one level higher (the Steam library, "Paradox Interactive") works too.
      </p>
      {game.problems.map((p) => <div key={p} className="banner error">{p}</div>)}
    </section>
  )
}
