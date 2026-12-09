/**
 * Reads a Stellaris mod descriptor (`descriptor.mod` inside the mod, or the `<name>.mod` registry file in
 * Documents/Paradox Interactive/Stellaris/mod). The format is a flat subset of Paradox script:
 *   name="Lustful Void"  supported_version="v4.5.*"  tags={ "Gameplay" "Species" }  # comment
 */
export interface Descriptor {
  name?: string;
  version?: string;
  supportedVersion?: string;
  tags: string[];
  /** Names of mods this one says it needs (by descriptor name, not id). */
  dependencies: string[];
  /** Registry files only: where the mod folder (path) or zip (archive) is. */
  path?: string;
  archive?: string;
  remoteFileId?: string;
  picture?: string;
}

export function parseDescriptor(text: string): Descriptor {
  const values: Record<string, string | string[]> = {};
  const src = text.replace(/^﻿/, "").replace(/#[^\n"]*$/gm, "");
  const re = /([A-Za-z_][\w]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|\{([^}]*)\}|([^\s{}"]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const [, key, quoted, block, bare] = m;
    values[key] = block !== undefined ? [...block.matchAll(/"([^"]*)"/g)].map((x) => x[1]) : (quoted ?? bare);
  }
  const str = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : undefined);
  const list = (k: string) => (Array.isArray(values[k]) ? (values[k] as string[]) : []);
  return {
    name: str("name"),
    version: str("version"),
    supportedVersion: str("supported_version"),
    tags: list("tags"),
    dependencies: list("dependencies"),
    path: str("path")?.replace(/\\/g, "/"),
    archive: str("archive")?.replace(/\\/g, "/"),
    remoteFileId: str("remote_file_id"),
    picture: str("picture"),
  };
}
