import { describe, expect, it } from 'vitest'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MADE_BY, runningOnLinux, writePlayset } from './launcher'

// a COPY of the maintainer's launcher database (only on that PC); the real one is never written by tests
const real = join(homedir(), 'Documents', 'Paradox Interactive', 'Stellaris', 'launcher-v2.sqlite')

describe('writePlayset on another launcher version', () => {
  it('writes with the columns the database has – an older one without isMetadataApplied, a newer required column (2026-11-20)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stlpb-launcher-'))
    try {
      const db = join(dir, 'launcher-v2.sqlite')
      const make = new DatabaseSync(db)
      // a player's launcher database ("table mods has no column named isMetadataApplied"): the metadata columns are
      // missing, and a column this app does not know is required
      make.exec(`create table mods (id char(36) not null primary key, steamId varchar(255), gameRegistryId text, name varchar(255), displayName varchar(255),
          version varchar(255), tags json default '[]', requiredVersion varchar(255), dirPath text, status text not null, source text not null,
          cause text default null, isNew boolean, createdDate datetime, subscribedDate datetime, futureFlag text not null);
        create table playsets (id char(36) not null primary key, name varchar(255) not null, isActive boolean, loadOrder varchar(255),
          createdOn datetime not null, updatedOn datetime, isRemoved boolean not null default false, description varchar(255) default '');
        create table playsets_mods (playsetId char(36) not null, modId char(36) not null, enabled boolean default '1', position integer);
        insert into mods (id, displayName, dirPath, status, source, futureFlag) values ('m1', 'Known Mod', 'C:\\mods\\known', 'ready_to_play', 'local', 'x');`)
      make.close()
      const folder = join(dir, 'mod', 'New Mod')
      mkdirSync(join(folder, 'common'), { recursive: true })
      mkdirSync(join(dir, 'mod', 'Stray.mod')) // a folder with a registry file's name (2026-12-21: EISDIR)
      writeFileSync(join(dir, 'mod', 'New Mod.mod'), `name="New Mod"\npath="${folder.replace(/\\/g, '/')}"\n`)
      const mods = [
        { id: 'local:known', name: 'Known Mod', dir: 'C:/mods/known', source: 'local' as const, status: 'current' as const, tags: [] },
        { id: 'local:new mod', name: 'New Mod', dir: folder, source: 'local' as const, status: 'current' as const, tags: [] }
      ]
      const r = await writePlayset(db, join(dir, 'backups'), 'Older launcher', mods)
      expect(r).toMatchObject({ written: 2, missing: [], registered: ['New Mod'] })
      const check = new DatabaseSync(db)
      expect(check.prepare("select futureFlag from mods where displayName = 'New Mod'").get()).toEqual({ futureFlag: '' })
      expect(check.prepare('select description from playsets where id = ?').get(r.playsetId)).toEqual({ description: MADE_BY })
      check.close()
      // and it can be replaced again on that database
      const again = await writePlayset(db, join(dir, 'backups'), 'Older launcher', mods.slice(1), r.playsetId)
      expect(again).toMatchObject({ playsetId: r.playsetId, written: 1, replaced: true })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe.skipIf(!existsSync(real))('writePlayset', () => {
  it('registers a freshly installed local mod the launcher has not seen and puts it into a new playset', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stlpb-launcher-'))
    try {
      const db = join(dir, 'launcher-v2.sqlite')
      copyFileSync(real, db)
      // a mod "installed by the app": folder + registry file with the absolute path, unknown to the launcher
      const folder = join(dir, 'mod', 'Test Mod (1.0)')
      mkdirSync(join(folder, 'common'), { recursive: true })
      writeFileSync(join(dir, 'mod', 'Test Mod (1.0).mod'), `name="Test Mod (1.0)"\nversion="1.0"\nsupported_version="v4.5.*"\npath="${folder.replace(/\\/g, '/')}"\n`)
      const peek = new DatabaseSync(db, { readOnly: true })
      const ws = peek.prepare("select steamId, dirPath, displayName from mods where source = 'steam' limit 1").get() as { steamId: string; dirPath: string; displayName: string }
      peek.close()
      const mods = [
        { id: `ws:${ws.steamId}`, name: ws.displayName, dir: ws.dirPath, source: 'workshop' as const, status: 'current' as const, tags: [] },
        { id: 'local:test mod (1.0)', name: 'Test Mod (1.0)', dir: folder, source: 'local' as const, status: 'current' as const, tags: [] }
      ]
      const r = await writePlayset(db, join(dir, 'backups'), 'Builder test', mods)
      expect(r).toMatchObject({ written: 2, missing: [], registered: ['Test Mod (1.0)'] })
      const check = new DatabaseSync(db, { readOnly: true })
      const row = check.prepare("select * from mods where gameRegistryId = 'mod/Test Mod (1.0).mod'").get() as Record<string, unknown>
      expect(row).toMatchObject({ displayName: 'Test Mod (1.0)', status: 'ready_to_play', source: 'local', requiredVersion: 'v4.5.*' })
      const order = check.prepare('select m.displayName from playsets_mods pm join mods m on m.id = pm.modId where pm.playsetId = ? order by pm.position').all(r.playsetId) as { displayName: string }[]
      expect(order.map((x) => x.displayName)).toEqual([ws.displayName, 'Test Mod (1.0)'])
      expect((check.prepare('pragma integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok')
      check.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('registers a Workshop mod subscribed since the launcher last ran (2026-11-18)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stlpb-launcher-'))
    try {
      const db = join(dir, 'launcher-v2.sqlite')
      copyFileSync(real, db)
      mkdirSync(join(dir, 'mod'))
      // a Workshop folder the launcher has no row for (an id no real item has)
      const folder = join(dir, 'workshop', '999999901')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'descriptor.mod'), 'version="2.0"\ntags={\n\t"Graphics"\n}\nname="New Shipset"\nsupported_version="v4.5.*"\nremote_file_id="999999901"\n')
      const r = await writePlayset(db, join(dir, 'backups'), 'Builder test', [{ id: 'ws:999999901', name: 'New Shipset', dir: folder, source: 'workshop' as const, status: 'current' as const, tags: [] }])
      expect(r).toMatchObject({ written: 1, missing: [], unseen: [], registered: ['New Shipset'] })
      const reg = readFileSync(join(dir, 'mod', 'ugc_999999901.mod'), 'utf8')
      expect(reg).toContain('name="New Shipset"')
      expect(reg).toContain(`path="${folder.replace(/\\/g, '/')}"`)
      expect(reg.match(/remote_file_id/g)).toHaveLength(1)
      const check = new DatabaseSync(db, { readOnly: true })
      expect(check.prepare("select steamId, gameRegistryId, displayName, version, requiredVersion, source, status from mods where steamId = '999999901'").get())
        .toMatchObject({ gameRegistryId: 'mod/ugc_999999901.mod', displayName: 'New Shipset', version: '2.0', requiredVersion: 'v4.5.*', source: 'steam', status: 'ready_to_play' })
      expect((check.prepare('pragma integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok')
      check.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('replaces a playset the app made – same id and name, new mods – and never one of the player\'s own (2026-11-20)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stlpb-launcher-'))
    try {
      const db = join(dir, 'launcher-v2.sqlite')
      copyFileSync(real, db)
      mkdirSync(join(dir, 'mod'))
      const peek = new DatabaseSync(db, { readOnly: true })
      const ws = peek.prepare("select steamId, dirPath, displayName from mods where source = 'steam' and dirPath is not null limit 3").all() as { steamId: string; dirPath: string; displayName: string }[]
      const own = peek.prepare(`select id, name from playsets where isRemoved = 0 and (description is null or description <> '${MADE_BY}') limit 1`).get() as { id: string; name: string } | undefined
      const before = peek.prepare('select count(*) n from playsets').get() as { n: number }
      peek.close()
      const mod = (w: (typeof ws)[number]) => ({ id: `ws:${w.steamId}`, name: w.displayName, dir: w.dirPath, source: 'workshop' as const, status: 'current' as const, tags: [] })
      const first = await writePlayset(db, join(dir, 'backups'), 'Builder replace test', [mod(ws[0]), mod(ws[1])])
      // a second, new one with the same name gets "(2)"; replacing keeps the name
      const second = await writePlayset(db, join(dir, 'backups'), 'Builder replace test', [mod(ws[0])])
      expect(second.name).toBe('Builder replace test (2)')
      const r = await writePlayset(db, join(dir, 'backups'), 'Builder replace test', [mod(ws[2]), mod(ws[0])], first.playsetId)
      expect(r).toMatchObject({ playsetId: first.playsetId, name: 'Builder replace test', written: 2, replaced: true })
      const check = new DatabaseSync(db, { readOnly: true })
      const order = check.prepare('select m.displayName from playsets_mods pm join mods m on m.id = pm.modId where pm.playsetId = ? order by pm.position').all(first.playsetId) as { displayName: string }[]
      expect(order.map((x) => x.displayName)).toEqual([ws[2].displayName, ws[0].displayName])
      expect((check.prepare('select count(*) n from playsets').get() as { n: number }).n).toBe(before.n + 2)
      check.close()
      if (own) await expect(writePlayset(db, join(dir, 'backups'), own.name, [mod(ws[0])], own.id)).rejects.toThrow(/not made with this app/)
      await expect(writePlayset(db, join(dir, 'backups'), 'x', [mod(ws[0])], 'no-such-id')).rejects.toThrow(/no longer in the launcher/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('is the game or the launcher running – Linux (beta, 2026-11-24)', () => {
  it('finds the native game, the game under Proton and the launcher', () => {
    expect(runningOnLinux('/usr/bin/bash\n/home/a/.local/share/Steam/steamapps/common/Stellaris/stellaris -gdpr-compliant\n')).toBe('stellaris.exe')
    expect(runningOnLinux(String.raw`Z:\home\a\.local\share\Steam\steamapps\common\Stellaris\stellaris.exe -gdpr-compliant`)).toBe('stellaris.exe')
    expect(runningOnLinux('/home/a/.local/share/Paradox Interactive/launcher/Paradox Launcher --type=renderer\n')).toBe('paradox launcher.exe')
    expect(runningOnLinux('/opt/dowser/dowser --x\n')).toBe('dowser.exe')
  })
  it('does not take other processes for them', () => {
    expect(runningOnLinux('/usr/bin/code /home/a/mods/stellaris/notes.txt\n/opt/stellaris-lewd-playset-builder/stellaris-lewd-playset-builder\nvim stellaris.txt\n')).toBeUndefined()
  })
})
