import { useEffect, useState } from 'react'
import type { Catalog } from '@catalog/schema'
import type { Scan } from '@shared/api'
import { visibleAnnouncements, type Announcement } from '@shared/announcements'
import { supportState } from './SupportedVersion'

const DISMISSED = 'app.announcementsDismissed'
const readDismissed = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(DISMISSED) ?? '[]') as string[]) } catch { return new Set() } }

/**
 * The maintainer's lines (catalog/announcements.json, shared/announcements.ts): plain text, a link opens in the browser.
 * They update while the app runs; × hides one for this viewer (by its id). Since the new look (2026-12-11) they are cards
 * in the start page's news column (`variant="news"`); warnings are a line above every page instead.
 */
export function Announcements({ catalog, scan, appVersion, variant = 'banner' }: { catalog: Catalog; scan?: Scan; appVersion?: string; variant?: 'banner' | 'news' }) {
  const [items, setItems] = useState<Announcement[]>([])
  const [dismissed, setDismissed] = useState(readDismissed)
  useEffect(() => {
    if (!window.api.getAnnouncements) return
    const load = () => { void window.api.getAnnouncements().then(setItems, () => undefined) }
    load()
    return window.api.onAnnouncements(load)
  }, [])
  if (!appVersion) return null
  const all = visibleAnnouncements(items, { today: new Date().toISOString().slice(0, 10), appVersion, game: supportState(catalog, scan).fit, dismissed })
  // the banner above every page only for warnings; everything is in the start page's news
  // (the start page's news has the others – a warning would be there twice)
  const shown = all.filter((a) => (a.tone === 'warn' || a.tone === 'bad') === (variant === 'banner'))
  if (!shown.length) return null
  const dismiss = (id: string) => {
    const next = new Set(dismissed).add(id)
    try { localStorage.setItem(DISMISSED, JSON.stringify([...next])) } catch { /* hidden for now */ }
    setDismissed(next)
  }
  const cls = { info: 'info', good: 'good', warn: 'warn', bad: 'error' } as const
  if (variant === 'news') return (
    <>
      {shown.map((a) => (
        <div key={a.id} className={`dcard news-item ${cls[a.tone]}`}>
          <span>{a.text}</span>
          {a.link && <a href={a.link.url} onClick={(e) => { e.preventDefault(); void window.api.openExternal(a.link!.url) }}>{a.link.label}</a>}
          {a.dismissible && <button className="announcement-x" title="Hide this" aria-label="Hide this" onClick={() => dismiss(a.id)}>×</button>}
        </div>
      ))}
    </>
  )
  return (
    <>
      {shown.map((a) => (
        <div key={a.id} className={`banner announcement ${cls[a.tone]}`} role={a.tone === 'bad' || a.tone === 'warn' ? 'alert' : 'status'}>
          <span>{a.text}</span>
          {a.link && <a href={a.link.url} onClick={(e) => { e.preventDefault(); void window.api.openExternal(a.link!.url) }}>{a.link.label}</a>}
          {a.dismissible && <button className="announcement-x" title="Hide this" aria-label="Hide this" onClick={() => dismiss(a.id)}>×</button>}
        </div>
      ))}
    </>
  )
}
