import { describe, expect, it } from 'vitest'
import { currentChoice, fileGroup, pickFile } from './llfile'

const f = (name: string, size?: string) => ({ name, size, url: `https://example.test/${encodeURIComponent(name)}` })

describe('pickFile', () => {
  const page = [f('Lustful Void 0.8.0.2 (4.5+).zip'), f('Lustful Void 0.7.7 (3.12+).7z'), f('LV Base Game Overwrites 0.8.0.2 (4.5+).zip'), f('LV Lewd Rooms.zip')]
  it('takes the file the catalog names', () => {
    expect(pickFile(page, 'Lustful Void 0.8.0.2 (4.5+).zip')).toMatchObject({ file: page[0], exact: true })
    expect(pickFile(page, 'lustful void 0.8.0.2 (4.5+).ZIP'.toLowerCase())).toMatchObject({ file: page[0], exact: true })
  })
  it('never takes an older version silently when the named file is gone', () => {
    // the author uploaded 0.8.0.3: two versions of "Lustful Void" are on the page – the player chooses
    const now = [f('Lustful Void 0.8.0.3 (4.5+).zip'), ...page.slice(1)]
    const r = pickFile(now, 'Lustful Void 0.8.0.2 (4.5+).zip')
    expect(r.file).toBeUndefined()
    expect(r.choose?.map((x) => x.name)).toEqual(['Lustful Void 0.8.0.3 (4.5+).zip', 'Lustful Void 0.7.7 (3.12+).7z'])
  })
  it('takes the only other version of the same file, and says it is not the catalog\'s', () => {
    const now = [f('LV Base Game Overwrites 0.8.0.3 (4.5+).zip'), f('LV Lewd Rooms.zip')]
    expect(pickFile(now, 'LV Base Game Overwrites 0.8.0.2 (4.5+).zip')).toMatchObject({ file: now[0], exact: false })
  })
  it('does not mistake another file of the page for the mod', () => {
    // a fix posted in the thread is not on the page: nothing of the page is taken for it
    const mld = [f("Mango's Lewd Diplomacy 1.3.4.zip")]
    expect(pickFile(mld, 'MLD and Vassals Expanded hot fix.rar')).toEqual({ exact: false })
    expect(pickFile(page, 'Lustful Void Lewd Advisor.zip')).toEqual({ exact: false })
  })
  it('tells files with the very same name apart by size and date', () => {
    const twice = [f('Mod.zip', '1 MB / May 1'), f('Mod.zip', '2 MB / June 2')]
    expect(pickFile(twice, 'Mod.zip', '2 MB /  June 2').file).toBe(twice[1])
  })
  it('groups versions of one file', () => {
    expect(fileGroup('Calcifires Portrait Pack v4.4.zip')).toBe(fileGroup('Calcifires Portrait Pack v4.5.zip'))
    expect(fileGroup('Calcifires Portrait Pack v4.4.zip')).not.toBe(fileGroup('Calcifires Portrait Pack DIRECTORS CUT v4.4.zip'))
    expect(fileGroup('Monster.7z.001')).toBe(fileGroup('Monster.7z.002'))
  })
})

describe('currentChoice', () => {
  const vf = { file: 'VF Standard 3.6.0.zip', alternatives: [{ file: 'VF Non-Replacer 3.6.0.zip' }], extras: [{ file: 'VF Hyper-Size 2.0.1.zip' }] }
  it('takes a variant chosen before a new upload to its new version', () => {
    expect(currentChoice(vf, { file: 'VF Non-Replacer 3.5.0.zip' })).toEqual({ file: 'VF Non-Replacer 3.6.0.zip' })
  })
  it('keeps a current choice and moves extras along', () => {
    expect(currentChoice(vf, { file: 'VF Non-Replacer 3.6.0.zip', extras: ['VF Hyper-Size 2.0.0.zip'] })).toEqual({ file: 'VF Non-Replacer 3.6.0.zip', extras: ['VF Hyper-Size 2.0.1.zip'] })
  })
  it('drops a choice of the main file or of a file that is gone', () => {
    expect(currentChoice(vf, { file: 'VF Standard 3.5.0.zip' })).toEqual({})
    expect(currentChoice(vf, { file: 'Something else.zip', extras: ['Old extra.zip'] })).toEqual({})
  })
  it('leaves a choice alone when the catalog has no download for the mod', () => {
    expect(currentChoice(undefined, { file: 'X 1.0.zip' })).toEqual({ file: 'X 1.0.zip' })
  })
})
