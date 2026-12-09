import { useState } from 'react'
import { OTHER_APPS } from '@shared/api'
import wh3Icon from '../../../resources/wh3-icon.png'

const ICONS: Record<string, string> = { wh3: wh3Icon }
const KEY = 'app.otherAppsHidden'

/**
 * The maintainer's other apps (2026-11-18: "advertising" for the WH3 Lewd Mod Manager, with a link to its LoversLab page).
 * Can be put away; it stays away for this viewer (localStorage) until a new app is added to the list.
 */
export function OtherApps({ variant = 'card' }: { variant?: 'card' | 'wide' }) {
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } })
  const shown = OTHER_APPS.filter((a) => !hidden.includes(a.id))
  if (!shown.length) return null
  const hide = (id: string) => { const h = [...hidden, id]; setHidden(h); try { localStorage.setItem(KEY, JSON.stringify(h)) } catch { /* shown again next time */ } }
  const open = (url: string) => (e: React.MouseEvent) => { e.preventDefault(); void window.api.openExternal(url) }
  return (
    <>
      {shown.map((a) => (
        <aside key={a.id} className={`other-app ${variant}`} aria-label={`Also by the same maker: ${a.name}`}>
          <img src={ICONS[a.id]} alt="" width={48} height={48} />
          <div className="other-app-text">
            <span className="other-app-eyebrow">Also by the same maker</span>
            <strong>{a.name}</strong>
            <span className="muted small">{a.pitch}</span>
            <a href={a.url} onClick={open(a.url)} className="other-app-link">See it on LoversLab</a>
          </div>
          <button className="other-app-close" aria-label={`Hide ${a.name}`} title="Hide" onClick={() => hide(a.id)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </aside>
      ))}
    </>
  )
}
