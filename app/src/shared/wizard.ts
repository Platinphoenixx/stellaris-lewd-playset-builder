import type { Catalog, Mod, Relation } from '@catalog/schema'
import { compareGameVersions } from '@core/version'

/**
 * The setup wizard for players: questions about which options should be available, each answered by ticking mods
 * (multi-select). Every mod shows up in one step only: the step of its main (first) category, else the first step
 * that takes any of its categories. Inside a step, sub-categories (Mod.tags, grouped by Catalog.tagGroups) narrow the
 * cards. Requirements, patches, conflicts and the load order are worked out underneath (resolvePlayset).
 */
export interface WizardStep {
  id: string
  title: string
  question: string
  help: string
  /** Catalog categories this step takes. */
  cats: string[]
  /** Further condition (lewd or not, loading screens, …). */
  when?: (m: Mod) => boolean
  /** Tag groups shown as filter chips. */
  groups?: string[]
}

const has = (m: Mod, ...cats: string[]) => cats.some((c) => m.categories.includes(c as never))

/** Every playset is a Lustful Void playset (the maintainer, 2026-11-17): LV is always in, its add-ons have their own step. */
export const CENTER = 'll:8719'
const isCenter = (id: string) => id === CENTER || id.startsWith(`${CENTER}/`)
/** Requires LV (or one of the mods on LV's own page). */
export const requiresLv = (m: Mod) => m.relations.some((r) => r.type === 'requires' && [r.target].flat().some(isCenter))
/** LV's add-ons: the other mods on LV's page, and mods made as LV extensions (named so and requiring LV) – not patches or translations. */
export const isLvAddon = (m: Mod) => m.id !== CENTER && !has(m, 'patch', 'translation') && (m.id.startsWith(`${CENTER}/`) || (/\bLV\b|lustful void/i.test(m.name) && requiresLv(m)))
/** How a mod stands to LV: made for it, played together with it in a test game, or not tested with it yet. */
export function lvRelation(m: Mod): 'center' | 'made' | 'older' | 'tested' | 'untested' {
  if (m.id === CENTER) return 'center'
  if (m.olderThan?.kind === 'addon') return 'older'
  if (isCenter(m.id) || requiresLv(m)) return 'made'
  return m.runtimeTest ? 'tested' : 'untested'
}
// a loading screen mod by its name – not a portrait pack whose page also offers loading screens (Apollo's parasite pack:
// its main file is 467 portraits in 7 sets; the loading screens are an optional extra)
// the Species step is about looks (the maintainer, 2026-11-18: "only visual things, not Trait Diversity"): a mod belongs
// there when it is a portrait mod or brings portraits; a species mod whose files show only traits, civics or origins
// (Trait Diversity, Psionic Species Expansion) goes to Gameplay or, when lewd, to Lewd mechanics. Mods not read yet stay.
const looks = (m: Mod) => has(m, 'portraits') || (m.provides?.portraits ?? 0) > 0 || (m.provides?.portraitSets?.length ?? 0) > 0 || !m.provides
const loadingScreens = (m: Mod) => /loading ?screen/i.test(m.name) && !m.provides?.portraitSets?.length

