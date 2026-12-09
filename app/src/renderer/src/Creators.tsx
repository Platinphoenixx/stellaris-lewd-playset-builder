import type { Mod } from '@catalog/schema'

/**
 * "The people behind your playset" (2026-11-18, the maintainer: like the WH3 app, prominent donation pages for the
 * creators of the mods in the player's playset – only those). One card per person: the support pages a mod's own page
 * links (Mod.support), grouped – pages linked together on the same mods' pages are one person –, with the playset's
 * mods they are linked on. The name is the mod's author when a link carries it, else the name in the link; a link that
 * belongs to someone else than the page's author (an artist the page credits) says so.
 */
interface Person { name: string; credited?: string; links: { label: string; url: string; by?: string }[]; mods: Mod[] }

const ORDER = ['Patreon', 'Ko-fi', 'SubscribeStar', 'Buy Me a Coffee', 'Boosty', 'pixivFANBOX', 'Liberapay', 'PayPal']
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The name a support link carries (patreon.com/<name>, <name>.fanbox.cc, …); none for numeric ids and donate buttons. */
function nameInLink(url: string): string | undefined {
  try {
    const u = new URL(url)
    if (/\.fanbox\.cc$/.test(u.hostname)) return u.hostname.split('.')[0]
    const parts = u.pathname.split('/').filter(Boolean).filter((p) => !['c', 'cw', 'donate', 'tip', 'pools', 'paypalme'].includes(p.toLowerCase()))
    const name = parts[0]
    if (!name || /^user$|^bepatron$/i.test(name) || /^\d+$/.test(name) || name.length > 30) return undefined
    return decodeURIComponent(name).replace(/[_-]+/g, ' ')
  } catch { return undefined }
}

export function supportPeople(mods: Mod[]): Person[] {
  const withLinks = mods.filter((m) => m.support?.length)
  // mods that share a support page belong to one person (union of their pages)
  const groups: { urls: Set<string>; mods: Mod[] }[] = []
  for (const m of withLinks) {
    const urls = new Set(m.support!.map((s) => s.url.toLowerCase()))
    const hits = groups.filter((g) => [...urls].some((u) => g.urls.has(u)))
    const g = hits[0] ?? { urls: new Set<string>(), mods: [] }
    if (!hits.length) groups.push(g)
    for (const other of hits.slice(1)) { other.urls.forEach((u) => g.urls.add(u)); g.mods.push(...other.mods); groups.splice(groups.indexOf(other), 1) }
    urls.forEach((u) => g.urls.add(u)); g.mods.push(m)
  }
  return groups.map((g) => {
    const links = [...new Map(g.mods.flatMap((m) => m.support!).filter((s) => g.urls.has(s.url.toLowerCase())).map((s) => [s.url.toLowerCase(), s])).values()]
      .sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label))
    const authors = [...new Set(g.mods.map((m) => m.creators?.[0]?.name).filter((n): n is string => !!n))]
    const inLinks = links.map((l) => nameInLink(l.url)).filter((n): n is string => !!n)
    // the author, when one of the links carries their name (or no link carries any name)
    const author = authors.find((a) => !inLinks.length || inLinks.some((n) => norm(n).includes(norm(a).slice(0, 5)) || norm(a).includes(norm(n).slice(0, 5))))
    const by = links.find((l) => l.by)?.by // set by hand in the catalog
    const name = by ?? author ?? inLinks[0] ?? (authors[0] ? authors[0] : `The author of ${g.mods[0].name}`)
    const credited = !by && !author && authors.length && inLinks[0] ? authors[0] : undefined
    return { name, credited, links, mods: g.mods }
  }).sort((a, b) => b.mods.length - a.mods.length || a.name.localeCompare(b.name))
}


/** The other creators of the playset's mods – no support page known –, for a line of thanks under the cards. */
export function otherCreators(mods: Mod[], people: Person[]): string[] {
  const shown = new Set(people.flatMap((p) => [p.name, p.credited ?? '']).filter(Boolean).map(norm))
  const names = new Map<string, string>()
  for (const m of mods) for (const c of m.creators ?? []) { const k = norm(c.name); if (k && !shown.has(k) && !names.has(k)) names.set(k, c.name) }
  return [...names.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}
export function SupportCreators({ mods }: { mods: Mod[] }) {
  const people = supportPeople(mods)
  const others = otherCreators(mods, people)
  if (!people.length && !others.length) return null
  const open = (url: string) => (e: React.MouseEvent) => { e.preventDefault(); void window.api.openExternal(url) }
  return (
    <section className="support-people" aria-labelledby="support-people">
      <div className="section-head">
        <h2 id="support-people">The people behind your playset</h2>
        <span className="muted">These mods are made for free.{people.length > 0 && <> {people.length === 1 ? 'This creator accepts' : `${people.length} creators of your mods accept`} support – if you enjoy their work, a small thank-you keeps them modding.</>}</span>
      </div>
      {people.length > 0 && <div className="people">
        {people.map((p) => (
          <div key={p.links.map((l) => l.url).join('|')} className="person">
            <div className="person-head">
              <strong>{p.name}</strong>
              {p.credited && <span className="muted small">linked on {p.credited}'s mod page</span>}
            </div>
            <span className="muted small person-mods">{p.mods.slice(0, 4).map((m) => m.name.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim()).join(' · ')}{p.mods.length > 4 ? ` · +${p.mods.length - 4}` : ''}</span>
            <div className="person-links">
              {p.links.map((l) => (
                <a key={l.url} className="person-link" href={l.url} onClick={open(l.url)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.5h2c.7-1.3 2.2-2.5 4.3-2.5 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" /></svg>
                  {l.label}
                </a>
              ))}
            </div>
          </div>
        ))}
      </div>}
      {others.length > 0 && (
        <p className="also-made">
          <span className="muted">{people.length ? 'Also made by' : 'Made by'} </span>
          {others.join(', ')}
          <span className="muted"> – thank you!</span>
        </p>
      )}
    </section>
  )
}
