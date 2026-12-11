import { describe, expect, it } from 'vitest'
import type { Catalog, Mod } from '@catalog/schema'
import { currentId, loadOrder, orderWarnings, resolvePlayset, stepOptions } from './wizard'
import { applyMoves, movedKeys } from './moves'

const mod = (id: string, extra: Partial<Mod> = {}): Mod => ({
  id, name: id.toUpperCase(), lewd: true, categories: ['feature'], creators: [], sources: [], relations: [],
  verdict: { kind: 'current', note: '', checked: '2026-11-17', evidence: [] }, ...extra
} as Mod)
const catalog = (mods: Mod[]): Catalog => ({ schemaVersion: 1, generatedAt: '', game: { version: '4.5.4', compat: '4.5' }, categories: [], mods, gameChanges: [], notes: [], overrideRules: { fileOrder: '', rules: [] } })

describe('resolvePlayset', () => {
  const lv = mod('lv', { categories: ['framework'] })
  const a = mod('a', { relations: [{ type: 'requires', target: 'lv' }] })
  const b = mod('b', { relations: [{ type: 'requires', target: 'a' }, { type: 'conflicts', target: 'c' }] })
  const c = mod('c')
  const p = mod('p', { categories: ['patch'], relations: [{ type: 'patches', target: 'a' }, { type: 'patches', target: 'c' }] })
  const cat = catalog([lv, a, b, c, p])
  it('adds requirements recursively and says why', () => {
    const r = resolvePlayset(cat, ['b'])
    expect(r.entries.map((e) => e.mod.id)).toEqual(['lv', 'a', 'b'])
    expect(r.entries[0].reason).toEqual({ kind: 'required', by: ['a'] })
  })
  it('reports conflicts and suggests patches whose targets are all in', () => {
    const r = resolvePlayset(cat, ['b', 'c'])
    expect(r.issues.some((i) => i.tone === 'bad' && i.mods.includes('c'))).toBe(true)
    expect(r.suggestedPatches.map((m) => m.id)).toEqual(['p'])
  })
  it('puts an accepted patch after its targets', () => {
    const r = resolvePlayset(cat, ['c', 'a'], ['p'])
    const order = r.entries.map((e) => e.mod.id)
    expect(order.indexOf('p')).toBeGreaterThan(order.indexOf('a'))
    expect(order.indexOf('p')).toBeGreaterThan(order.indexOf('c'))
  })
})

describe('relations from mod pages', () => {
  it('a conflict is solved by a patch in the playset that patches both sides', () => {
    const x = mod('x', { relations: [{ type: 'conflicts', target: 'y' }] }), y = mod('y')
    const p = mod('p', { categories: ['patch'], relations: [{ type: 'patches', target: 'x' }, { type: 'patches', target: 'y' }] })
    // without a patch in the catalog the two cannot be combined; with one, the player is pointed to it
    expect(resolvePlayset(catalog([x, y]), ['x', 'y']).issues.some((i) => i.tone === 'bad')).toBe(true)
    const without = resolvePlayset(catalog([x, y, p]), ['x', 'y'])
    expect(without.issues.find((i) => i.mods.includes('p'))?.text).toContain('add P')
    expect(without.suggestedPatches.map((m) => m.id)).toEqual(['p'])
    const withPatch = resolvePlayset(catalog([x, y, p]), ['x', 'y'], ['p'])
    expect(withPatch.issues.some((i) => i.tone === 'bad')).toBe(false)
  })
  it('lists what picked mods recommend and adds it when accepted', () => {
    const a = mod('a', { relations: [{ type: 'recommends', target: 'ui' }] }), ui = mod('ui', { lewd: false, categories: ['ui'] })
    const r = resolvePlayset(catalog([a, ui]), ['a'])
    expect(r.recommended.map((x) => [x.mod.id, x.by])).toEqual([['ui', ['a']]])
    const r2 = resolvePlayset(catalog([a, ui]), ['a'], ['ui'])
    expect(r2.entries.find((e) => e.mod.id === 'ui')!.reason).toEqual({ kind: 'recommended', by: ['a'] })
  })
})

