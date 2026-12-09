import { describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { InstalledMod, MergedModResult } from '@shared/api'
import { buildMergedMod, changedSince, checkMergedMod, effectiveFiles, mergedFolderName, stIgnores, syncedIn, syncthingRoot } from './mergemod'

// the tests must not depend on whether the game runs on this PC (launch tests start it)
vi.mock('./launcher', () => ({ launcherRunning: () => undefined }))

/** A playground: mods as folders with files, and a Stellaris user folder to build into. */
function setup(mods: Record<string, Record<string, string>>, userName = 'Stellaris') {
  const root = mkdtempSync(join(tmpdir(), 'stlpb-merge-'))
  const list: InstalledMod[] = Object.entries(mods).map(([name, files]) => {
    const dir = join(root, 'mods', name)
    for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text) }
    return { id: `local:${name.toLowerCase()}`, name, source: 'local', dir, supportedVersion: 'v4.5.*', status: 'current', tags: [] } as unknown as InstalledMod
  })
  const userDir = join(root, userName)
  mkdirSync(join(userDir, 'mod'), { recursive: true })
  return { root, list, userDir, done: () => rmSync(root, { recursive: true, force: true }) }
}
const built = (r: unknown) => r as MergedModResult
/** no Syncthing folder above the test's temp folder (on the maintainer's PC AppData is synced) */
const none = async () => undefined
const same = (a: string, b: string) => { const x = statSync(a, { bigint: true }), y = statSync(b, { bigint: true }); return x.ino === y.ino && x.dev === y.dev }

