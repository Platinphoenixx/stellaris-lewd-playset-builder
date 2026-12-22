import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findGame, folderFromChoice, scan } from './game'

// folders picked by hand (2026-11-22, a player on Linux / Proton): the folder itself or a known place below it
describe('folders chosen by the player', () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), 'stlpb-folders-'))
    const lib = join(root, 'SteamLibrary'), game = join(lib, 'steamapps', 'common', 'Stellaris'), ws = join(lib, 'steamapps', 'workshop', 'content', '281990')
    const docs = join(root, 'prefix', 'Documents'), user = join(docs, 'Paradox Interactive', 'Stellaris')
    mkdirSync(game, { recursive: true }); writeFileSync(join(game, 'launcher-settings.json'), JSON.stringify({ version: 'Phoenix v4.5.4', rawVersion: 'v4.5.4' }))
    mkdirSync(join(ws, '2223975211'), { recursive: true })
    mkdirSync(join(user, 'mod'), { recursive: true })
    return { root, lib, game, ws, docs, user }
  }

  it('takes the folder itself or the right one below a folder one or more levels higher', () => {
    const f = setup()
    try {
      expect(folderFromChoice('gameDir', f.game)).toBe(f.game)
      expect(folderFromChoice('gameDir', f.lib)).toBe(f.game)
      expect(folderFromChoice('workshopDir', f.ws)).toBe(f.ws)
      expect(folderFromChoice('workshopDir', f.lib)).toBe(f.ws)
      expect(folderFromChoice('workshopDir', join(f.lib, 'steamapps', 'workshop'))).toBe(f.ws)
      expect(folderFromChoice('userDir', f.user)).toBe(f.user)
      expect(folderFromChoice('userDir', f.docs)).toBe(f.user)
      expect(folderFromChoice('userDir', join(f.docs, 'Paradox Interactive'))).toBe(f.user)
      // not it
      expect(folderFromChoice('gameDir', f.docs)).toBeUndefined()
      expect(folderFromChoice('userDir', f.lib)).toBeUndefined()
      expect(folderFromChoice('workshopDir', f.docs)).toBeUndefined()
      expect(folderFromChoice('userDir', join(f.root, 'missing'))).toBeUndefined()
    } finally { rmSync(f.root, { recursive: true, force: true }) }
  })

  it('uses the chosen folders, and reports one that no longer fits', async () => {
    const f = setup()
    try {
      const g = await findGame({ gameDir: f.lib, workshopDir: f.ws, userDir: f.docs }, join(f.root, 'nowhere'))
      expect(g.gameDir).toBe(f.game)
      expect(g.version?.raw).toBe('4.5.4')
      expect(g.workshopDir).toBe(f.ws)
      expect(g.userDir).toBe(f.user)
      expect(g.chosen).toEqual(['gameDir', 'workshopDir', 'userDir'])
      const gone = await findGame({ userDir: join(f.root, 'gone') }, f.docs)
      expect(gone.userDir).toBe(f.user) // found by itself through the Documents folder
      expect(gone.chosen).toBeUndefined()
      expect(gone.problems.some((p) => p.includes('you chose as the Stellaris user folder'))).toBe(true)
    } finally { rmSync(f.root, { recursive: true, force: true }) }
  })
})

// a player's scan failed as a whole (LoversLab, 2026-12-21: "EISDIR: illegal operation on a directory, read")
describe('something unreadable among the mods', () => {
  it('leaves out a folder called <name>.mod and says so, and reads the rest', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stlpb-eisdir-'))
    try {
      const user = join(root, 'Paradox Interactive', 'Stellaris'), mod = join(user, 'mod'), ws = join(root, '281990'), game = join(root, 'game')
      mkdirSync(game); writeFileSync(join(game, 'launcher-settings.json'), JSON.stringify({ version: 'x v4.6.2', rawVersion: 'v4.6.2' }))
      mkdirSync(join(ws, '2223975211', 'descriptor.mod'), { recursive: true }) // a folder in the descriptor's place
      mkdirSync(join(ws, '1111111111'), { recursive: true }); writeFileSync(join(ws, '1111111111', 'descriptor.mod'), 'name="Fine"\n')
      mkdirSync(join(mod, 'Stray.mod'), { recursive: true })
      mkdirSync(join(mod, 'Good')); writeFileSync(join(mod, 'Good.mod'), 'name="Good"\npath="mod/Good"\n')
      mkdirSync(join(mod, 'Named.mod')); writeFileSync(join(mod, 'named_reg.mod'), 'name="Named"\npath="mod/Named.mod"\n')
      const s = await scan('4.6', join(root, 'nowhere'), { gameDir: game, workshopDir: ws, userDir: user })
      expect(s.mods.map((m) => m.name).sort()).toEqual(['2223975211', 'Fine', 'Good', 'Named'])
      expect(s.game.problems).toHaveLength(1)
      expect(s.game.problems[0]).toContain('"Stray.mod"')
      expect(s.game.problems[0]).toContain('it is a folder, not a file')
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})
