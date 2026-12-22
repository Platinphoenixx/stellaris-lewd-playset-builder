import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { parseDescriptor, type Descriptor } from '@core/descriptor'

/**
 * A descriptor or registry file (.mod) of the player's mods. One that cannot be read never stops the app: a player had a
 * FOLDER whose name ends in ".mod" in the way (LoversLab, 2026-12-21: "EISDIR: illegal operation on a directory, read") –
 * the whole scan failed, so the app found no game, no mods and offered no folder choice. `why`: for the player, when there
 * is something of that name that cannot be used.
 */
export async function readModFile(file: string): Promise<{ text?: string; why?: string }> {
  if (!existsSync(file)) return {}
  try {
    if ((await stat(file)).isDirectory()) return { why: 'it is a folder, not a file' }
    return { text: await readFile(file, 'utf8') }
  } catch (e) {
    return { why: `it could not be read (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})` }
  }
}

export async function readDescriptor(file: string): Promise<Descriptor | undefined> {
  const { text } = await readModFile(file)
  return text === undefined ? undefined : parseDescriptor(text)
}
