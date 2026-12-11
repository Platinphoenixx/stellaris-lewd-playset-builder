import { describe, expect, it } from 'vitest'
import { applyMoves, freezeMoves, movedKeys, moveTarget, type Moves } from './moves'

const list = (...keys: string[]) => keys.map((key) => ({ key }))
const keys = (l: { key: string }[]) => l.map((e) => e.key)

describe('moves in a load order', () => {
  it('puts a moved entry directly above its target, or at the bottom', () => {
    expect(keys(applyMoves(list('a', 'b', 'c', 'd'), { d: 'b' }))).toEqual(['a', 'd', 'b', 'c'])
    expect(keys(applyMoves(list('a', 'b', 'c', 'd'), { a: null }))).toEqual(['b', 'c', 'd', 'a'])
  })

  it('follows a chain of moves and skips keys no longer in the list', () => {
    expect(keys(applyMoves(list('a', 'b', 'c', 'd'), { d: 'c', c: 'a', x: 'b' }))).toEqual(['d', 'c', 'a', 'b'])
  })

  it('uses the next entry below a switched-off target', () => {
    expect(keys(applyMoves(list('a', 'c', 'd'), { d: 'b' }, ['a', 'b', 'c', 'd']))).toEqual(['a', 'd', 'c'])
  })

  it('names the entry a dropped row ends up above', () => {
    const order = ['a', 'b', 'c', 'd']
    expect(moveTarget(order, 'd', 1)).toBe('b')
    expect(moveTarget(order, 'a', 3)).toBe('d')
    expect(moveTarget(order, 'a', 4)).toBeNull()
  })

  it('counts only entries that stand somewhere else than recommended', () => {
    const rec = ['a', 'b', 'c', 'd']
    expect(movedKeys(['a', 'd', 'b', 'c'], rec, { d: 'b' })).toEqual(['d'])
    expect(movedKeys(rec, rec, { b: 'c' })).toEqual([])
  })

  it('keeps an earlier move in place when its neighbour moves away', () => {
    const rec = ['a', 'b', 'c', 'd']
    // d dragged above b, then b dragged to the bottom: d stays second
    let moved: Moves = { d: 'b' }
    const now = applyMoves(list(...rec), moved).map((e) => e.key)
    const next = now.filter((k) => k !== 'b').concat('b')
    moved = freezeMoves(next, ['d', 'b'])
    expect(keys(applyMoves(list(...rec), moved))).toEqual(['a', 'd', 'c', 'b'])
  })
})
