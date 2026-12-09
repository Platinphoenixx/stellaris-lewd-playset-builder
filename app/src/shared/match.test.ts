import { describe, expect, it } from 'vitest'
import type { Catalog, Mod } from '@catalog/schema'
import type { InstalledMod } from './api'
import { catalogIndex, loadSorted, ownCopies, versionless } from './match'

const mod = (id: string, match: Mod['match']): Mod => ({ id, name: id, lewd: true, categories: [], sources: [], match } as unknown as Mod)
const local = (folder: string, name: string): InstalledMod => ({ id: `local:${folder.toLowerCase()}`, name, source: 'local' } as unknown as InstalledMod)

describe('versionless', () => {
  it('drops versions in the forms mods use', () => {
    expect(versionless('Vanilla Framework 3.6.0')).toBe('vanilla framework')
    expect(versionless('Family Oriented (1.1)')).toBe('family oriented')
    expect(versionless('Lustful Void 0.8.0.2 (4.5+)')).toBe('lustful void')
    expect(versionless('Calcifires Trait Pack v4.4')).toBe('calcifires trait pack')
    expect(versionless('deluxe_species_reforged_V2.5')).toBe('deluxe species reforged')
    expect(versionless('VF Standard 3.6.0')).toBe('vf standard')
  })
  it('keeps numbers that are part of the name', () => {
    expect(versionless('City 24 Slot')).toBe('city 24 slot')
    expect(versionless('BP Name Lists 4.5')).toBe('bp name lists')
  })
})

describe('catalogIndex', () => {
  const catalog = { mods: [
    mod('ll:31244', { folders: ['vanilla framework', 'vf portraits'], names: ['vanilla framework 3.6.0', 'vf portraits'] }),
    mod('ll:1', { names: ['robophilia 1.0'] }),
    mod('ll:2', { names: ['robophilia 2.0'] }),
  ] } as unknown as Catalog
  const find = catalogIndex(catalog)
  it('matches a hand-installed copy by its folder', () => {
    expect(find(local('Vanilla Framework', 'Vanilla Framework 3.6.0'))?.id).toBe('ll:31244')
  })
  it('matches a newer version by its name without the version', () => {
    expect(find(local('VF 3.7', 'Vanilla Framework 3.7.0'))?.id).toBe('ll:31244')
  })
  it('does not guess when the name without version belongs to two entries', () => {
    expect(find(local('robophilia 3', 'Robophilia 3.0'))).toBeUndefined()
  })
})

describe('ownCopies', () => {
  const vf = mod('ll:31244', { parts: ['vanilla framework', 'vf portraits'] })
  const copy = (folder: string, version?: string) => ({ ...local(folder, folder), version } as InstalledMod)
  it('takes one copy per part of a mod made of several', () => {
    const own = [copy('VF Portraits'), copy('Vanilla Framework'), copy('Vanilla Framework (3.5.0)')]
    expect(ownCopies(vf, own, new Map()).map((m) => m.id)).toEqual(['local:vanilla framework', 'local:vf portraits'])
  })
  it('prefers the start playset\'s copy of a part', () => {
    const own = [copy('Vanilla Framework'), copy('Vanilla Framework (3.5.0)'), copy('VF Portraits')]
    expect(ownCopies(vf, own, new Map([['local:vanilla framework (3.5.0)', 0]])).map((m) => m.id)).toEqual(['local:vanilla framework (3.5.0)', 'local:vf portraits'])
  })
  it('recognises the parts by folder', () => {
    const find = catalogIndex({ mods: [vf] } as unknown as Catalog)
    expect(find(local('VF Portraits', 'VF Portraits'))?.id).toBe('ll:31244')
  })
  it('keeps one copy for a mod of one folder', () => {
    const lv = { ...mod('ll:8719', { folders: ['lustful void'] }), latestVersion: '0.8.0.2' } as Mod
    const own = [copy('Lustful Void', '0.7.7'), copy('Lustful Void (0.8.0.2)', '0.8.0.2')]
    expect(ownCopies(lv, own, new Map()).map((m) => m.id)).toEqual(['local:lustful void (0.8.0.2)'])
    expect(ownCopies({ ...lv, latestVersion: undefined } as Mod, own, new Map([['local:lustful void', 3]])).map((m) => m.id)).toEqual(['local:lustful void'])
  })
})

describe('loadSorted (2026-12-09: "VF Portraits above Vanilla Framework")', () => {
  const vf = { id: 'll:31244', match: { parts: ['vanilla framework', 'vf portraits'], before: ['vf portraits'] } } as unknown as Mod
  const inst = (folder: string) => ({ id: `local:${folder}`, name: folder, source: 'local' }) as InstalledMod
  it('puts a hand-installed required part before the main mod', () => {
    expect(loadSorted(vf, [inst('vanilla framework'), inst('vf portraits')], () => undefined).map((m) => m.id)).toEqual(['local:vf portraits', 'local:vanilla framework'])
  })
  it('puts what the app installed as required before the main file, extras last', () => {
    const roles: Record<string, string> = { 'local:a': 'main', 'local:b': 'required', 'local:c': 'extra' }
    expect(loadSorted(undefined, [inst('c'), inst('a'), inst('b')], (m) => roles[m.id]).map((m) => m.id)).toEqual(['local:b', 'local:a', 'local:c'])
  })
  it('keeps the order of anything else', () => {
    expect(loadSorted(undefined, [inst('x'), inst('y')], () => undefined).map((m) => m.id)).toEqual(['local:x', 'local:y'])
  })
})
