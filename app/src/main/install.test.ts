import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDescriptor } from '@core/descriptor'
import { extractArchive, unsafe7zEntry, installArchive, registryPath, repairRegistryPaths, isArchiveFile, sevenZip } from './install'

const tar = join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe')

describe('installArchive', () => {
  it('installs the mod folder of a LoversLab-style archive (<name>.mod + <name>/) and never overwrites an old copy', async () => {
    const work = mkdtempSync(join(tmpdir(), 'stlpb-test-'))
    try {
      // an archive like most LoversLab downloads: "My Mod.mod" next to "My Mod/" with common/ inside
      const src = join(work, 'src')
      mkdirSync(join(src, 'My Mod', 'common', 'traits'), { recursive: true })
      writeFileSync(join(src, 'My Mod', 'common', 'traits', 'x.txt'), 'trait_x = { }\n')
      writeFileSync(join(src, 'My Mod.mod'), 'name="My Mod"\nversion="1.2"\nsupported_version="v4.5.*"\npath="mod/My Mod"\n')
      mkdirSync(join(src, 'A Folder.mod')) // a folder with a registry file's name (2026-12-21: EISDIR)
      const archive = join(work, 'my-mod.zip')
      execFileSync(existsSync(tar) ? tar : 'tar', ['-a', '-cf', archive, '-C', src, 'A Folder.mod', 'My Mod', 'My Mod.mod'])
      const user = join(work, 'user')
      mkdirSync(join(user, 'mod', 'My Mod'), { recursive: true }) // the player's old copy

      const r = await installArchive(archive, user)
      expect(r.map((x) => x.folder)).toEqual(['My Mod (1.2)'])
      expect(readdirSync(join(user, 'mod', 'My Mod'))).toEqual([]) // old copy untouched
      const reg = parseDescriptor(readFileSync(join(user, 'mod', 'My Mod (1.2).mod'), 'utf8'))
      expect(reg).toMatchObject({ name: 'My Mod (1.2)', version: '1.2', supportedVersion: 'v4.5.*' })
      // relative to the user folder (2026-11-25: an absolute path with "Документы" in it was not loaded by the game)
      expect(reg.path).toBe('mod/My Mod (1.2)')
      expect(existsSync(join(user, 'mod', 'My Mod (1.2)', 'common', 'traits', 'x.txt'))).toBe(true)
      expect(existsSync(join(user, 'mod', 'My Mod (1.2)', 'descriptor.mod'))).toBe(true)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  it('installs a mod whose files sit at the archive top, an archive inside an archive and a bare language folder', async () => {
    const work = mkdtempSync(join(tmpdir(), 'stlpb-test-'))
    const make = (name: string, files: Record<string, string>) => {
      const src = join(work, `src-${name}`)
      for (const [p, t] of Object.entries(files)) { mkdirSync(join(src, p, '..'), { recursive: true }); writeFileSync(join(src, p), t) }
      const archive = join(work, name)
      execFileSync(existsSync(tar) ? tar : 'tar', ['-a', '-cf', archive, '-C', src, ...readdirSync(src)])
      return archive
    }
    try {
      const user = join(work, 'user')
      mkdirSync(join(user, 'mod'), { recursive: true })
      const top = make('fix.zip', { 'common/on_actions/x.txt': 'on_game_start = { }\n' })
      expect((await installArchive(top, user)).map((x) => x.folder)).toEqual(['fix'])
      const inner = make('inner.zip', { 'Inner Mod/events/e.txt': 'namespace = x\n' })
      mkdirSync(join(work, 'src-outer'))
      writeFileSync(join(work, 'src-outer', 'inner.zip'), readFileSync(inner))
      const outer = join(work, 'outer.zip')
      execFileSync(existsSync(tar) ? tar : 'tar', ['-a', '-cf', outer, '-C', join(work, 'src-outer'), 'inner.zip'])
      expect((await installArchive(outer, user)).map((x) => x.folder)).toEqual(['Inner Mod'])
      const tr = make('russian.zip', { 'russian/mod_l_russian.yml': 'l_russian:\n KEY:0 "x"\n' })
      const r = await installArchive(tr, user)
      expect(r.map((x) => x.folder)).toEqual(['russian'])
      expect(existsSync(join(user, 'mod', 'russian', 'localisation', 'russian', 'mod_l_russian.yml'))).toBe(true)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  // the real downloads of 2026-11-16 (git-ignored, only on the maintainer's PC)
  const archives = join(__dirname, '../../../curator/work/ll-downloads/archives')
  it.skipIf(!existsSync(archives))('finds the mod folders of the real LoversLab archives', async () => {
    const user = mkdtempSync(join(tmpdir(), 'stlpb-real-'))
    try {
      const found: Record<string, string[]> = {}
      for (const f of readdirSync(archives).filter((x) => !x.includes('Modesty and Bio-Metallic'))) found[f] = (await installArchive(join(archives, f), user)).map((x) => x.folder)
      expect(Object.values(found).every((x) => x.length >= 1)).toBe(true)
      expect(found['LL-8719__Lustful Void 0.8.0.2 (4.5+).zip']).toEqual(['Lustful Void'])
      console.log(Object.entries(found).map(([a, f]) => `${a} → ${f.join(', ')}`).join('\n'))
    } finally {
      rmSync(user, { recursive: true, force: true })
    }
  }, 600_000)
})

describe('registry paths (a non-ASCII Documents folder, 2026-11-25)', () => {
  it('names a folder in the mod folder relative to the user folder, anything else absolute', () => {
    const root = join('C:', 'Users', 'R', 'OneDrive', 'Документы', 'Paradox Interactive', 'Stellaris', 'mod')
    expect(registryPath(root, join(root, 'Lustful Void (0.8.0.2)'))).toBe('mod/Lustful Void (0.8.0.2)')
    expect(registryPath(root, 'D:/Mods/Other')).toBe('D:/Mods/Other')
  })
  it("makes the app's own registry files with a non-ASCII absolute path relative, and leaves every other one alone", async () => {
    const user = mkdtempSync(join(tmpdir(), 'stlpb-Документы-'))
    try {
      const mod = join(user, 'mod')
      for (const f of ['Lustful Void (0.8.0.2)', 'App Merge Patch (X)', 'Someone Else']) mkdirSync(join(mod, f), { recursive: true })
      writeFileSync(join(mod, 'App Merge Patch (X)', 'app-merge-patch.json'), '{}')
      const abs = (f: string) => join(mod, f).replace(/\\/g, '/')
      writeFileSync(join(mod, 'Lustful Void (0.8.0.2).mod'), `version="0.8.0.2"\nname="Lustful Void (0.8.0.2)"\nsupported_version="v4.5.*"\npath="${abs('Lustful Void (0.8.0.2)')}"\n`)
      writeFileSync(join(mod, 'App Merge Patch (X).mod'), `name="App Merge Patch (X)"\r\npath="${abs('App Merge Patch (X)')}"\r\n`)
      writeFileSync(join(mod, 'Someone Else.mod'), `name="Someone Else"\npath="${abs('Someone Else')}"\n`)
      writeFileSync(join(mod, 'Old.mod'), 'name="Old"\npath="mod/Lustful Void"\n')
      const changed = await repairRegistryPaths(user, new Set(['local:lustful void (0.8.0.2)']))
      expect(changed.sort()).toEqual(['App Merge Patch (X).mod', 'Lustful Void (0.8.0.2).mod'])
      expect(readFileSync(join(mod, 'Lustful Void (0.8.0.2).mod'), 'utf8')).toBe('version="0.8.0.2"\nname="Lustful Void (0.8.0.2)"\nsupported_version="v4.5.*"\npath="mod/Lustful Void (0.8.0.2)"\n')
      expect(readFileSync(join(mod, 'App Merge Patch (X).mod'), 'utf8')).toBe('name="App Merge Patch (X)"\r\npath="mod/App Merge Patch (X)"\r\n')
      // not the app's: left as it is; the old relative one too; a second run changes nothing
      expect(parseDescriptor(readFileSync(join(mod, 'Someone Else.mod'), 'utf8')).path).toBe(abs('Someone Else'))
      expect(readFileSync(join(mod, 'Old.mod'), 'utf8')).toBe('name="Old"\npath="mod/Lustful Void"\n')
      expect(await repairRegistryPaths(user, new Set(['local:lustful void (0.8.0.2)']))).toEqual([])
    } finally { rmSync(user, { recursive: true, force: true }) }
  })
})

describe('archives without an extension (2026-12-05)', () => {
  it('recognises a joined split archive ("….001" parts) by its first bytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'arch-'))
    const seven = join(dir, 'Monster-Girl-H-Galaxy'), text = join(dir, 'notes')
    writeFileSync(seven, Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]))
    writeFileSync(text, 'hello there')
    expect(await isArchiveFile(seven)).toBe(true)
    expect(await isArchiveFile(text)).toBe(false)
    expect(await isArchiveFile(join(dir, 'x.zip'))).toBe(true) // by its name, not opened
  })
})

describe('.7z when tar.exe cannot read it (Windows 10: "LZMA codec is unsupported", 2026-12-09)', () => {
  const exe = sevenZip()
  it.runIf(!!exe)('unpacks it with the shipped 7zr.exe instead', async () => {
    const work = mkdtempSync(join(tmpdir(), 'stlpb-test-'))
    const root = process.env.SystemRoot
    try {
      const src = join(work, 'src')
      mkdirSync(join(src, 'Family Oriented', 'common'), { recursive: true })
      writeFileSync(join(src, 'Family Oriented', 'common', 'x.txt'), 'x = { }\n')
      writeFileSync(join(src, 'Family Oriented.mod'), 'name="Family Oriented 1.1"\npath="mod/Family Oriented"\n')
      const archive = join(work, 'Family Oriented 1.1.7z')
      execFileSync(exe!, ['a', '-t7z', '-m0=LZMA', archive, join(src, '*')])
      // a Windows without a usable tar.exe: SystemRoot points at an empty folder, so the tar on the PATH (or none) is
      // tried and fails on a .7z
      process.env.SystemRoot = join(work, 'no-windows')
      const out = join(work, 'out')
      mkdirSync(out)
      expect(await extractArchive(archive, out)).toEqual([])
      expect(readFileSync(join(out, 'Family Oriented', 'common', 'x.txt'), 'utf8')).toBe('x = { }\n')
      expect(existsSync(join(out, 'Family Oriented.mod'))).toBe(true)
    } finally {
      process.env.SystemRoot = root
      rmSync(work, { recursive: true, force: true })
    }
  })
  it('refuses an entry that climbs out of the folder or is absolute (7-Zip will not write one, so a listing)', () => {
    const head = 'Path = C:\\x\\a.7z\nType = 7z\n\n----------\n'
    expect(unsafe7zEntry(head + 'Path = Mod\\common\\x.txt\nSize = 1\n\nPath = Mod.mod\n')).toBeUndefined()
    expect(unsafe7zEntry(head + 'Path = Mod\\x.txt\n\nPath = ..\\..\\evil.txt\n')).toBe('..\\..\\evil.txt')
    expect(unsafe7zEntry(head + 'Path = C:\\Windows\\evil.dll\n')).toBe('C:\\Windows\\evil.dll')
    expect(unsafe7zEntry(head + 'Path = /etc/evil\n')).toBe('/etc/evil')
  })
})
