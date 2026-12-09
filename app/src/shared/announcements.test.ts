import { describe, expect, it } from 'vitest'
import { parseAnnouncements, visibleAnnouncements } from './announcements'

const file = (items: unknown[]) => ({ schemaVersion: 1, items })
const ctx = { today: '2026-11-26', appVersion: '0.4.9', game: 'same' as const, dismissed: new Set<string>() }

describe('announcements (lines shown without an app release, 2026-11-26)', () => {
  it('reads valid items and leaves out malformed ones whole', () => {
    const a = parseAnnouncements(file([
      { id: 'a', text: 'Stellaris 4.6 update coming soon', tone: 'info' },
      { id: 'b', text: 'with a link', link: { label: 'Read more', url: 'https://www.loverslab.com/x' } },
      { id: 'c', text: 'http link', link: { label: 'x', url: 'http://example.com' } },
      { id: 'd', text: 'script link', link: { label: 'x', url: 'javascript:alert(1)' } },
      { id: '', text: 'no id' },
      { id: 'e', text: 'x'.repeat(401) },
      { id: 'f', text: 'bad date', until: 'soon' },
      { id: 'g', text: 'bad game', game: 'all' },
      { id: 'a', text: 'duplicate id' },
      { id: 'h', text: 'unknown tone becomes info', tone: 'purple' }
    ]))!
    expect(a.map((x) => x.id)).toEqual(['a', 'b', 'h'])
    expect(a[0]).toEqual({ id: 'a', text: 'Stellaris 4.6 update coming soon', tone: 'info', dismissible: true })
    expect(a[2].tone).toBe('info')
    expect(parseAnnouncements({ items: [] })).toBeUndefined()
    expect(parseAnnouncements(null)).toBeUndefined()
  })
  it('shows a line only in its dates, app versions and game, and not when dismissed', () => {
    const a = parseAnnouncements(file([
      { id: 'all', text: 'x' },
      { id: 'later', text: 'x', from: '2026-11-27' },
      { id: 'over', text: 'x', until: '2026-11-25' },
      { id: 'today', text: 'x', until: '2026-11-26' },
      { id: 'newapp', text: 'x', minApp: '0.5.0' },
      { id: 'oldapp', text: 'x', maxApp: '0.4.8' },
      { id: 'on46', text: 'x', game: 'newer' },
      { id: 'gone', text: 'x' },
      { id: 'sticky', text: 'x', dismissible: false }
    ]))!
    const shown = visibleAnnouncements(a, { ...ctx, dismissed: new Set(['gone', 'sticky']) }).map((x) => x.id)
    expect(shown).toEqual(['all', 'today', 'sticky'])
    expect(visibleAnnouncements(a, { ...ctx, game: 'newer', dismissed: new Set() }).map((x) => x.id)).toContain('on46')
  })
})