describe('loadOrder', () => {
  it('follows loadBefore and breaks cycles', () => {
    const x = mod('x', { relations: [{ type: 'loadBefore', target: 'y' }] }), y = mod('y')
    expect(loadOrder([y, x]).map((m) => m.id)).toEqual(['x', 'y'])
    // a rule wins over the player's old order; without one, the old order decides within a kind, not the name
    expect(loadOrder([x, y], [], new Map([['y', 1], ['x', 2]])).map((m) => m.id)).toEqual(['x', 'y'])
    const a = mod('a'), b = mod('b')
    expect(loadOrder([a, b], [], new Map([['b', 1], ['a', 2]])).map((m) => m.id)).toEqual(['b', 'a'])
    const issues: any[] = []
    const u = mod('u', { relations: [{ type: 'loadAfter', target: 'v' }] }), v = mod('v', { relations: [{ type: 'loadAfter', target: 'u' }] })
    expect(loadOrder([u, v], issues)).toHaveLength(2)
    expect(issues).toHaveLength(1)
  })
})

describe('stepOptions', () => {
  it('offers each mod in one step and leaves out outdated copies', () => {
    const looks = mod('looks', { categories: ['portraits', 'species'] })
    const old = mod('old', { categories: ['portraits'], verdict: { kind: 'updated', use: 'looks', note: '', checked: '', evidence: [] } })
    const s = stepOptions(catalog([looks, old]))
    expect(s.get('species')!.map((m) => m.id)).toEqual(['looks'])
  })
  it('uses the main (first) category', () => {
    const mld = mod('mld', { categories: ['diplomacy', 'feature'] })
    const plain = mod('plain', { lewd: false, categories: ['events'] })
    const s = stepOptions(catalog([mld, plain]))
    expect(s.get('diplomacy')!.map((m) => m.id)).toEqual(['mld'])
    expect(s.get('gameplay')!.map((m) => m.id)).toEqual(['plain'])
  })
})

describe('Lustful Void is the base of every playset', () => {
  const lv = mod('ll:8719', { name: 'Lustful Void', categories: ['framework'], relations: [{ type: 'requires', target: 'ws:ui' }] })
  const ui = mod('ws:ui', { name: 'UI Overhaul Dynamic', lewd: false, categories: ['ui'] })
  const rooms = mod('ll:8719/LV Lewd Rooms', { name: 'LV Lewd Rooms', relations: [{ type: 'requires', target: 'll:8719' }] })
  const ext = mod('ll:1', { name: 'LV Extras', relations: [{ type: 'requires', target: 'll:8719' }] })
  const other = mod('ll:2', { name: 'Kinky Things', relations: [{ type: 'requires', target: 'll:8719' }] })
  const general = mod('ws:g', { name: 'General', lewd: false, categories: ['gameplay'] })
  const cat = catalog([lv, ui, rooms, ext, other, general])
  it('is always in, with what it needs, even when nothing is picked', () => {
    const r = resolvePlayset(cat, ['ws:g'])
    expect(r.entries.map((e) => e.mod.id).sort()).toEqual(['ll:8719', 'ws:g', 'ws:ui'])
    expect(r.entries.find((e) => e.mod.id === 'll:8719')!.reason.kind).toBe('base')
  })
  it('offers its add-ons in their own step and not itself', () => {
    const s = stepOptions(cat)
    expect(s.get('lv')!.map((m) => m.id).sort()).toEqual(['ll:1', 'll:8719/LV Lewd Rooms'])
    expect([...s.values()].flat().some((m) => m.id === 'll:8719')).toBe(false)
    expect(s.get('mechanics')!.map((m) => m.id)).toEqual(['ll:2'])
  })
})

describe('patch conditions', () => {
  const lv = mod('ll:8719', { categories: ['framework'] })
  const bpv = mod('ws:bpv', { lewd: false, categories: ['ui'] })
  const bpvr = mod('ws:bpvr', { lewd: false, categories: ['ui'] })
  const patch = mod('ll:p', { categories: ['patch'], relations: [{ type: 'patches', target: 'll:8719' }, { type: 'patches', target: ['ws:bpv', 'ws:bpvr'] }] })
  const cat = catalog([lv, bpv, bpvr, patch])
  it('suggests a patch for LV and one of BPV / BPVR only when one of them is in', () => {
    expect(resolvePlayset(cat, []).suggestedPatches.map((m) => m.id)).toEqual([])
    expect(resolvePlayset(cat, ['ws:bpvr']).suggestedPatches.map((m) => m.id)).toEqual(['ll:p'])
  })
})

