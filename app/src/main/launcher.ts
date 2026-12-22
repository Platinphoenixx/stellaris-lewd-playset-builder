import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseDescriptor, type Descriptor } from '@core/descriptor'
import { readDescriptor, readModFile } from './modfiles'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { InstalledMod, WritePlaysetResult } from '@shared/api'

/** The Paradox launcher or the game is running: then its database must not be written (it keeps its own state). */
export function launcherRunning(): string | undefined {
  try {
    if (process.platform !== 'win32') return runningOnLinux(execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8' }))
    const list = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }).toLowerCase()
    return ['paradox launcher.exe', 'dowser.exe', 'stellaris.exe'].find((p) => list.includes(`"${p}"`))
  } catch {
    // the process list could not be read: better not to write than to write under a running launcher
    return process.platform === 'win32' ? 'the Paradox launcher and the game (the app could not check whether they run)' : undefined
  }
}

/**
 * The same on Linux, from `ps -eo args=` (Linux beta, not tested there): the native game (…/Stellaris/stellaris), the game
 * or the launcher under Proton (…\stellaris.exe), the launcher's own processes. Named as on Windows, so callers need one name.
 */
export function runningOnLinux(ps: string): string | undefined {
  const lines = ps.toLowerCase().split('\n').map((l) => l.trim()).filter(Boolean)
  const program = (l: string) => l.split(/\s+-/)[0] // the command without its options (paths may hold spaces)
  if (lines.some((l) => /(^|[\\/])stellaris(\.exe)?$/.test(program(l)) || /[\\/]stellaris\.exe\b/.test(l))) return 'stellaris.exe'
  if (lines.some((l) => /(^|[\\/])dowser(\.exe)?$/.test(program(l)))) return 'dowser.exe'
  if (lines.some((l) => /paradox[ -]launcher/.test(l))) return 'paradox launcher.exe'
  return undefined
}

/** The description the app gives the playsets it makes – how it knows them again (only those may be replaced). */
export const MADE_BY = 'Made with the Stellaris Lewd Playset Builder'

/**
 * Writes a playset into the Paradox launcher's database (launcher-v2.sqlite). Without `replace` a NEW playset; with
 * `replace` (a playset id) that playset's mods are replaced, its id stays (the launcher keeps it selected) and it takes
 * `name` – but only a playset the app made itself (its description), never one of the player's own.
 * Before writing, the database is copied to `backupDir`. Mods are matched to the launcher's own mod rows by their
 * folder (Workshop and local alike), in the order given; mods the launcher does not know (not installed / not
 * subscribed) are left out and returned as `missing`.
 */