export const STEPS: WizardStep[] = [
  { id: 'lv', title: 'Lustful Void', cats: [], when: isLvAddon,
    question: 'Lustful Void is the base of every playset. Which of its add-ons do you want?',
    help: 'Lustful Void and what it needs are always in. Here: the other files on its page (advisors, lewd rooms, the base-game overwrites) and mods made as LV extensions.' },
  { id: 'framework', title: 'Frameworks', cats: ['framework'],
    question: 'Which other frameworks should your game build on?',
    help: 'Big systems and rule changes other mods build on, besides Lustful Void (which is always in). Take one when a mod you have needs or recommends it – each card says which, and whether that mod is in your playset. They change rules for the whole game: more is not better. Universal patches and mergers that combine the changes of many mods say on their card whether the merge patch the app makes at the end (step "Your playset") does the same job – then you need either them or the merge patch, not both.' },
  { id: 'species', title: 'Species', cats: ['portraits', 'species'], when: (m) => !loadingScreens(m) && looks(m), groups: ['species-type', 'who', 'style', 'adds'],
    question: 'Which species and species looks should be available?',
    help: 'Looks: portrait packs add looks you can pick for your own empire and that other species in the galaxy can have; species packs bring whole species with their own looks (and often traits, origins or civics). Mods that only add traits, civics or origins are under Gameplay or Lewd mechanics. Tick as many as you like – the filters only narrow what you see.' },
  { id: 'mechanics', title: 'Lewd mechanics', cats: ['feature', 'species'], when: (m) => m.lewd, groups: ['content', 'adds'],
    question: 'Which lewd mechanics do you want?',
    help: 'Jobs, buildings, civics, traits, edicts and technologies.' },
  { id: 'events', title: 'Lewd events', cats: ['events'], when: (m) => m.lewd, groups: ['content'],
    question: 'Which lewd events and stories do you want?',
    help: 'Event chains and story packs.' },
  { id: 'diplomacy', title: 'Lewd diplomacy', cats: ['diplomacy'], when: (m) => m.lewd, groups: ['content'],
    question: 'Which lewd diplomacy do you want?',
    help: 'Diplomacy, subject types, federations and the messages between empires.' },
  { id: 'texts', title: 'Names & texts', cats: ['text'], groups: ['content'],
    question: 'Which names and texts do you want?',
    help: 'Name lists and message texts.' },
  { id: 'loading', title: 'Loading screens', cats: ['portraits', 'audio', 'ui'], when: loadingScreens, groups: ['who', 'style'],
    question: 'Which loading screens do you want?',
    help: 'Pictures shown while the game loads.' },
  { id: 'audio', title: 'Advisors & music', cats: ['audio'], when: (m) => !has(m, 'ui'),
    question: 'Which advisors and music do you want?',
    help: 'Advisor voices and soundtracks.' },
  { id: 'ui', title: 'Interface', cats: ['ui'],
    question: 'Which interface mods do you play with?',
    help: 'UI Overhaul Dynamic, planet views, bigger portraits, …' },
  { id: 'ships', title: 'Ships', cats: ['ships'],
    question: 'Which ships and shipsets do you want?',
    help: 'Shipsets and ship components.' },
  { id: 'gameplay', title: 'Gameplay', cats: ['gameplay', 'events', 'feature', 'diplomacy', 'species'], when: (m) => !m.lewd,
    question: 'Which gameplay mods do you play with?',
    help: 'General gameplay mods and event packs – not lewd themselves, but checked against your other choices.' },
  { id: 'tweaks', title: 'Tweaks', cats: ['qol'],
    question: 'Which tweaks do you want?',
    help: 'Small changes: more trait picks, building slots, limits.' }
]

const fits = (s: WizardStep, m: Mod, cat: string) => s.cats.includes(cat) && (!s.when || s.when(m))
/** The step a mod is offered in: by its main category first, then by any of its categories. */
export function stepOf(m: Mod): WizardStep | undefined {
  if (isLvAddon(m)) return STEPS[0]
  return STEPS.find((s) => fits(s, m, m.categories[0])) ?? STEPS.find((s) => m.categories.some((c) => fits(s, m, c)))
}

/** Entries a player can choose at all: not hidden, not tools, not outdated copies (their successor is listed). */
/** Whether a mod fits the installed game: one made for a newer game (Mod.forGame, major.minor) only from that version on. */
export function fitsGame(m: Mod, game: string): boolean {
  return !m.forGame || compareGameVersions(game.replace(/^v/i, '').split('.').slice(0, 2).join('.'), m.forGame) >= 0
}

/** The entry to use for an id: an outdated entry's successor (`verdict.use`, followed up to five steps), else the id itself.
 *  Saved ids from an older catalog (a pick, an accepted suggestion) count as their successor. */
export function currentId(byId: Map<string, Mod>, t: string): string {
  let x = byId.get(t)
  for (let i = 0; x && !selectable(x) && x.verdict?.use && byId.has(x.verdict.use) && i < 5; i++) x = byId.get(x.verdict.use)
  return x?.id ?? t
}

export function selectable(m: Mod): boolean {
  if (m.hidden || has(m, 'tool') || m.outOfScope) return false
  return !['dead', 'gone', 'updated', 'replaced'].includes(m.verdict?.kind ?? '')
}
/**
 * A mod of the player's own: a local copy the catalog knows but does not offer (`local:…`, hidden – private updates of
 * other mods, own species packs). Never offered in the steps; taken over from the player's playset like the others.
 */