describe('sanity check 2026-11-17', () => {
  const lv = mod('ll:8719', { categories: ['framework'] })
  const outdated = (id: string, use: string, extra: Partial<Mod> = {}) => mod(id, { verdict: { kind: 'replaced', use, note: 'continued', checked: '', evidence: [] }, ...extra })
  it('a requirement on an outdated mod takes its successor, never the old copy', () => {
    const old = outdated('old', 'new'), neu = mod('new'), tr = mod('tr', { categories: ['translation'], relations: [{ type: 'requires', target: 'old' }] })
    const cat = catalog([lv, old, neu, tr])
    // the translation of the old version is suggested for the successor, and ticking it does not pull the old copy in
    expect(resolvePlayset(cat, ['new']).suggestedPatches.map((m) => m.id)).toEqual(['tr'])
    expect(resolvePlayset(cat, ['new'], ['tr']).entries.map((e) => e.mod.id).sort()).toEqual(['ll:8719', 'new', 'tr'])
  })
  it('a saved pick the catalog no longer offers becomes its successor, or is left out and said', () => {
    const old = outdated('old', 'new'), neu = mod('new'), dead = mod('dead', { verdict: { kind: 'dead', note: 'discontinued', checked: '', evidence: [] } })
    const r = resolvePlayset(catalog([lv, old, neu, dead]), ['old', 'dead'])
    expect(r.entries.map((e) => e.mod.id).sort()).toEqual(['ll:8719', 'new'])
    expect(r.issues.some((i) => i.mods.includes('dead') && /left out/.test(i.text))).toBe(true)
  })
  it('a requirement that cannot be used is not added', () => {
    const broken = mod('broken', { verdict: { kind: 'broken', note: 'crashes', checked: '', evidence: [] } })
    const needs = mod('needs', { relations: [{ type: 'requires', target: 'broken' }] })
    const r = resolvePlayset(catalog([lv, broken, needs]), ['needs'])
    expect(r.entries.some((e) => e.mod.id === 'broken')).toBe(false)
    expect(r.issues.some((i) => i.tone === 'bad' && i.mods.includes('broken'))).toBe(true)
  })
  it('an accepted patch stays listed, and goes when what it is for is unticked – without pulling it back in', () => {
    const base = mod('base'), tr = mod('tr', { categories: ['translation'], relations: [{ type: 'requires', target: 'base' }] })
    const cat = catalog([lv, base, tr])
    const on = resolvePlayset(cat, ['base'], ['tr'])
    expect(on.entries.some((e) => e.mod.id === 'tr')).toBe(true)
    expect(on.suggestedPatches.map((m) => m.id)).toEqual(['tr'])
    expect(resolvePlayset(cat, [], ['tr']).entries.map((e) => e.mod.id)).toEqual(['ll:8719'])
  })
  it('an accepted recommendation stays listed so it can be unticked', () => {
    const a = mod('a', { relations: [{ type: 'recommends', target: 'b' }] }), b = mod('b')
    expect(resolvePlayset(catalog([lv, a, b]), ['a'], ['b']).recommended.map((x) => x.mod.id)).toEqual(['b'])
  })
  it('warns about a patch whose target is not in the playset', () => {
    const p = mod('p', { categories: ['patch'], relations: [{ type: 'patches', target: 'x' }] }), x = mod('x')
    expect(resolvePlayset(catalog([lv, p, x]), ['p']).issues.some((i) => i.tone === 'warn' && /is a patch for X/.test(i.text))).toBe(true)
    expect(resolvePlayset(catalog([lv, p, x]), ['p', 'x']).issues.some((i) => /is a patch for/.test(i.text))).toBe(false)
  })
  it('an explicit loadBefore beats "a patch after its target"; a circle is opened without dropping other rules', () => {
    const t = mod('t'), p = mod('p', { categories: ['patch'], relations: [{ type: 'patches', target: 't' }, { type: 'loadBefore', target: 't' }] })
    const issues: any[] = []
    expect(loadOrder([t, p], issues).map((m) => m.id)).toEqual(['p', 't'])
    expect(issues).toHaveLength(0)
    // u and v contradict each other; w must still come after z
    const u = mod('u', { relations: [{ type: 'loadAfter', target: 'v' }] }), v = mod('v', { relations: [{ type: 'loadAfter', target: 'u' }] })
    const z = mod('z'), w = mod('a-w', { relations: [{ type: 'loadAfter', target: 'z' }] })
    const order = loadOrder([u, v, w, z], issues).map((m) => m.id)
    expect(issues).toHaveLength(1)
    expect(issues[0].mods.sort()).toEqual(['u', 'v'])
    expect(order.indexOf('a-w')).toBeGreaterThan(order.indexOf('z'))
  })
  it('a new requirement takes the place before the old mod that needs it, and universal patches go last', () => {
    const a = mod('a'), b = mod('b', { relations: [{ type: 'requires', target: 'n' }] }), c = mod('c'), n = mod('n')
    expect(loadOrder([a, b, c, n], [], new Map([['b', 1], ['a', 2], ['c', 3]])).map((m) => m.id)).toEqual(['n', 'b', 'a', 'c'])
    const uni = mod('uni', { categories: ['framework'], loadLast: true })
    expect(loadOrder([uni, a]).map((m) => m.id)).toEqual(['a', 'uni'])
  })
})