export async function writePlayset(dbFile: string, backupDir: string, name: string, mods: InstalledMod[], replace?: string): Promise<WritePlaysetResult> {
  if (!existsSync(dbFile)) throw new Error('The launcher database (launcher-v2.sqlite) was not found.')
  const running = launcherRunning()
  if (running) throw new Error(`Close ${running} first – the launcher keeps its own copy of the playsets while it runs.`)
  await mkdir(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = join(backupDir, `launcher-v2-${stamp}.sqlite`)
  await copyFile(dbFile, backup)
  for (const ext of ['-wal', '-shm']) if (existsSync(dbFile + ext)) await copyFile(dbFile + ext, backup + ext)

  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(dbFile)
  try {
    const rows = db.prepare('select id, dirPath, steamId from mods').all() as { id: string; dirPath: string | null; steamId: string | null }[]
    const byDir = new Map(rows.filter((r) => r.dirPath).map((r) => [r.dirPath!.replace(/\\/g, '/').toLowerCase(), r.id]))
    const bySteam = new Map(rows.filter((r) => r.steamId).map((r) => [r.steamId!, r.id]))
    const found: { mod: InstalledMod; launcherId: string }[] = []
    const missing: string[] = []
    const unseen: string[] = []
    // local mods the launcher has not seen yet (installed by the app since it last ran): registered like the launcher
    // does it on its next start – a "mods" row for the registry file that points at the folder
    const registries = await localRegistries(join(dirname(dbFile), 'mod'))
    db.exec('BEGIN')
    try {
      // rows are written with the columns this launcher's database has (launcher versions differ: a player's older
      // database had no isMetadataApplied – 2026-11-20, "table mods has no column named isMetadataApplied")
      const modRow = rowWriter(db, 'mods')
      const registered: string[] = []
      for (const m of mods) {
        const key = m.dir.replace(/\\/g, '/').toLowerCase()
        if (m.source !== 'local' || byDir.has(key)) continue
        const reg = registries.get(key)
        if (!reg) continue
        const id = randomUUID()
        modRow({
          id, gameRegistryId: `mod/${reg.file}`, displayName: reg.d.name ?? m.name, version: reg.d.version ?? null, tags: JSON.stringify(reg.d.tags),
          requiredVersion: reg.d.supportedVersion ?? null, dirPath: m.dir.replace(/\//g, '\\'), status: 'ready_to_play', source: 'local', cause: '',
          isNew: 0, createdDate: Math.floor(Date.now() / 1000), isMetadataApplied: 0, metadataStatus: 'not_applied', keepLatest: 1
        })
        byDir.set(key, id)
        registered.push(m.name)
      }
      // Workshop mods subscribed since the launcher last ran (the app subscribes them itself): registered the way the
      // launcher does it – a registry file mod/ugc_<id>.mod (written only when there is none) and a "steam" mods row
      for (const m of mods) {
        const steamId = m.id.replace(/^ws:/, '')
        if (m.source !== 'workshop' || !/^\d{6,12}$/.test(steamId) || bySteam.has(steamId) || byDir.has(m.dir.replace(/\\/g, '/').toLowerCase())) continue
        const descFile = join(m.dir, 'descriptor.mod')
        const { text } = await readModFile(descFile)
        if (text === undefined) continue
        const d = parseDescriptor(text)
        const regFile = join(dirname(dbFile), 'mod', `ugc_${steamId}.mod`)
        if (!existsSync(regFile)) {
          // the descriptor without its own path / remote_file_id lines, then the two the launcher writes
          const body = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => !/^\s*(path|remote_file_id|archive)\s*=/.test(l)).join('\n').trimEnd()
          await writeFile(regFile, `${body}\npath="${m.dir.replace(/\\/g, '/')}"\nremote_file_id="${steamId}"\n`)
        }
        const id = randomUUID()
        const now = Math.floor(Date.now() / 1000)
        modRow({
          id, steamId, gameRegistryId: `mod/ugc_${steamId}.mod`, displayName: d.name ?? m.name, version: d.version ?? null, tags: JSON.stringify(d.tags),
          requiredVersion: d.supportedVersion ?? null, dirPath: m.dir.replace(/\//g, '\\'), status: 'ready_to_play', source: 'steam', cause: '',
          isNew: 0, createdDate: now, subscribedDate: now, isMetadataApplied: 0, metadataStatus: 'not_applied', keepLatest: 1
        })
        bySteam.set(steamId, id)
        registered.push(m.name)
      }
      for (const m of mods) {
        const id = byDir.get(m.dir.replace(/\\/g, '/').toLowerCase()) ?? (m.source === 'workshop' ? bySteam.get(m.id.replace(/^ws:/, '')) : undefined)
        if (id && !found.some((f) => f.launcherId === id)) found.push({ mod: m, launcherId: id })
        // a Workshop mod on the disk that the launcher has no row for: subscribed since the launcher last ran
        else if (!id) (m.source === 'workshop' ? unseen : missing).push(m.name)
      }
      const setCols = columns(db, 'playsets')
      const notRemoved = setCols.has('isremoved') ? 'isRemoved = 0' : '1 = 1'
      if (replace) {
        if (!setCols.has('description')) throw new Error('This launcher keeps no playset descriptions, so the app cannot tell its own playsets – create a new one instead.')
        const old = db.prepare(`select name, description from playsets where id = ? and ${notRemoved}`).get(replace) as { name: string; description: string | null } | undefined
        if (!old) throw new Error('The playset to replace is no longer in the launcher – create a new one instead.')
        if (old.description !== MADE_BY) throw new Error(`"${old.name}" was not made with this app – the app never changes the player's own playsets.`)
      }
      // a unique name: "<name>", "<name> (2)", … (the playset that is replaced may keep its own name)
      const names = new Set((db.prepare(`select name from playsets where ${notRemoved} and id <> ?`).all(replace ?? '') as { name: string }[]).map((r) => r.name))
      let finalName = name.trim() || 'New playset'
      for (let i = 2; names.has(finalName); i++) finalName = `${name.trim() || 'New playset'} (${i})`
      const playsetId = replace ?? randomUUID()
      const now = Date.now()
      if (replace) {
        const set = ['name = ?', ...(['loadOrder', 'updatedOn'].filter((c) => setCols.has(c.toLowerCase())).map((c) => `${c} = ?`))]
        const vals = [finalName, ...(setCols.has('loadorder') ? ['custom'] : []), ...(setCols.has('updatedon') ? [now] : [])]
        db.prepare(`update playsets set ${set.join(', ')} where id = ?`).run(...vals, playsetId)
        db.prepare('delete from playsets_mods where playsetId = ?').run(playsetId)
      } else {
        rowWriter(db, 'playsets')({
          id: playsetId, name: finalName, isActive: 0, loadOrder: 'custom', createdOn: now, updatedOn: now, isRemoved: 0, hasNotApprovedChanges: 0,
          syncState: 'NOT_ELIGIBLE', state: 'private', owned: 1, author: '', subscribersCount: 0, ratingsCount: 0, description: MADE_BY, offDisk: 0
        })
      }
      const add = rowWriter(db, 'playsets_mods')
      found.forEach((f, i) => add({ playsetId, modId: f.launcherId, enabled: 1, position: i }))
      db.exec('COMMIT')
      return { playsetId, name: finalName, written: found.length, missing, unseen, registered, backup, replaced: !!replace }
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  } finally {
    db.close()
  }
}

/**
 * Removes playsets the app made (their description is MADE_BY) from the launcher's database – for a clean uninstall
 * (2026-11-22). Any other playset is refused. Backup first, one transaction; refused while the launcher or game runs.
 */
export async function removePlaysets(dbFile: string, backupDir: string, ids: string[]): Promise<{ removed: string[]; backup?: string }> {
  if (!ids.length) return { removed: [] }
  if (!existsSync(dbFile)) throw new Error('The launcher database (launcher-v2.sqlite) was not found.')
  const running = launcherRunning()
  if (running) throw new Error(`Close ${running} first – the launcher keeps its own copy of the playsets while it runs.`)
  await mkdir(backupDir, { recursive: true })
  const backup = join(backupDir, `launcher-v2-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`)
  await copyFile(dbFile, backup)
  for (const ext of ['-wal', '-shm']) if (existsSync(dbFile + ext)) await copyFile(dbFile + ext, backup + ext)
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(dbFile)
  try {
    if (!columns(db, 'playsets').has('description')) throw new Error('This launcher keeps no playset descriptions, so the app cannot tell its own playsets – remove them in the launcher.')
    const tables = new Set((db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map((t) => t.name))
    const removed: string[] = []
    db.exec('BEGIN')
    try {
      for (const id of ids) {
        const row = db.prepare('select name, description from playsets where id = ?').get(id) as { name: string; description: string | null } | undefined
        if (!row) continue
        if (row.description !== MADE_BY) throw new Error(`"${row.name}" was not made with this app – the app never removes the player's own playsets.`)
        for (const t of ['playsets_mods', 'playsets_dlcs']) if (tables.has(t)) db.prepare(`delete from ${t} where playsetId = ?`).run(id)
        db.prepare('delete from playsets where id = ?').run(id)
        removed.push(row.name)
      }
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    return { removed, backup }
  } finally {
    db.close()
  }
}

type Db = InstanceType<typeof import('node:sqlite').DatabaseSync>
type Column = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }

/** The columns a table of this launcher's database has (lower case). */
function columns(db: Db, table: string): Set<string> {
  return new Set((db.prepare(`pragma table_info(${table})`).all() as Column[]).map((c) => c.name.toLowerCase()))
}

/**
 * Writes rows into a launcher table with the columns it really has: values for columns this database lacks are left
 * out (an older or newer launcher), and a required column the app does not know (no default) gets an empty value of
 * its type – 0 for numbers and booleans, '' for text – as the launcher's own migrations give new columns.
 */
export function rowWriter(db: Db, table: string): (values: Record<string, unknown>) => void {
  const cols = db.prepare(`pragma table_info(${table})`).all() as Column[]
  if (!cols.length) throw new Error(`The launcher database has no table "${table}" – this launcher version is not supported yet.`)
  const statements = new Map<string, { run: (...v: never[]) => unknown }>()
  return (values) => {
    const given = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v]))
    const names: string[] = []
    const vals: unknown[] = []
    for (const c of cols) {
      const k = c.name.toLowerCase()
      if (given.has(k)) { names.push(c.name); vals.push(given.get(k)) }
      else if (c.notnull && c.dflt_value === null && !c.pk) { names.push(c.name); vals.push(/int|bool|num|real|date/i.test(c.type) ? 0 : '') }
    }
    const key = names.join(',')
    let st = statements.get(key)
    if (!st) {
      st = db.prepare(`insert into ${table} (${names.map((n) => `"${n}"`).join(', ')}) values (${names.map(() => '?').join(', ')})`) as never
      statements.set(key, st)
    }
    st.run(...(vals as never[]))
  }
}

/** Registry files (<name>.mod) in the Stellaris mod folder, by the folder they point at (lower case, forward slashes). */
async function localRegistries(modRoot: string): Promise<Map<string, { file: string; d: Descriptor }>> {
  const out = new Map<string, { file: string; d: Descriptor }>()
  if (!existsSync(modRoot)) return out
  for (const file of (await readdir(modRoot)).filter((f) => f.toLowerCase().endsWith('.mod'))) {
    const d = await readDescriptor(join(modRoot, file))
    if (!d?.path) continue
    const abs = /^[a-z]:\//i.test(d.path) ? d.path : join(dirname(modRoot), d.path).replace(/\\/g, '/')
    out.set(abs.toLowerCase(), { file, d })
  }
  return out
}
