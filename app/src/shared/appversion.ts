import type { Catalog } from '@catalog/schema'

/**
 * Whether `candidate` is a newer app version than `current` ("0.3.0", "0.3.0-alpha.2", a leading "v" allowed).
 * A release is newer than its own pre-releases (0.3.0 > 0.3.0-alpha.2); pre-releases compare by their parts
 * (alpha.2 > alpha.1, beta > alpha). Anything that is not a version is never newer.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const parse = (v: string) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v.trim())
    return m ? { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] } : undefined
  }
  const a = parse(candidate), b = parse(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i]
  if (!a.pre.length || !b.pre.length) return !a.pre.length && b.pre.length > 0
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i]
    if (x === undefined) return false
    if (y === undefined) return true
    if (x === y) continue
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y)
    if (nx && ny) return Number(x) > Number(y)
    if (nx !== ny) return !nx
    return x > y
  }
  return false
}

/** Whether this app can use a catalog: the same schema as its own, made for this app version or an older one. */
export function usableCatalog(c: Partial<Catalog> | undefined, schemaVersion: number, appVersion: string): c is Catalog {
  return !!c && c.schemaVersion === schemaVersion && typeof c.generatedAt === 'string' && !!c.game?.version && Array.isArray(c.mods) && c.mods.length > 0 &&
    (!c.minAppVersion || !isNewerVersion(c.minAppVersion, appVersion))
}
