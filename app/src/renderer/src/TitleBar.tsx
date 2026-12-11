import { useEffect, useState } from 'react'
import icon from '../../../resources/icon.png'

/**
 * The window has no system frame (main/index.ts): this bar is where it is dragged, double-clicked to maximize, and
 * minimized, maximized or closed (taken from the WH3 app, 2026-12-11). Next to the name the app's version: once a new
 * version is downloaded it reads "0.5.7 → 0.5.8 · Restart" and installs it on a click; a copy that does not update itself
 * (portable, Linux folder) gets a link to the release page. On the right which game the app supports and the player's.
 */
export function TitleBar({ game, update, openSettings, notice }: { game?: React.ReactNode; update?: { version: string; url: string } | null; openSettings?: () => void; notice?: string }) {
  const [max, setMax] = useState(false)
  const [version, setVersion] = useState('')
  const [ready, setReady] = useState<string | null>(null)
  useEffect(() => {
    void window.api.appVersion?.().then(setVersion, () => undefined)
    return window.api.onUpdateReady?.((u) => setReady(u.version))
  }, [])
  useEffect(() => {
    void window.api.winIsMax?.().then(setMax, () => undefined)
    return window.api.onWinMax?.(setMax)
  }, [])
  const stop = (e: React.MouseEvent) => e.stopPropagation()
  return (
    <div className="titlebar" onDoubleClick={() => void window.api.winToggleMax()}>
      <img className="tb-icon" src={icon} alt="" />
      <span className="tb-name">Lewd Playset Builder</span>
      {version && (ready
        ? <span className="tb-ver ready" title={`Version ${ready} is downloaded – click to restart and install it`} onClick={() => void window.api.installUpdate()} onDoubleClick={stop}>{version} → {ready} · Restart</span>
        : update
          ? <span className="tb-ver ready" title="This copy (the portable exe or the Linux folder) does not update itself" onClick={() => void window.api.openExternal(update.url)} onDoubleClick={stop}>{version} → {update.version} · get it</span>
          : <span className="tb-ver" title={`Version ${version} – Settings`} onClick={openSettings} onDoubleClick={stop}>{version}</span>)}
      <span className="tb-game" onDoubleClick={stop}>{game}</span>
      {notice && <span className="tb-notice good-text" onDoubleClick={stop}>{notice}</span>}
      <div className="tb-buttons" onDoubleClick={stop}>
        <button title="Minimize" aria-label="Minimize" onClick={() => void window.api.winMinimize()}>
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 5.5h8" /></svg>
        </button>
        <button title={max ? 'Restore' : 'Maximize'} aria-label={max ? 'Restore' : 'Maximize'} onClick={() => void window.api.winToggleMax()}>
          {max
            ? <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 3.5h5v5h-5z M3.5 3.5V1.5h5v5h-1" /></svg>
            : <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5h7v7h-7z" /></svg>}
        </button>
        <button className="tb-close" title="Close" aria-label="Close" onClick={() => void window.api.winClose()}>
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>
        </button>
      </div>
    </div>
  )
}