export const isOwn = (m: Mod) => m.id.startsWith('local:') && !!m.hidden && !m.outOfScope && !['dead', 'gone'].includes(m.verdict?.kind ?? '')
/** A broken mod, or one whose requirement cannot be met, is shown (with the reason) but cannot be ticked. */
export const blocked = (m: Mod) => m.verdict?.kind === 'broken' || !!m.unmet

/** "StrikeCruiser" → "Strike Cruiser" (NSC3 names its ship classes in one word) */
export const shipClassName = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2')
/** "5 warship classes (Strike Cruiser, …)" when all are missing, else the ones that are */
export const shipClassList = (missing: string[], all: string[]) =>
  missing.length === all.length ? `${all.length} warship classes (${missing.map(shipClassName).join(', ')})` : missing.map(shipClassName).join(', ')
/** what the game shows instead: the fallback culture's ships ("mammalian_01" → "mammalian ships") */
export const fallbackLook = (f: string[]) =>
  f.length ? `${f.map((c) => c.replace(/_\d+$/, '').replace(/_/g, ' ')).join(' / ')} ships` : "another shipset's ships"

/** How many other (choosable) mods need or recommend each mod – "essential" mods are needed by many. */
export interface References { required: number; recommended: number; requiredBy: string[]; recommendedBy: string[] }
export function referenceCounts(catalog: Catalog): Map<string, References> {
  const out = new Map<string, References>()
  for (const m of catalog.mods.filter(selectable)) for (const r of m.relations) {
    if (r.type !== 'requires' && r.type !== 'recommends') continue
    // a "one of" requirement (a translation that fits several versions of a mod) needs none of them in particular
    if (targets(r).length > 1) continue
    for (const t of targets(r)) {
      const c = out.get(t) ?? out.set(t, { required: 0, recommended: 0, requiredBy: [], recommendedBy: [] }).get(t)!
      if (r.type === 'requires') { c.required++; c.requiredBy.push(m.id) } else { c.recommended++; c.recommendedBy.push(m.id) }
    }
  }
  return out
}

/** step id → the mods offered there (each mod in its first matching step), up-to-date ones and ones with pictures first. */
export function stepOptions(catalog: Catalog): Map<string, Mod[]> {
  const out = new Map(STEPS.map((s) => [s.id, [] as Mod[]]))
  // patches and translations are not asked for: they are suggested once the mods they are for are in (resolvePlayset)
  for (const m of catalog.mods.filter((x) => selectable(x) && x.id !== CENTER && !has(x, 'patch', 'translation'))) {
    const step = stepOf(m)
    if (step) out.get(step.id)!.push(m)
  }
  const rank = (m: Mod) => ({ current: 0, 'likely-ok': 1, check: 2, broken: 4 } as Record<string, number>)[m.verdict?.kind ?? ''] ?? 3
  const refs = referenceCounts(catalog)
  const used = (m: Mod) => (refs.get(m.id)?.required ?? 0) * 2 + (refs.get(m.id)?.recommended ?? 0)
  // what cannot be used and what was written for an older Lustful Void goes last
  const late = (m: Mod) => (m.unmet ? 2 : m.olderThan ? 1 : 0)
  for (const list of out.values()) list.sort((a, b) => late(a) - late(b) || rank(a) - rank(b) || used(b) - used(a) || Number(!!b.images?.length) - Number(!!a.images?.length) || a.name.localeCompare(b.name))
  return out
}

export interface PlaysetEntry {
  mod: Mod
  /** Why it is in: picked by the player, required by another mod, or a patch for two picked mods. */
  reason: { kind: 'base' } | { kind: 'picked' } | { kind: 'required'; by: string[] } | { kind: 'patch'; for: string[] } | { kind: 'recommended'; by: string[] }
}
export interface PlaysetIssue {
  tone: 'bad' | 'warn' | 'info'
  text: string
  mods: string[]
  /** what the player can do about it: take a mod out of the playset, or add one (a pick, or a suggested patch) */
  actions?: IssueAction[]
}
/** what the player can do about a note: take a mod out, add one, or put a mod they moved back to the app's place for it */
export interface IssueAction { do: 'remove' | 'add' | 'unmove'; id: string }
const rm = (...ids: string[]): IssueAction[] => ids.map((id) => ({ do: 'remove', id }))
const add = (...ids: string[]): IssueAction[] => ids.map((id) => ({ do: 'add', id }))
export interface ResolvedPlayset {
  /** In load order. */
  entries: PlaysetEntry[]
  issues: PlaysetIssue[]
  /** Patches and translations for mods in the playset that the player may add (all their targets are in). */
  suggestedPatches: Mod[]
  /** Mods the playset's mods recommend on their pages (not in the playset yet), with who recommends them. */
  recommended: { mod: Mod; by: string[] }[]
  /** Pairs of mods in the playset that change the same files or objects. */
  overlaps: number
}