describe('merged mod (sanity check 2026-11-18)', () => {
  it('takes per path the file of the last mod, without case, and leaves out what the game does not read', async () => {
    const t = setup({
      A: { 'descriptor.mod': 'name="A"', 'thumbnail.png': 'x', 'common/traits/a.txt': 'A', 'gfx/loadingscreens/load_1.dds': 'A1', 'common/.DS_Store': 'x', '.git/config': 'x' },
      B: { 'descriptor.mod': 'name="B"', 'common/traits/b.txt': 'B', 'gfx/loadingscreens/Load_1.dds': 'B1', 'notes.txt': 'x' }
    })
    try {
      const files = await effectiveFiles(t.list)
      expect([...files.keys()].sort()).toEqual(['common/traits/a.txt', 'common/traits/b.txt', 'gfx/loadingscreens/load_1.dds'])
      expect(files.get('gfx/loadingscreens/load_1.dds')).toMatchObject({ mod: 'B', rel: 'gfx/loadingscreens/Load_1.dds' })
    } finally { t.done() }
  })

  it('leaves out top folders the game does not read (as Irony does), whatever their case', async () => {
    const t = setup({
      A: { 'Common/x.txt': 'x', 'localisation_synced/s.yml': 's', 'Disabled/old.txt': 'o', 'Pictures/p.png': 'p', 'localization/l.yml': 'l', 'Patch Notes/n.txt': 'n' },
      B: { 'gfx/.DS_Store': 'x', 'gfx/a.dds': 'a', 'mymodonly/z.txt': 'z' }
    })
    try {
      expect([...(await effectiveFiles(t.list)).values()].map((f) => f.rel).sort()).toEqual(['Common/x.txt', 'gfx/a.dds', 'localisation_synced/s.yml'])
      // a top folder the installed game has counts too
      const game = join(t.root, 'game'); mkdirSync(join(game, 'mymodonly'), { recursive: true })
      const r = built(await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { gameDir: game, syncRoot: none }))
      expect(r.files).toBe(4)
      expect(await checkMergedMod(t.list, join(t.userDir, 'mod', r.folder), game)).toEqual({ mods: [], changed: 0, missing: 0, extra: 0 })
    } finally { t.done() }
  })

  it('refuses a mod that is an archive or whose folder is gone, instead of leaving it out', async () => {
    const t = setup({ A: { 'common/a.txt': 'A' }, B: { 'common/b.txt': 'B' } })
    try {
      const zip = join(t.root, 'C.zip'); writeFileSync(zip, 'PK')
      await expect(effectiveFiles([...t.list, { name: 'Zipped', dir: zip }])).rejects.toThrow(/Zipped/)
      await expect(effectiveFiles([...t.list, { name: 'Gone', dir: join(t.root, 'nowhere') }])).rejects.toThrow(/Gone/)
      await expect(buildMergedMod([...t.list, { ...t.list[0], name: 'Zipped', dir: zip }], t.userDir, 'P', () => undefined, { syncRoot: none })).rejects.toThrow(/Zipped/)
      expect(existsSync(join(t.userDir, 'mod', 'App Merged (P)'))).toBe(false)
      expect(existsSync(join(t.userDir, 'mod', 'App Merged (P).writing'))).toBe(false)
    } finally { t.done() }
  })

  it('builds links to the mods\' own files, registers the mod and carries replace_path over', async () => {
    const t = setup({
      A: { 'descriptor.mod': 'name="A"\nreplace_path="events"\n', 'common/traits/a.txt': 'A', 'events/x.txt': 'old' },
      B: { 'descriptor.mod': 'name="B"\nreplace_path="gfx/loadingscreens"\nreplace_path="events"\n', 'events/x.txt': 'new', 'events/y.txt': 'y' }
    })
    try {
      const r = built(await buildMergedMod(t.list, t.userDir, 'My: Playset', () => undefined, { syncRoot: none }))
      expect(r).toMatchObject({ folder: 'App Merged (My_ Playset)', modId: 'local:app merged (my_ playset)', files: 3, linked: 3, copied: 0, copiedBytes: 0, replacePaths: ['events', 'gfx/loadingscreens'] })
      const dir = join(t.userDir, 'mod', r.folder)
      expect(readFileSync(join(dir, 'events/x.txt'), 'utf8')).toBe('new')
      expect(same(join(dir, 'events/x.txt'), join(t.list[1].dir, 'events/x.txt'))).toBe(true)
      expect(existsSync(join(dir, 'app-merged-mod.json'))).toBe(true)
      const reg = readFileSync(join(t.userDir, 'mod', `${r.folder}.mod`), 'utf8')
      expect(reg).toContain('replace_path="events"')
      expect(reg).toContain('replace_path="gfx/loadingscreens"')
      expect(reg).toMatch(/path="[^"]*App Merged \(My_ Playset\)"/)
      expect(readFileSync(join(dir, 'descriptor.mod'), 'utf8')).not.toMatch(/^path=/m)
      // removing the merged mod leaves the mods' files alone
      rmSync(dir, { recursive: true, force: true })
      expect(readFileSync(join(t.list[1].dir, 'events/x.txt'), 'utf8')).toBe('new')
    } finally { t.done() }
  })

  it('replaces only its own earlier build, never a folder of that name that is not the app\'s', async () => {
    const t = setup({ A: { 'common/a.txt': 'A' }, B: { 'common/b.txt': 'B' } })
    try {
      const foreign = join(t.userDir, 'mod', 'App Merged (P)')
      mkdirSync(foreign); writeFileSync(join(foreign, 'mine.txt'), 'keep')
      const r = built(await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { syncRoot: none }))
      expect(r.folder).toBe('App Merged (P) 2')
      expect(readFileSync(join(foreign, 'mine.txt'), 'utf8')).toBe('keep')
      writeFileSync(join(t.list[0].dir, 'common/c.txt'), 'C')
      const again = built(await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { syncRoot: none }))
      expect(again).toMatchObject({ folder: 'App Merged (P) 2', files: 3 })
      expect(existsSync(join(t.userDir, 'mod', 'App Merged (P) 2.old'))).toBe(false)
    } finally { t.done() }
  })

  it('tells when the mods changed since the build: replaced, new and removed files – a change made in place is shared', async () => {
    const t = setup({ A: { 'common/a.txt': 'A', 'common/gone.txt': 'g' }, B: { 'common/b.txt': 'B', 'common/inplace.txt': 'one' } })
    try {
      const r = built(await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { syncRoot: none }))
      const dir = join(t.userDir, 'mod', r.folder)
      expect(await checkMergedMod(t.list, dir)).toEqual({ mods: [], changed: 0, missing: 0, extra: 0 })
      // written in place: the link is the same file, the merged mod has the new text
      writeFileSync(join(t.list[1].dir, 'common/inplace.txt'), 'two')
      expect(readFileSync(join(dir, 'common/inplace.txt'), 'utf8')).toBe('two')
      expect(await checkMergedMod(t.list, dir)).toEqual({ mods: [], changed: 0, missing: 0, extra: 0 })
      // replaced by a new file (as an update does it), a new file, a removed file
      const b = join(t.list[1].dir, 'common/b.txt')
      writeFileSync(`${b}.new`, 'B2'); rmSync(b); renameSync(`${b}.new`, b)
      writeFileSync(join(t.list[1].dir, 'common/new.txt'), 'n')
      rmSync(join(t.list[0].dir, 'common/gone.txt'))
      expect(readFileSync(join(dir, 'common/b.txt'), 'utf8')).toBe('B')
      expect(await checkMergedMod(t.list, dir)).toEqual({ mods: ['B'], changed: 1, missing: 1, extra: 1 })
      // not a merged mod of the app: no answer
      expect(await checkMergedMod(t.list, t.list[0].dir)).toBeUndefined()
      expect(await changedSince(t.list, Date.now() + 60_000)).toEqual([])
      expect(await changedSince(t.list, 0)).toEqual(['A', 'B'])
    } finally { t.done() }
  })

  it('asks before building into a folder that syncs to a cloud drive', async () => {
    const t = setup({ A: { 'common/a.txt': 'A' }, B: { 'common/b.txt': 'B' } }, join('OneDrive - Home', 'Documents', 'Stellaris'))
    try {
      const r = await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { syncRoot: none })
      expect(r).toMatchObject({ ask: { synced: 'OneDrive', copyBytes: 0, bytes: 2 } })
      expect(existsSync(join(t.userDir, 'mod', 'App Merged (P)'))).toBe(false)
      expect(existsSync(join(t.userDir, 'mod', 'App Merged (P).writing'))).toBe(false)
      expect(built(await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { confirmed: true, syncRoot: none })).files).toBe(2)
      expect(syncedIn('C:\\Users\\x\\Documents\\Paradox Interactive\\Stellaris\\mod\\')).toBeUndefined()
      expect(syncedIn('D:/Dropbox/Games/Stellaris/mod/')).toBe('Dropbox')
    } finally { t.done() }
  })

  it('asks in a folder Syncthing syncs, names the ignore line, and no longer asks once .stignore has it', async () => {
    const t = setup({ A: { 'common/a.txt': 'A' }, B: { 'common/b.txt': 'B' } }, join('Documents', 'Paradox Interactive', 'Stellaris'))
    try {
      mkdirSync(join(t.root, 'Documents', '.stfolder-abc123'))
      // the real search, but only up to the test's own folder
      const inside = async (d: string) => { const r = await syncthingRoot(d); return r?.startsWith(t.root) ? r : undefined }
      const r = await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { syncRoot: inside })
      expect(r).toMatchObject({ ask: { synced: 'Syncthing', syncthing: { root: join(t.root, 'Documents'), ignore: 'App Merged*' } } })
      // as UGREEN's SyncSpace writes its filter rule: the name in the first line
      writeFileSync(join(t.root, 'Documents', '.stignore'), 'App Merged*\r\n*.tmp\r\n(?d).*\r\n')
      expect(built(await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { syncRoot: inside })).files).toBe(2)
    } finally { t.done() }
  })

  it('reads Syncthing ignore patterns as Syncthing does, as far as they matter for the merged mod', () => {
    const rel = 'Paradox Interactive/Stellaris/mod/App Merged (Stellaris Revitalized 27)'
    // the maintainer's .stignore of 2026-11-18 without the rule, then with it
    const theirs = '*.tmp\r\n*.temp\r\n~*.*\r\n@eadir\r\ndesktop.ini\r\n.DS_Store\r\nthumbs.db\r\n$Recycle.Bin\r\nProgram Files\r\nProgram Files (x86)\r\nProgramData\r\n#snapshot\r\n*.ug-tmp\r\n(?d).*\r\n'
    expect(stIgnores(theirs, rel)).toBe(false)
    expect(stIgnores('App Merged*\r\n' + theirs, rel)).toBe(true)
    expect(stIgnores('/Paradox Interactive/Stellaris/mod/App Merged*', rel)).toBe(true)
    expect(stIgnores('**/app merged*', rel)).toBe(true)
    expect(stIgnores('/Paradox Interactive', rel)).toBe(true)
    expect(stIgnores('/mod/App Merged*', rel)).toBe(false) // anchored at the root: not this folder
    expect(stIgnores('!App Merged*\nApp Merged*', rel)).toBe(false) // the first match decides
    expect(stIgnores('App Merge Patch*', rel)).toBe(false)
  })

  it('takes a file name a sync tool changed to its NFC form for the same file (Kasako\'s U+F995 → U+79CA)', async () => {
    const compat = `${String.fromCodePoint(0xf995)}FW_on_actions_DB.txt`
    const t = setup({ A: { 'common/a.txt': 'A' }, B: { [`common/on_actions/${compat}`]: 'K' } })
    try {
      const r = built(await buildMergedMod(t.list, t.userDir, 'P', () => undefined, { syncRoot: none }))
      const dir = join(t.userDir, 'mod', r.folder, 'common', 'on_actions')
      renameSync(join(dir, compat), join(dir, compat.normalize('NFC')))
      expect(compat.normalize('NFC').codePointAt(0)).toBe(0x79ca)
      expect(await checkMergedMod(t.list, join(t.userDir, 'mod', r.folder))).toEqual({ mods: [], changed: 0, missing: 0, extra: 0 })
    } finally { t.done() }
  })

  it('shortens the folder name so that no file gets a path the game cannot open', () => {
    const root = 'C:/Users/someone/Documents/Paradox Interactive/Stellaris/mod' // 60 characters
    expect(mergedFolderName('Short', root, 120)).toBe('App Merged (Short)')
    const long = mergedFolderName('A very long name of a playset that goes on and on and on', root, 150)
    expect(long.startsWith('App Merged (A very long name')).toBe(true)
    expect(root.length + 1 + long.length + 3 + 1 + 150).toBeLessThanOrEqual(259)
    expect(mergedFolderName('Anything', root, 180)).toBe('App Merged')
    expect(() => mergedFolderName('Anything', root, 195)).toThrow(/too long/)
  })
})