describe('own mods (2026-11-18)', () => {
  const lv = mod('ll:8719', { categories: ['framework'] })
  const orig = mod('ll:5', { categories: ['portraits'] })
  const own = mod('local:mine', { categories: ['portraits'], hidden: true, relations: [{ type: 'continues', target: 'll:5' }] })
  it('a pick of an own mod stays in the playset (it is not offered in the steps)', () => {
    const r = resolvePlayset(catalog([lv, orig, own]), ['local:mine'])
    expect(r.entries.map((e) => e.mod.id).sort()).toEqual(['ll:8719', 'local:mine'])
    expect(stepOptions(catalog([lv, orig, own])).get('species')?.some((m) => m.id === 'local:mine')).toBeFalsy()
  })
  it('warns when an own version and its original are both in', () => {
    const r = resolvePlayset(catalog([lv, orig, own]), ['local:mine', 'll:5'])
    expect(r.issues.some((i) => i.tone === 'warn' && i.mods.includes('local:mine') && i.mods.includes('ll:5'))).toBe(true)
  })
})

describe('the Species step is about looks (2026-11-18)', () => {
  it('a species mod with only traits goes to Gameplay (or Lewd mechanics when lewd); portrait packs stay', () => {
    const traits = mod('td', { lewd: false, categories: ['species'], provides: { traits: ['t1', 't2'] } })
    const lewdTraits = mod('lt', { categories: ['species'], provides: { civics: ['c1'] } })
    const looksPack = mod('pp', { categories: ['portraits', 'species'], provides: { portraits: 120 } })
    const unread = mod('ur', { categories: ['species'] })
    const s = stepOptions(catalog([traits, lewdTraits, looksPack, unread]))
    expect(s.get('species')!.map((m) => m.id).sort()).toEqual(['pp', 'ur'])
    expect(s.get('gameplay')!.map((m) => m.id)).toEqual(['td'])
    expect(s.get('mechanics')!.map((m) => m.id)).toEqual(['lt'])
  })
})