const targets = (r: Relation) => [r.target].flat()
/** The mods a patch is for (what it patches) – for a translation or a patch without "patches", what it requires. */
export function forWhat(m: Mod): string[] {
  const p = m.relations.filter((x) => x.type === 'patches').flatMap(targets)
  return p.length ? p : m.relations.filter((x) => x.type === 'requires').flatMap(targets)
}
/** The conditions of a patch or translation: each "patches" relation (several targets: one of them); without any, each "requires". */
const conditions = (m: Mod) => { const p = m.relations.filter((x) => x.type === 'patches'); return p.length ? p : m.relations.filter((x) => x.type === 'requires') }

/**
 * From the player's picks to a playset: requirements added (recursively; "one of" requirements take one already in,
 * else the first usable one; an outdated requirement counts as its successor), patches accepted by the player added
 * while what they are for is in, conflicts and alternatives reported, load order computed.
 * `prefer`: the playset the player started from (catalog id → position) – kept where no rule says otherwise.
 */
export function resolvePlayset(catalog: Catalog, picked: string[], acceptedPatches: string[] = [], prefer?: Map<string, number>, installedGame?: string): ResolvedPlayset {
  const byId = new Map(catalog.mods.map((m) => [m.id, m]))
  // a mod made for a newer game (Mod.forGame) only when the installed game is that new; without a scan, the catalog's version counts
  const game = installedGame || catalog.game.version
  const tooNew = (m: Mod) => !fitsGame(m, game)
  const leftOut = new Set<string>()
  const tooNewIssue = (m: Mod) => {
    if (leftOut.has(m.id)) return
    leftOut.add(m.id)
    issues.push({ tone: 'warn', text: `${m.name} is made for Stellaris ${m.forGame} – your game is ${game}, so it was left out of your playset.`, mods: [m.id], actions: rm(m.id) })
  }
  const name = (id: string) => byId.get(id)?.name ?? id
  const reason = new Map<string, PlaysetEntry['reason']>()
  const issues: PlaysetIssue[] = []
  // an outdated entry counts as its successor (a pick kept from an older catalog, a requirement on a replaced mod,
  // a translation "for Extra Events 4.2" that fits Extra Events 4.5)
  const current = (t: string) => currentId(byId, t)
  // Lustful Void is the base of every playset
  if (byId.has(CENTER)) reason.set(CENTER, { kind: 'base' })
  for (const raw of picked) {
    const id = current(raw)
    const m = byId.get(id)
    if (!m || reason.has(id)) continue
    if (tooNew(m)) { tooNewIssue(m); continue }
    // a pick the catalog no longer offers (hidden, discontinued, removed, out of scope – after a catalog update): left out, and said
    if (!selectable(m) && !isOwn(m)) { issues.push({ tone: 'warn', text: `${m.name} is no longer offered${m.verdict?.note ? ` (${m.verdict.note})` : ''} – it was left out of your playset.`, mods: [id], actions: [...(m.verdict?.use && byId.has(m.verdict.use) ? add(m.verdict.use) : []), ...rm(id)] }); continue }
    reason.set(id, { kind: 'picked' })
  }

  // requirements, recursively
  const require = (queue: string[]) => {
    while (queue.length) {
      const id = queue.shift()!
      const m = byId.get(id)!
      for (const r of m.relations.filter((x) => x.type === 'requires')) {
        const options = [...new Set(targets(r).map(current))].filter((t) => byId.has(t)).map((t) => byId.get(t)!)
        if (!options.length) continue
        const chosen = options.find((t) => reason.has(t.id)) ?? options.find((t) => selectable(t) && !blocked(t)) ?? options.find(selectable)
        // nothing usable to add: said, never added (an outdated copy without a successor, a discontinued or hidden mod)
        if (!chosen || (blocked(chosen) && !reason.has(chosen.id))) {
          const t = chosen ?? options[0]
          issues.push({ tone: 'bad', text: `${m.name} requires ${t.name}, which cannot be used${t.unmet ? `: ${t.unmet}` : t.verdict?.note ? ` (${t.verdict.note})` : ''}.`, mods: [id, t.id], actions: rm(id) })
          continue
        }
        const cur = reason.get(chosen.id)
        if (!cur) { reason.set(chosen.id, { kind: 'required', by: [id] }); queue.push(chosen.id) }
        else if (cur.kind === 'required' && !cur.by.includes(id)) cur.by.push(id)
      }
    }
  }
  require([...reason.keys()])
  // additions the player accepted from the suggestions. A mod another mod recommends stays as long as it is accepted;
  // a patch or translation only while what it is for is in (it must not pull an unticked mod back in as a requirement)
  const isAddOn = (m: Mod) => has(m, 'patch', 'translation')
  // a fix for the installed game (Mod.forGame, e.g. Lustful Void - 4.6 Fix): taken in by itself whenever what it is for is
  // in – without it that mod does not work on this game (the maintainer, 2026-12-05: automatic, not a suggestion)
  const gameFixes = catalog.mods.filter((m) => m.forGame && isAddOn(m) && selectable(m) && !blocked(m) && !tooNew(m)).map((m) => m.id)
  const accepted = [...new Set([...acceptedPatches.map(current), ...gameFixes])].map((id) => byId.get(id)).filter((m): m is Mod => !!m && (selectable(m) || isOwn(m)) && !blocked(m) && (!tooNew(m) || (tooNewIssue(m), false)))
  // a merger (shader merge, perk merger, …) is for several of the mods it lists at once: with only one of them in there is
  // nothing to merge (2026-11-18), so a list of three or more needs two of them
  const merges = (m: Mod) => !!m.merger || /\bmerge[rd]?\b/i.test(m.name)
  const met = (m: Mod) => {
    const c = conditions(m)
    return c.length > 0 && c.every((r) => targets(r).filter((x) => reason.has(x) || reason.has(current(x))).length >= (merges(m) && targets(r).length >= 3 ? 2 : 1))
  }
  for (const m of accepted) if (!isAddOn(m) && !reason.has(m.id)) { reason.set(m.id, { kind: 'recommended', by: [] }); require([m.id]) }
  for (let changed = true; changed; ) {
    changed = false
    for (const m of accepted) if (isAddOn(m) && !reason.has(m.id) && (met(m) || !conditions(m).length)) { reason.set(m.id, { kind: 'patch', for: [] }); require([m.id]); changed = true }
  }
  const ids = [...reason.keys()]
  const inSet = new Set(ids)
  const isIn = (x: string) => inSet.has(x) || inSet.has(current(x))

  // patch reasons, suggestions, conflicts, alternatives, contents of packs
  for (const id of ids) {
    const r = reason.get(id)!
    if (r.kind === 'patch') r.for = forWhat(byId.get(id)!).filter(isIn).map(current)
    if (r.kind === 'recommended') r.by = ids.filter((x) => byId.get(x)!.relations.some((y) => y.type === 'recommends' && targets(y).includes(id)))
  }
  // what the playset's mods recommend; an accepted one stays listed (so it can be unticked again)
  const recommendedBy = new Map<string, string[]>()
  // a mod that does the same job as one the player has (another variant or version of it, one it conflicts with, one
  // a playset mod already contains) is no addition – ASB recommends both More Particles and its Light version
  const chosen = ids.filter((x) => reason.get(x)!.kind !== 'recommended')
  const SAME_JOB = ['alternative', 'conflicts', 'continues']
  const sameJob = (t: string) => chosen.some((x) => x !== t && (
    byId.get(x)!.relations.some((r) => (SAME_JOB.includes(r.type) || r.type === 'includes') && targets(r).includes(t)) ||
    byId.get(t)!.relations.some((r) => SAME_JOB.includes(r.type) && targets(r).includes(x))))
  for (const id of ids) for (const r of byId.get(id)!.relations.filter((x) => x.type === 'recommends')) for (const t of targets(r)) {
    const m = byId.get(t)
    // a recommended patch only when what it is for is in (one without conditions: always)
    // patches and translations are listed with the suggested patches (once), not here
    // never a mod that does not work (broken, needs one that cannot be used) or is made for an older version of what it
    // builds on – a recommendation is read as "you should have this"
    if (!m || !selectable(m) || isAddOn(m) || (inSet.has(t) && reason.get(t)!.kind !== 'recommended') || (!inSet.has(t) && (sameJob(t) || blocked(m) || !!m.olderThan))) continue
    recommendedBy.set(t, [...(recommendedBy.get(t) ?? []), id])
  }
  for (const id of ids) if (reason.get(id)!.kind === 'recommended' && !recommendedBy.has(id)) recommendedBy.set(id, [])
  const recommended = [...recommendedBy].map(([t, by]) => ({ mod: byId.get(t)!, by })).sort((a, b) => b.by.length - a.by.length || a.mod.name.localeCompare(b.mod.name))
  // a conflict is solved when a mod in the playset is a patch for (or builds on) both sides
  const solvedBy = (a: string, b: string) => ids.find((p) => p !== a && p !== b && [a, b].every((x) => byId.get(p)!.relations.some((r) => ['patches', 'requires'].includes(r.type) && targets(r).includes(x))))
  // suggested: patches and translations whose conditions are all met (see `conditions`); accepted ones stay listed.
  // Not suggested: what cannot be used, and fixes older than the mod they are for (it has moved on)
  // (own patches – the player's, hidden from others – too: the review shows them only when they are installed)
  const suggestedPatches = catalog.mods.filter((m) => (selectable(m) || isOwn(m)) && !blocked(m) && !tooNew(m) && isAddOn(m) && (inSet.has(m.id) ? reason.get(m.id)!.kind === 'patch' : m.olderThan?.kind !== 'fix' && met(m)))
  // a fix for the installed game (Mod.forGame) the playset lacks: without it the mod it is for is broken on this game – a note
  for (const m of suggestedPatches) if (m.forGame && !inSet.has(m.id)) {
    const what = forWhat(m).filter(isIn).map(current)
    issues.push({ tone: 'warn', text: `Your game is Stellaris ${game}: ${what.map(name).join(' and ')} need${what.length > 1 ? '' : 's'} ${m.name} to work on it (until ${what.length > 1 ? 'they are' : 'it is'} updated).`, mods: [...what, m.id], actions: add(m.id) })
  }
  const seenPair = new Set<string>()
  for (const id of ids) {
    const m = byId.get(id)!
    for (const r of m.relations) for (const t of targets(r)) {
      if (!inSet.has(t) || t === id) continue
      const pair = [id, t].sort().join('|') + r.type
      if (seenPair.has(pair)) continue
      seenPair.add(pair)
      if (r.type === 'conflicts') {
        const fix = solvedBy(id, t)
        const why = r.evidence?.text ? ` (${r.evidence.text.replace(/^.*? – /, '').slice(0, 140)})` : ''
        // a patch for both that is not in yet: named, so the player can tick it below
        const offer = catalog.mods.find((p) => selectable(p) && !blocked(p) && !inSet.has(p.id) && [id, t].every((x) => p.relations.some((y) => ['patches', 'requires'].includes(y.type) && targets(y).includes(x))))
        if (fix) issues.push({ tone: 'info', text: `${m.name} and ${name(t)} conflict, but ${name(fix)} in your playset patches both.`, mods: [id, t, fix] })
        else if (offer) issues.push({ tone: 'warn', text: `${m.name} and ${name(t)} need a patch to work together${why}: add ${offer.name} (suggested below).`, mods: [id, t, offer.id], actions: [...add(offer.id), ...rm(id, t)] })
        else issues.push({ tone: 'bad', text: `${m.name} and ${name(t)} do not work together${why} – keep only one, or add a patch for both.`, mods: [id, t], actions: rm(id, t) })
      }
      if (r.type === 'alternative') issues.push({ tone: 'warn', text: `${m.name} and ${name(t)} do the same job – usually you want only one.`, mods: [id, t], actions: rm(id, t) })
      if (r.type === 'includes') issues.push({ tone: 'warn', text: `${m.name} already contains ${name(t)} – you do not need both.`, mods: [id, t], actions: rm(t) })
      // a mod and the one it continues (an own update next to its original): two versions of the same thing
      if (r.type === 'continues') issues.push({ tone: 'warn', text: `${m.name} is a version of ${name(t)} – usually you want only one of them.`, mods: [id, t], actions: rm(id, t) })
    }
    // a patch (picked directly, or taken over from an old playset) without what it patches does nothing, or breaks things
    if (has(m, 'patch')) {
      const lacking = m.relations.filter((x) => x.type === 'patches').filter((r) => !targets(r).some(isIn))
      if (lacking.length) issues.push({ tone: 'warn', text: `${m.name} is a patch for ${lacking.map((r) => targets(r).map(name).join(' or ')).join(' and ')}, which ${lacking.length > 1 ? 'are' : 'is'} not in your playset – add ${lacking.length > 1 ? 'them' : 'it'}, or leave the patch out.`, mods: [id, ...lacking.flatMap(targets)], actions: [...add(...lacking.map((r) => targets(r)[0])), ...rm(id)] })
    }
    if (m.unmet) issues.push({ tone: 'bad', text: `${m.name} cannot be used: ${m.unmet}`, mods: [id], actions: rm(id) })
    else if (blocked(m)) issues.push({ tone: 'bad', text: `${m.name} is broken on Stellaris ${catalog.game.version}${m.verdict?.note ? `: ${m.verdict.note}` : ''}`, mods: [id], actions: rm(id) })
    else if (m.olderThan) issues.push({ tone: 'warn', text: `${m.name}: ${m.olderThan.note}`, mods: [id], actions: rm(id) })
    else if (m.verdict?.kind === 'check') issues.push({ tone: 'info', text: `${m.name} is not confirmed for ${catalog.game.version} yet.`, mods: [id] })
    // a shipset and the ship classes a framework in the playset adds (NSC3): its own models, a patch, or ships of another look
    for (const sc of m.shipClasses ?? []) {
      if (!isIn(sc.framework) || !sc.missing.length || sc.patches.some(isIn)) continue
      const offer = sc.patches.map((p) => byId.get(p)).find((p): p is Mod => !!p && selectable(p) && !blocked(p))
      const what = `${m.name} has no models for ${sc.frameworkName}'s ${shipClassList(sc.missing, sc.classes)}`
      issues.push(offer
        ? { tone: 'warn', text: `${what}: add ${offer.name} (suggested below), or they will look like ${fallbackLook(sc.fallback)}.`, mods: [id, sc.framework, offer.id], actions: [...add(offer.id), ...rm(id)] }
        : { tone: 'warn', text: `${what} and no patch is known – they will look like ${fallbackLook(sc.fallback)}.`, mods: [id, sc.framework], actions: rm(id) })
    }
  }

  const order = loadOrder(ids.map((id) => byId.get(id)!), issues, prefer)
  const overlaps = (catalog.overlaps ?? []).filter((o) => !o.related && inSet.has(o.a) && inSet.has(o.b)).length
  return { entries: order.map((m) => ({ mod: m, reason: reason.get(m.id)! })), issues, suggestedPatches, recommended, overlaps }
}

