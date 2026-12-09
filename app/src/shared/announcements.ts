import { isNewerVersion } from './appversion'

/**
 * Lines the maintainer can show in the app without an app release (2026-11-26): catalog/announcements.json, published
 * next to the catalog (curator/publish-catalog.ts) and fetched with it (main/catalog.ts, every two hours); shown at once,
 * without a restart. Plain text only – nothing in the file can put markup or script into the app; links must be https and
 * open in the browser.
 *
 * {
 *   "schemaVersion": 1,
 *   "items": [{
 *     "id": "46-coming",            // unique; a dismissed line stays away by its id (a changed text needs a new id)
 *     "text": "…",                  // plain text, at most 400 characters
 *     "tone": "info",               // info | good | warn | bad
 *     "link": { "label": "…", "url": "https://…" },   // optional
 *     "from": "2026-11-26", "until": "2026-12-31",    // optional, dates (until included)
 *     "minApp": "0.4.9", "maxApp": "0.5.0",           // optional, app versions (both included)
 *     "game": "newer",              // optional: only when the player's game is "same" as the supported one, "newer" or "older"
 *     "dismissible": true           // optional, default true
 *   }]
 * }
 */
export type AnnouncementTone = 'info' | 'good' | 'warn' | 'bad'
export interface Announcement {
  id: string
  text: string
  tone: AnnouncementTone
  link?: { label: string; url: string }
  from?: string
  until?: string
  minApp?: string
  maxApp?: string
  game?: 'same' | 'newer' | 'older'
  dismissible: boolean
}

const TONES = new Set(['info', 'good', 'warn', 'bad'])
const DATE = /^\d{4}-\d{2}-\d{2}$/
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined)

/** The usable items of a file (anything malformed is left out, never shown half); undefined when it is no such file. */
export function parseAnnouncements(data: unknown): Announcement[] | undefined {
  const d = data as { schemaVersion?: unknown; items?: unknown }
  if (!d || typeof d !== 'object' || d.schemaVersion !== 1 || !Array.isArray(d.items)) return undefined
  const out: Announcement[] = []
  const ids = new Set<string>()
  for (const raw of d.items as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object') continue
    const id = str(raw.id, 80), text = str(raw.text, 400)
    if (!id || !text || ids.has(id)) continue
    const tone = typeof raw.tone === 'string' && TONES.has(raw.tone) ? (raw.tone as AnnouncementTone) : 'info'
    const l = raw.link as { label?: unknown; url?: unknown } | undefined
    const link = l && str(l.label, 60) && typeof l.url === 'string' && /^https:\/\/[^\s]+$/.test(l.url) && l.url.length <= 500 ? { label: str(l.label, 60)!, url: l.url } : undefined
    if (l && !link) continue // a link that is not https: the whole line is left out
    const date = (v: unknown) => (typeof v === 'string' && DATE.test(v) ? v : undefined)
    const ver = (v: unknown) => (typeof v === 'string' && VERSION.test(v) ? v : undefined)
    if ((raw.from !== undefined && !date(raw.from)) || (raw.until !== undefined && !date(raw.until))) continue
    if ((raw.minApp !== undefined && !ver(raw.minApp)) || (raw.maxApp !== undefined && !ver(raw.maxApp))) continue
    if (raw.game !== undefined && raw.game !== 'same' && raw.game !== 'newer' && raw.game !== 'older') continue
    ids.add(id)
    out.push({ id, text, tone, ...(link ? { link } : {}), ...(date(raw.from) ? { from: raw.from as string } : {}), ...(date(raw.until) ? { until: raw.until as string } : {}),
      ...(ver(raw.minApp) ? { minApp: raw.minApp as string } : {}), ...(ver(raw.maxApp) ? { maxApp: raw.maxApp as string } : {}),
      ...(raw.game ? { game: raw.game as Announcement['game'] } : {}), dismissible: raw.dismissible !== false })
  }
  return out
}

/** The lines to show now: in their dates, for this app version and game, not dismissed. */
export function visibleAnnouncements(items: Announcement[], ctx: { today: string; appVersion: string; game: 'same' | 'newer' | 'older' | 'unknown'; dismissed: Set<string> }): Announcement[] {
  return items.filter((a) =>
    (!a.from || ctx.today >= a.from) && (!a.until || ctx.today <= a.until) &&
    (!a.minApp || !isNewerVersion(a.minApp, ctx.appVersion)) && (!a.maxApp || !isNewerVersion(ctx.appVersion, a.maxApp)) &&
    (!a.game || a.game === ctx.game) && !(a.dismissible && ctx.dismissed.has(a.id)))
}
