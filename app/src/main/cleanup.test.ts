import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { listMadeFiles, removeMadeFiles } from './cleanup'
import { MADE_BY, removePlaysets } from './launcher'

// a clean uninstall (2026-11-22): only what the app made is listed and removed – never the player's own mods
describe('clean uninstall', () => {
  it('lists and removes the merge patch, the merged mod and the LoversLab mods the app installed – and nothing else', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stlpb-cleanup-'))
    try {
      const user = join(root, 'Stellaris'), mod = join(user, 'mod'), data = join(root, 'stellaris-lewd-playset-builder')
      const folder = (name: string, marker?: string) => {
        mkdirSync(join(mod, name, 'common'), { recursive: true })
        writeFileSync(join(mod, name, 'descriptor.mod'), `name="${name}"\n`)
        if (marker) writeFileSync(join(mod, name, marker), '{}')
        writeFileSync(join(mod, `${name}.mod`), `name="${name}"\npath="${join(mod, name).replace(/\\/g, '/')}"\n`)
      }
      folder('App Merge Patch (Test)', 'app-merge-patch.json')
      folder('App Merged (Test)', 'app-merged-mod.json')
      folder('Lustful Void (2026-11-17)')
      folder('My Own Mod')
      // a relative registry file, as the launcher writes them
      writeFileSync(join(mod, 'relative.mod'), 'name="x"\npath="mod/App Merge Patch (Test)"\n')
      mkdirSync(join(data, 'launcher-backups'), { recursive: true })
      writeFileSync(join(data, 'launcher-backups', 'launcher-v2-1.sqlite'), 'x')
      const installs = { 'local:lustful void (2026-11-17)': { catalogId: 'll:8719', file: 'Lustful Void.zip', at: '2026-11-17T13:12:49.593Z' } }
      const items = await listMadeFiles(mod, installs, data)
      expect(items.map((i) => i.kind).sort()).toEqual(['app-data', 'll-mod', 'merge-patch', 'merged-mod'])
      expect(items.find((i) => i.kind === 'merge-patch')!.registry!.sort()).toEqual(['App Merge Patch (Test).mod', 'relative.mod'].map((f) => join(mod, f)).sort())
      expect(items.find((i) => i.kind === 'app-data')!.detail).toContain('1 launcher database backup')
      expect(items.some((i) => i.name === 'My Own Mod')).toBe(false)

      const r = await removeMadeFiles(mod, installs, items)
      expect(r.failed).toEqual([])
      expect(r.removed.sort()).toEqual(['App Merge Patch (Test)', 'App Merged (Test)', 'Lustful Void (2026-11-17)'])
      for (const n of ['App Merge Patch (Test)', 'App Merged (Test)', 'Lustful Void (2026-11-17)']) {
        expect(existsSync(join(mod, n))).toBe(false)
        expect(existsSync(join(mod, `${n}.mod`))).toBe(false)
      }
      expect(existsSync(join(mod, 'relative.mod'))).toBe(false)
      expect(existsSync(join(mod, 'My Own Mod'))).toBe(true)
      expect(existsSync(join(mod, 'My Own Mod.mod'))).toBe(true)
      // the app's own data is removed by the app after it closed, never here
      expect(existsSync(data)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('refuses a folder that is no longer the app\'s or lies outside the mod folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stlpb-cleanup-'))
    try {
      const mod = join(root, 'mod')
      mkdirSync(join(mod, 'Was A Patch'), { recursive: true })
      mkdirSync(join(root, 'elsewhere', 'X'), { recursive: true })
      const r = await removeMadeFiles(mod, {}, [
        { id: 'merge-patch:Was A Patch', kind: 'merge-patch', name: 'Was A Patch', path: join(mod, 'Was A Patch') },
        { id: 'll-mod:X', kind: 'll-mod', name: 'X', path: join(root, 'elsewhere', 'X') }
      ])
      expect(r.removed).toEqual([])
      expect(r.failed.map((f) => f.error)).toEqual(['no longer recognised as made by the app', 'not in the Stellaris mod folder'])
      expect(existsSync(join(mod, 'Was A Patch'))).toBe(true)
      expect(existsSync(join(root, 'elsewhere', 'X'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('removes only the launcher playsets the app made, with their mod and DLC rows', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stlpb-cleanup-'))
    try {
      const db = join(root, 'launcher-v2.sqlite')
      const make = new DatabaseSync(db)
      make.exec(`create table playsets (id char(36) not null primary key, name varchar(255) not null, description varchar(255) default '');
        create table playsets_mods (playsetId char(36) not null, modId char(36) not null, position integer);
        create table playsets_dlcs (playsetId char(36) not null, dlcId text not null);
        insert into playsets values ('a', 'App playset', '${MADE_BY}'), ('b', 'My playset', '');
        insert into playsets_mods values ('a', 'm1', 0), ('b', 'm1', 0);
        insert into playsets_dlcs values ('a', 'd1'), ('b', 'd1');`)
      make.close()
      await expect(removePlaysets(db, join(root, 'backups'), ['a', 'b'])).rejects.toThrow(/never removes the player's own/)
      const r = await removePlaysets(db, join(root, 'backups'), ['a'])
      expect(r.removed).toEqual(['App playset'])
      expect(existsSync(r.backup!)).toBe(true)
      const check = new DatabaseSync(db, { readOnly: true })
      expect(check.prepare('select id from playsets').all().map((x) => (x as { id: string }).id)).toEqual(['b'])
      expect(check.prepare('select count(*) n from playsets_mods').get()).toEqual({ n: 1 })
      expect(check.prepare('select count(*) n from playsets_dlcs').get()).toEqual({ n: 1 })
      check.close()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