/** Rough position of a kind of mod when nothing else decides: frameworks first, patches last. */
function rank(m: Mod): number {
  // its page asks for the bottom of the load order (a universal patch): with the patches, whatever its step is
  if (m.loadLast) return 5
  if (has(m, 'framework')) return 0
  if (has(m, 'gameplay', 'ui', 'qol', 'ships')) return 1
  if (has(m, 'species', 'feature', 'diplomacy', 'events', 'text')) return 2
  if (has(m, 'portraits', 'audio')) return 3
  if (has(m, 'translation')) return 4
  if (has(m, 'patch')) return 5
  return 2
}

/**
 * Load order: what a mod requires, patches or loads after comes before it (an explicit loadBefore / loadAfter between
 * two mods beats the implied "a patch after its target" for that pair); otherwise by kind (frameworks → general →
 * content → portraits / audio → translations → patches) and, within a kind, in the order of the playset the player
 * started from (`prefer`, catalog id → position: their choices are kept where no rule says otherwise; a mod that is
 * new takes the place just before the first old mod that needs it), then by name. Rules that contradict each other
 * are reported and the circle is opened at one mod – the other rules stay.
 */
/**
 * The rules of the load order between the given mods: id → the ids that must come before it, each with why (an explicit
 * loadBefore / loadAfter beats the implied "a patch / a mod after what it requires" for that pair).
 */