// The real thing, only when asked for: MERGE_PLAYSET = json { name, mods: [{ name, dir }] } in load order, MERGE_OUT = a
// folder to build into (as the Stellaris user folder; nothing of the player's is touched). Writes MERGE_OUT/result.json.
describe.skipIf(!process.env.MERGE_PLAYSET || !process.env.MERGE_OUT)('merged mod of a real playset', () => {
  it('builds, is what the game would read, and says so', async () => {
    const ps = JSON.parse(readFileSync(process.env.MERGE_PLAYSET!, 'utf8')) as { name: string; mods: { name: string; dir: string }[] }
    const userDir = process.env.MERGE_OUT!
    mkdirSync(join(userDir, 'mod'), { recursive: true })
    const mods = ps.mods.map((m, i) => ({ id: `test:${i}`, name: m.name, source: 'local', dir: m.dir, supportedVersion: 'v4.5.*', status: 'current', tags: [] }) as unknown as InstalledMod)
    const t0 = Date.now()
    const r = built(await buildMergedMod(mods, userDir, process.env.MERGE_NAME ?? 'Test', () => undefined, { confirmed: true, syncRoot: none }))
    const t1 = Date.now()
    const check = await checkMergedMod(mods, join(userDir, 'mod', r.folder))
    writeFileSync(join(userDir, 'result.json'), JSON.stringify({ ...r, buildMs: t1 - t0, checkMs: Date.now() - t1, check }, null, 1))
    expect(check).toEqual({ mods: [], changed: 0, missing: 0, extra: 0 })
  }, 600_000)
})
