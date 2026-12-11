/**
 * Mods the player moved in a playset's load order by hand (drag and drop), on top of the order the app recommends.
 *
 * `moved` maps a key to the key of the entry it sits directly above (null = at the bottom), like the pins of own mods:
 * the place stays where the player put it when other mods come or go. A key or target that is no longer in the list
 * is skipped; a target that is only switched off counts by its place in `reference` (the list with everything on).
 */
export type Moves = Record<string, string | null>

export function applyMoves<T extends { key: string }>(entries: T[], moved: Moves | undefined, reference: string[] = []): T[] {
  const keys = Object.keys(moved ?? {}).filter((k) => entries.some((e) => e.key === k))
  if (!keys.length) return entries
  const list = entries.filter((e) => !keys.includes(e.key))
  // The entry a target stands for when it is not in the list itself: the next one below it in the reference that is.
  const standIn = (target: string | null): string | null | undefined => {
    if (target === null) return null
    if (list.some((e) => e.key === target) || keys.includes(target)) return target
    const at = reference.indexOf(target)
    if (at < 0) return undefined
    for (const k of reference.slice(at + 1)) if (list.some((e) => e.key === k) || keys.includes(k)) return k
    return null
  }
  // Moves can point at other moved entries; place those whose target is already in the list first.
  let rest = keys
  for (let round = 0; rest.length && round <= keys.length; round++) {
    const next: string[] = []
    for (const k of rest) {
      const target = standIn(moved![k])
      const at = target === undefined ? -1 : target === null ? list.length : list.findIndex((e) => e.key === target)
      if (at < 0 && target !== undefined && keys.includes(target as string)) { next.push(k); continue }
      const e = entries.find((x) => x.key === k)!
      if (at < 0) list.splice(entries.indexOf(e), 0, e) // its target is gone: back near its recommended place
      else list.splice(at, 0, e)
    }
    rest = next
  }
  for (const k of rest) list.push(entries.find((x) => x.key === k)!) // targets pointing at each other
  return list
}

/**
 * The moves that keep `list` exactly as it stands: every key of `keys` sits above the entry now below it. Taken after each drag
 * or put-back, so a mod moved earlier stays where it is when the neighbour it was placed above moves away.
 */
export function freezeMoves(list: string[], keys: string[]): Moves {
  const moves: Moves = {}
  for (const k of keys) {
    const i = list.indexOf(k)
    if (i >= 0) moves[k] = list[i + 1] ?? null
  }
  return moves
}

/** The move that puts `key` at position `to` of `order` (indexes of the list before the move): the key it then sits above. */
export function moveTarget(order: string[], key: string, to: number): string | null {
  const rest = order.filter((k) => k !== key)
  const from = order.indexOf(key)
  const at = from >= 0 && from < to ? to - 1 : to
  return rest[at] ?? null
}

/** Keys of `moved` that stand somewhere else than in the recommended order. */
export function movedKeys(current: string[], recommended: string[], moved: Moves | undefined): string[] {
  return Object.keys(moved ?? {}).filter((k) => {
    const a = current.indexOf(k)
    if (a < 0) return false
    const below = (list: string[], i: number) => list.slice(i + 1).find((x) => x !== k && current.includes(x) && recommended.includes(x))
    const above = (list: string[], i: number) => [...list.slice(0, i)].reverse().find((x) => x !== k && current.includes(x) && recommended.includes(x))
    const b = recommended.indexOf(k)
    return b < 0 || below(current, a) !== below(recommended, b) || above(current, a) !== above(recommended, b)
  })
}