export function orderConstraints(mods: Mod[]): Map<string, Map<string, 'requires' | 'patches' | 'order'>> {
  const byId = new Map(mods.map((m) => [m.id, m]))
  const before = new Map(mods.map((m) => [m.id, new Map<string, 'requires' | 'patches' | 'order'>()]))
  const explicit = new Set<string>() // "a|b": a must come before b, said in so many words
  for (const m of mods) for (const r of m.relations) for (const t of targets(r)) {
    if (!byId.has(t) || t === m.id) continue
    if (r.type === 'loadAfter') explicit.add(`${t}|${m.id}`)
    if (r.type === 'loadBefore') explicit.add(`${m.id}|${t}`)
  }
  for (const pair of explicit) { const [a, b] = pair.split('|'); before.get(b)!.set(a, 'order') }
  for (const m of mods) for (const r of m.relations) for (const t of targets(r)) {
    if (!byId.has(t) || t === m.id) continue
    if ((r.type === 'requires' || r.type === 'patches') && !explicit.has(`${m.id}|${t}`) && !before.get(m.id)!.has(t)) before.get(m.id)!.set(t, r.type)
  }
  return before
}

/**
 * A load order the player changed by hand, against the rules (2026-12-11, as in the WH3 app): per broken rule a warning
 * that names both mods and why, with "put it back" for the mod the player moved. Only pairs with a moved mod are
 * reported – a rule the app itself could not keep (a circle) is reported by loadOrder already.
 */
