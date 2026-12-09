import { describe, expect, it } from 'vitest'
import { isNewerVersion, usableCatalog } from './appversion'

describe('isNewerVersion', () => {
  it('compares releases and pre-releases', () => {
    expect(isNewerVersion('0.3.0', '0.2.1')).toBe(true)
    expect(isNewerVersion('v0.3.0', '0.3.0')).toBe(false)
    expect(isNewerVersion('0.3.0', '0.3.0-alpha.1')).toBe(true)
    expect(isNewerVersion('0.3.0-alpha.1', '0.3.0')).toBe(false)
    expect(isNewerVersion('0.3.0-alpha.2', '0.3.0-alpha.1')).toBe(true)
    expect(isNewerVersion('0.3.0-alpha.10', '0.3.0-alpha.9')).toBe(true)
    expect(isNewerVersion('0.3.0-beta.1', '0.3.0-alpha.5')).toBe(true)
    expect(isNewerVersion('0.3.1-alpha.1', '0.3.0')).toBe(true)
    expect(isNewerVersion('not a version', '0.3.0')).toBe(false)
  })
})

describe('usableCatalog (catalogs downloaded apart from releases, 2026-11-25)', () => {
  const c = { schemaVersion: 1, generatedAt: '2026-11-25T00:00:00Z', game: { version: '4.5.4', compat: '4.5' }, mods: [{ id: 'x' }] } as never
  it('takes a catalog of its schema without or with a reached minimum app version', () => {
    expect(usableCatalog(c, 1, '0.4.7')).toBe(true)
    expect(usableCatalog({ ...(c as object), minAppVersion: '0.4.6' } as never, 1, '0.4.7')).toBe(true)
    expect(usableCatalog({ ...(c as object), minAppVersion: '0.4.7' } as never, 1, '0.4.7')).toBe(true)
  })
  it('leaves aside a catalog for a newer app, another schema, or a broken file', () => {
    expect(usableCatalog({ ...(c as object), minAppVersion: '0.5.0' } as never, 1, '0.4.7')).toBe(false)
    expect(usableCatalog(c, 2, '0.4.7')).toBe(false)
    expect(usableCatalog({ ...(c as object), mods: [] } as never, 1, '0.4.7')).toBe(false)
    expect(usableCatalog({ schemaVersion: 1 } as never, 1, '0.4.7')).toBe(false)
    expect(usableCatalog(undefined, 1, '0.4.7')).toBe(false)
  })
})
