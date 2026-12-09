import type { GameInfo } from './api'

/**
 * Folders the game's files are in that are known to cause trouble (2026-11-25; a player's Documents folder was
 * "OneDrive/Документы" and the game loaded none of the app's mods):
 * - `synced`: in a cloud-synced folder (OneDrive above all – Windows moves Documents there when its backup is on). The sync
 *   client locks files while it uploads them, can keep files online only (Files On-Demand), uploads every mod, merged mod
 *   and save, and renames files to another Unicode form – mods fail to load, playsets and saves get out of step.
 * - `non-ascii`: a path with other than plain ASCII characters. The game does not load a mod registered with such an
 *   absolute path. The app's own registry files are relative since 0.4.8 (install.ts registryPath), so for the user folder
 *   this concerns only mods registered by hand or by other tools; Workshop items are always registered with their
 *   absolute path, so a Steam library in such a folder concerns every Workshop mod.
 */
export interface FolderRisk {
  kind: 'synced' | 'non-ascii'
  folder: 'userDir' | 'workshopDir' | 'gameDir'
  path: string
  /** synced: the service named in the path (OneDrive, Dropbox, …) */
  service?: string
}

/** The cloud service whose folder a path is in (by the folder's name: "OneDrive", "OneDrive - Company", Dropbox, …). */
export const syncedIn = (dir: string): string | undefined =>
  /[\\/](OneDrive|Dropbox|Google Drive|iCloudDrive|iCloud Drive)(?:\s*[-(][^\\/]*)?[\\/]/i.exec(dir)?.[1]

const nonAscii = (p: string) => /[^\x00-\x7f]/.test(p)

export function folderRisks(game: Pick<GameInfo, 'userDir' | 'workshopDir' | 'gameDir'>): FolderRisk[] {
  const out: FolderRisk[] = []
  for (const folder of ['userDir', 'workshopDir', 'gameDir'] as const) {
    const path = game[folder]
    if (!path) continue
    const service = syncedIn(path + '/')
    if (service) out.push({ kind: 'synced', folder, path, service })
    if (nonAscii(path)) out.push({ kind: 'non-ascii', folder, path })
  }
  return out
}

/** A key for "the player has seen these" – the warning comes back when the folders change. */
export const risksKey = (risks: FolderRisk[]) => risks.map((r) => `${r.kind}:${r.folder}:${r.path}`).join('|')