export function orderWarnings(ordered: Mod[], moved: string[]): PlaysetIssue[] {
  const pos = new Map(ordered.map((m, i) => [m.id, i]))
  const byId = new Map(ordered.map((m) => [m.id, m]))
  const out: PlaysetIssue[] = []
  for (const [id, set] of orderConstraints(ordered)) for (const [b, why] of set) {
    if (pos.get(b)! < pos.get(id)! || !(moved.includes(id) || moved.includes(b))) continue
    const m = byId.get(id)!, t = byId.get(b)!
    const text = why === 'requires' ? `${m.name} now loads before ${t.name}, which it needs – it should load after it.`
      : why === 'patches' ? `${m.name} now loads before ${t.name}, which it patches – the patch should load after it, or its changes are overwritten.`
      : `${m.name} now loads before ${t.name}, but should load after it (a load-order note on their pages).`
    out.push({ tone: 'warn', text, mods: [id, b], actions: [...new Set([id, b].filter((x) => moved.includes(x)))].map((x) => ({ do: 'unmove' as const, id: x })) })
  }
  return out
}

export function loadOrder(mods: Mod[], issues: PlaysetIssue[] = [], prefer?: Map<string, number>): Mod[] {
  const byId = new Map(mods.map((m) => [m.id, m]))
  const before = new Map([...orderConstraints(mods)].map(([id, set]) => [id, new Set(set.keys())])) // id → ids that must come before it
  // a mod without a place in the old playset (a new requirement) goes just before the first old mod that needs it
  const place = new Map<string, number>()
  if (prefer) {
    const needs = new Map<string, string[]>() // id → the mods that must come after it
    for (const [id, set] of before) for (const b of set) needs.set(b, [...(needs.get(b) ?? []), id])
    const find = (id: string, seen: Set<string>): number => {
      if (prefer.has(id)) return prefer.get(id)!
      if (seen.has(id)) return Infinity
      seen.add(id)
      return Math.min(Infinity, ...(needs.get(id) ?? []).map((x) => find(x, seen))) - 0.001
    }
    for (const m of mods) place.set(m.id, find(m.id, new Set()))
  }
  const key = (m: Mod) => [rank(m), place.get(m.id) ?? Infinity, m.name.toLowerCase()] as const
  const cmp = (a: Mod, b: Mod) => { const x = key(a), y = key(b); return x[0] - y[0] || (x[1] === y[1] ? 0 : x[1] < y[1] ? -1 : 1) || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0) }
  const left = [...mods].sort(cmp)
  const out: Mod[] = []
  const placed = new Set<string>()
  while (left.length) {
    let i = left.findIndex((m) => [...before.get(m.id)!].every((b) => placed.has(b)))
    if (i < 0) {
      // every mod left waits for another one: follow the waiting until a mod comes up twice – that is a circle
      const path: string[] = []
      let at = left[0].id
      while (!path.includes(at)) { path.push(at); at = [...before.get(at)!].find((b) => !placed.has(b))! }
      const circle = path.slice(path.indexOf(at))
      // opened at the mod of the circle that would come first by kind and name: it no longer waits for the circle
      const first = left.find((m) => circle.includes(m.id))!
      for (const b of circle) before.get(first.id)!.delete(b)
      issues.push({ tone: 'warn', text: `The load-order rules of ${circle.map((id) => byId.get(id)!.name).join(', ')} contradict each other; ${first.name} was placed by kind and name.`, mods: circle })
      continue
    }
    const [m] = left.splice(i, 1)
    out.push(m)
    placed.add(m.id)
  }
  return out
}