describe('shipsets and NSC3 (2026-11-18)', () => {
  const nsc = mod('nsc', { categories: ['ships'] })
  const classes = ['StrikeCruiser', 'Battlecruiser', 'Carrier', 'Dreadnought', 'Flagship']
  const sc = (missing: string[], patches: string[] = []) => [{ framework: 'nsc', frameworkName: 'NSC3', classes, missing, fallback: ['mammalian_01'], patches, shipsets: 1 }]
  const full = mod('full', { categories: ['ships'], shipClasses: sc([]) })
  const lacking = mod('lacking', { categories: ['ships'], shipClasses: sc(classes, ['patch']) })
  const alone = mod('alone', { categories: ['ships'], shipClasses: sc(['Carrier']) })
  const patch = mod('patch', { categories: ['ships', 'patch'], relations: [{ type: 'patches', target: 'nsc' }, { type: 'patches', target: 'lacking' }] })
  const cat = catalog([nsc, full, lacking, alone, patch])
  const warn = (picked: string[], accepted: string[] = []) => resolvePlayset(cat, picked, accepted).issues.filter((i) => i.tone === 'warn').map((i) => i.text)
  it('says nothing without NSC3 or with own models', () => {
    expect(warn(['lacking', 'full', 'alone'])).toEqual([])
    expect(warn(['nsc', 'full'])).toEqual([])
  })
  it('names the patch for a shipset without the models, and the look when there is none', () => {
    const w = warn(['nsc', 'lacking', 'alone'])
    expect(w.find((t) => t.startsWith('LACKING'))).toMatch(/5 warship classes \(Strike Cruiser, .*\): add PATCH .*mammalian ships/)
    expect(w.find((t) => t.startsWith('ALONE'))).toMatch(/NSC3's Carrier and no patch is known – they will look like mammalian ships/)
    expect(resolvePlayset(cat, ['nsc', 'lacking']).suggestedPatches.map((m) => m.id)).toContain('patch')
  })
  it('is quiet once the patch is in', () => {
    expect(warn(['nsc', 'lacking'], ['patch'])).toEqual([])
  })
})

describe('what can be done about a note (2026-11-18)', () => {
  it('offers the patch and the removal for a shipset without NSC3 models, the target and the removal for a patch without it', () => {
    const classes = ['Carrier']
    const nsc = mod('nsc', { categories: ['ships'] })
    const ship = mod('ship', { categories: ['ships'], shipClasses: [{ framework: 'nsc', frameworkName: 'NSC3', classes, missing: classes, fallback: ['mammalian_01'], patches: [], shipsets: 1 }] })
    const target = mod('target', { categories: ['gameplay'] })
    const p = mod('p', { categories: ['patch'], relations: [{ type: 'patches', target: 'target' }] })
    const issues = resolvePlayset(catalog([nsc, ship, target, p]), ['nsc', 'ship', 'p']).issues
    expect(issues.find((i) => i.text.startsWith('SHIP'))?.actions).toEqual([{ do: 'remove', id: 'ship' }])
    expect(issues.find((i) => i.text.startsWith('P is a patch'))?.actions).toEqual([{ do: 'add', id: 'target' }, { do: 'remove', id: 'p' }])
  })
})

describe('recommendations that do the same job (2026-11-18)', () => {
  it('does not recommend the light variant of a mod the player has', () => {
    const asb = mod('asb', { categories: ['gameplay'], relations: [{ type: 'recommends', target: 'full' }, { type: 'recommends', target: 'light' }] })
    const full = mod('full', { categories: ['gameplay'], relations: [{ type: 'requires', target: 'asb' }, { type: 'alternative', target: 'light' }] })
    const light = mod('light', { categories: ['gameplay'], relations: [{ type: 'requires', target: 'asb' }] })
    const cat = catalog([asb, full, light])
    expect(resolvePlayset(cat, ['asb', 'full']).recommended.map((r) => r.mod.id)).toEqual([])
    expect(resolvePlayset(cat, ['asb']).recommended.map((r) => r.mod.id).sort()).toEqual(['full', 'light'])
  })
})

describe('mods made for a newer game (Mod.forGame, 2026-11-25)', () => {
  // Lustful Void - 4.6 Fix renames a zone key 4.5 does not know: on 4.5 it would take the city zone's buildings away
  const a = mod('a')
  const fix = mod('fix', { categories: ['patch'], forGame: '4.6', relations: [{ type: 'patches', target: 'a' }, { type: 'requires', target: 'a' }] })
  const cat = catalog([a, fix])
  it('is taken in by itself only when the installed game is that new (2026-12-05), loaded after what it fixes', () => {
    expect(resolvePlayset(cat, ['a'], [], undefined, '4.5.4').entries.map((e) => e.mod.id)).toEqual(['a'])
    expect(resolvePlayset(cat, ['a']).entries.map((e) => e.mod.id)).toEqual(['a'])
    for (const g of ['4.6.0', '4.7.1']) {
      const r = resolvePlayset(cat, ['a'], [], undefined, g)
      expect(r.entries.map((e) => [e.mod.id, e.reason.kind])).toEqual([['a', 'picked'], ['fix', 'patch']])
      expect(r.issues).toEqual([])
    }
    // not without what it is for
    expect(resolvePlayset(catalog([mod('b'), a, fix]), ['b'], [], undefined, '4.6.0').entries.map((e) => e.mod.id)).toEqual(['b'])
    expect(resolvePlayset(cat, ['a'], [], undefined, '4.5.4').issues).toEqual([])
  })
  it('an accepted or picked one is left out on an older game, and said', () => {
    for (const r of [resolvePlayset(cat, ['a'], ['fix'], undefined, '4.5.4'), resolvePlayset(cat, ['a', 'fix'], [], undefined, '4.5.4')]) {
      expect(r.entries.map((e) => e.mod.id)).toEqual(['a'])
      expect(r.issues.filter((i) => i.mods.includes('fix')).map((i) => i.text)).toEqual(['FIX is made for Stellaris 4.6 – your game is 4.5.4, so it was left out of your playset.'])
    }
    expect(resolvePlayset(cat, ['a'], ['fix'], undefined, '4.6.0').entries.map((e) => e.mod.id)).toEqual(['a', 'fix'])
  })
})

describe('currentId (review 2026-12-09: an accepted suggestion saved under a replaced id)', () => {
  it('follows replaced entries to the one offered today, else keeps the id', () => {
    const old = mod('old', { verdict: { kind: 'replaced', use: 'mid', note: '', checked: '', evidence: [] } })
    const mid = mod('mid', { verdict: { kind: 'updated', use: 'new', note: '', checked: '', evidence: [] } })
    const now = mod('new')
    const byId = new Map([old, mid, now].map((m) => [m.id, m]))
    expect(currentId(byId, 'old')).toBe('new')
    expect(currentId(byId, 'new')).toBe('new')
    expect(currentId(byId, 'unknown')).toBe('unknown')
  })
})

describe('a load order changed by hand (2026-12-11)', () => {
  const base = mod('base', { categories: ['framework'] })
  const content = mod('content', { relations: [{ type: 'requires', target: 'base' }] })
  const patch = mod('patch', { categories: ['patch'], relations: [{ type: 'patches', target: 'content' }] })
  const other = mod('other')
  const recommended = loadOrder([base, content, patch, other])
  const entries = recommended.map((m) => ({ key: m.id, mod: m }))

  it('the recommended order breaks no rule', () => {
    expect(orderWarnings(recommended, recommended.map((m) => m.id))).toEqual([])
  })
  it('warns about a patch moved above what it patches, with "put it back" for the moved mod', () => {
    const moves = { patch: 'content' }
    const ordered = applyMoves(entries, moves).map((e) => e.mod)
    expect(ordered.map((m) => m.id).indexOf('patch')).toBeLessThan(ordered.map((m) => m.id).indexOf('content'))
    const moved = movedKeys(ordered.map((m) => m.id), recommended.map((m) => m.id), moves)
    const w = orderWarnings(ordered, moved)
    expect(w).toHaveLength(1)
    expect(w[0].text).toMatch(/patches/)
    expect(w[0].actions).toEqual([{ do: 'unmove', id: 'patch' }])
  })
  it('warns when a requirement is moved below the mod that needs it', () => {
    const moves = { base: null }
    const ordered = applyMoves(entries, moves).map((e) => e.mod)
    const w = orderWarnings(ordered, movedKeys(ordered.map((m) => m.id), recommended.map((m) => m.id), moves))
    expect(w.map((x) => x.text).join(' ')).toMatch(/content now loads before base, which it needs/i)
  })
  it('a move that breaks no rule gives no warning', () => {
    const moves = { other: 'base' }
    const ordered = applyMoves(entries, moves).map((e) => e.mod)
    expect(orderWarnings(ordered, ['other'])).toEqual([])
  })
})
