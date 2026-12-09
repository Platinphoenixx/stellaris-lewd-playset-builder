import { describe, expect, it } from 'vitest'
import { folderRisks, risksKey } from './folders'

describe('folderRisks (OneDrive and non-Latin paths, 2026-11-25)', () => {
  it("finds the player's case: Documents in OneDrive with a Cyrillic name", () => {
    const risks = folderRisks({ userDir: 'C:\\Users\\R\\OneDrive\\Документы\\Paradox Interactive\\Stellaris', workshopDir: 'C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\281990' })
    expect(risks).toEqual([
      { kind: 'synced', folder: 'userDir', path: 'C:\\Users\\R\\OneDrive\\Документы\\Paradox Interactive\\Stellaris', service: 'OneDrive' },
      { kind: 'non-ascii', folder: 'userDir', path: 'C:\\Users\\R\\OneDrive\\Документы\\Paradox Interactive\\Stellaris' }
    ])
  })
  it('knows business OneDrive folders and other services, and nothing in plain folders', () => {
    expect(folderRisks({ userDir: 'C:/Users/R/OneDrive - Contoso/Documents/Paradox Interactive/Stellaris' })[0]).toMatchObject({ kind: 'synced', service: 'OneDrive' })
    expect(folderRisks({ workshopDir: 'D:/Dropbox/SteamLibrary/steamapps/workshop/content/281990' })[0]).toMatchObject({ kind: 'synced', folder: 'workshopDir', service: 'Dropbox' })
    expect(folderRisks({ userDir: 'C:\\Users\\R\\Documents\\Paradox Interactive\\Stellaris', gameDir: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stellaris' })).toEqual([])
    // a folder that only starts with the word is no cloud folder
    expect(folderRisks({ userDir: 'C:/Users/R/OneDriveless/Paradox Interactive/Stellaris' })).toEqual([])
    expect(folderRisks({ userDir: 'C:/Users/R/Dropbox (Contoso)/Paradox Interactive/Stellaris' })[0]).toMatchObject({ service: 'Dropbox' })
    expect(folderRisks({ userDir: 'C:/Users/R/Documents/Paradox Interactive/Stellaris' })).toEqual([])
  })
  it('gives a key that changes with the folders', () => {
    const a = risksKey(folderRisks({ userDir: 'C:/Users/R/OneDrive/Documents/Paradox Interactive/Stellaris' }))
    expect(a).not.toBe(risksKey(folderRisks({ userDir: 'C:/Users/S/OneDrive/Documents/Paradox Interactive/Stellaris' })))
    expect(risksKey([])).toBe('')
  })
})
