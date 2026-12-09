import { useState } from 'react'
import type { GameInfo } from '@shared/api'
import { folderRisks, risksKey, type FolderRisk } from '@shared/folders'

const SEEN = 'app.folderWarningSeen'
const seen = () => { try { return localStorage.getItem(SEEN) ?? '' } catch { return '' } }

/** C:\Users\<name> from a path like C:\Users\<name>\OneDrive\Documents\… (the folder above the cloud folder). */
function homeOf(path: string, service: string): string | undefined {
  const i = path.search(new RegExp(`[\\\\/]${service}`, 'i'))
  return i > 0 ? path.slice(0, i) : undefined
}
const sep = (p: string) => (p.includes('\\') ? '\\' : '/')

function Risk({ r, all }: { r: FolderRisk; all: FolderRisk[] }) {
  if (r.folder === 'userDir' && r.kind === 'synced') {
    const docs = r.path.replace(/[\\/]Paradox Interactive[\\/]Stellaris[\\/]?$/i, '')
    const home = homeOf(r.path, r.service!)
    const local = home ? `${home}${sep(home)}Documents` : 'your local Documents folder'
    return (
      <>
        <h3>Your Stellaris folder is in {r.service}</h3>
        <p><code>{r.path}</code></p>
        <p>
          {r.service} is known to cause serious trouble with Stellaris mods, often only later: it locks files while it uploads
          them, can keep files "online only" (the game then finds them missing), uploads every mod, merged mod and save
          (gigabytes) and can rename files. Mods then fail to load, and playsets or saves get out of step.
        </p>
        {r.service!.toLowerCase().startsWith('onedrive') ? (
          <ol>
            <li>Close the game, the Paradox launcher and this app.</li>
            <li>In OneDrive: <b>Settings → Sync and backup → Manage backup</b> → turn off <b>Documents</b>. Windows then uses {local} again; your files stay in OneDrive.</li>
            <li>Move the folder <b>Paradox Interactive</b> from <code>{docs}</code> to <code>{local}</code>.</li>
            <li>Start the Paradox launcher once, then this app – it finds the new place by itself. If it does not, choose it under <b>Game</b>.</li>
          </ol>
        ) : (
          <p>Move <b>Documents</b> (or at least <b>Paradox Interactive</b>) out of the {r.service} folder, or stop syncing it.</p>
        )}
        {all.some((x) => x.folder === 'userDir' && x.kind === 'non-ascii') && (
          <p className="muted">The path also has non-Latin characters: the game does not load mods registered with such a full path. The mods this app installs are registered relative to the Stellaris folder, so they work.</p>
        )}
      </>
    )
  }
  if (r.folder === 'userDir') {
    if (all.some((x) => x.folder === 'userDir' && x.kind === 'synced')) return null
    return (
      <>
        <h3>Your Stellaris folder has non-Latin characters in its path</h3>
        <p><code>{r.path}</code></p>
        <p>
          The game does not load a mod whose .mod file names such a full path. The mods this app installs are registered
          relative to the Stellaris folder (<code>path="mod/&lt;folder&gt;"</code>) and work. A mod you install by hand needs
          the same in its .mod file.
        </p>
      </>
    )
  }
  const what = r.folder === 'workshopDir' ? 'Workshop mods' : 'Stellaris'
  if (r.kind === 'synced') return (
    <>
      <h3>{what} are in {r.service}</h3>
      <p><code>{r.path}</code></p>
      <p>Syncing a Steam library to the cloud locks and uploads its files. Move the library elsewhere: Steam → Settings → Storage.</p>
    </>
  )
  if (all.some((x) => x.folder === r.folder && x.kind === 'synced')) return null
  return (
    <>
      <h3>{what} are in a folder with non-Latin characters</h3>
      <p><code>{r.path}</code></p>
      <p>
        The game reads Workshop mods by their full path, and it does not load mods from such paths. If your Workshop mods
        do not work in the game, move the Steam library to a folder with plain Latin letters: Steam → Settings → Storage.
      </p>
    </>
  )
}

/**
 * A warning when the game's folders are in a cloud-synced folder (OneDrive) or have non-Latin characters in their path
 * (shared/folders.ts). Shown on every page until "Got it"; afterwards the Game tab keeps a short line. It comes back when
 * the folders change.
 */
export function FolderWarning({ game, onGameTab }: { game: GameInfo; onGameTab: boolean }) {
  const risks = folderRisks(game)
  const key = risksKey(risks)
  const [hidden, setHidden] = useState(() => !!key && seen() === key)
  if (!risks.length) return null
  if (hidden) return onGameTab ? (
    <div className="banner warn">
      {risks.some((r) => r.kind === 'synced') ? `Your game's folders are in ${risks.find((r) => r.kind === 'synced')!.service} – that causes trouble with mods.` : 'A game folder has non-Latin characters in its path.'}{' '}
      <button className="btn small" onClick={() => { try { localStorage.removeItem(SEEN) } catch { /* shown anyway */ } setHidden(false) }}>Show how to fix it</button>
    </div>
  ) : null
  const synced = risks.some((r) => r.kind === 'synced')
  return (
    <div className={`folder-warning ${synced ? 'bad' : 'warn'}`} role="alert">
      {risks.map((r) => <Risk key={`${r.kind}:${r.folder}`} r={r} all={risks} />)}
      <div className="folder-warning-actions">
        <button className="btn" onClick={() => { try { localStorage.setItem(SEEN, key) } catch { /* hidden for now */ } setHidden(true) }}>Got it</button>
      </div>
    </div>
  )
}
