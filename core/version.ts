/**
 * Game versions and a mod's declared `supported_version`.
 *
 * The Paradox launcher compares only major.minor: `launcher-settings.json` has
 * `"modsCompatibilityVersion": "4.5"` for game 4.5.4, and a mod declaring "v4.5.1", "4.5.*", "v4.*" or "*"
 * counts as made for it. Any part with a "*" (also typos like "4.**.*") is a wildcard.
 */
export interface GameVersion {
  /** e.g. "4.5.4" */
  raw: string;
  /** major.minor the launcher checks mods against, e.g. "4.5" */
  compat: string;
  /** e.g. "Cygnus" */
  codename?: string;
}

/** "newer": declared for a later game than the one checked against (a mod already updated for the next version). */
export type DeclaredStatus = "current" | "outdated" | "newer" | "no-version";

/** From the game folder's launcher-settings.json. */
export function gameVersionFromLauncherSettings(json: { rawVersion?: string; version?: string; modsCompatibilityVersion?: string }): GameVersion {
  const raw = (json.rawVersion ?? json.version?.match(/v?(\d+(?:\.\d+)+)/)?.[1] ?? "").replace(/^v/i, "");
  const compat = json.modsCompatibilityVersion ?? raw.split(".").slice(0, 2).join(".");
  // two words too ("Corona Borealis v4.6.1 (25d2)")
  const codename = json.version?.match(/^([A-Za-z][A-Za-z ]*?)\s+v\d/)?.[1];
  return { raw, compat, codename };
}

export function declaredStatus(supportedVersion: string | undefined, game: Pick<GameVersion, "compat">): DeclaredStatus {
  if (!supportedVersion?.trim()) return "no-version";
  const spec = supportedVersion.trim().replace(/^v/i, "").split(".");
  const want = game.compat.split(".");
  for (let i = 0; i < want.length; i++) {
    const part = spec[i];
    if (part === undefined || part === "" || part.includes("*")) return "current";
    if (part !== want[i]) return (parseInt(part, 10) || 0) > (parseInt(want[i], 10) || 0) ? "newer" : "outdated";
  }
  return "current";
}

/** "v4.4.*" -> "4.4", "3.14.159265" -> "3.14", "*" -> undefined: the major.minor a mod was made for. */
export function declaredCompat(supportedVersion: string | undefined): string | undefined {
  const parts = supportedVersion?.trim().replace(/^v/i, "").split(".") ?? [];
  if (!parts[0] || parts[0].includes("*")) return undefined;
  return parts[1] && !parts[1].includes("*") ? `${parts[0]}.${parts[1]}` : parts[0];
}

/** Compares two game versions ("4.5.4" against "4.6.0", "v" and missing parts allowed): < 0 when a is older, > 0 when newer. */
export function compareGameVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((x) => parseInt(x, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/**
 * How far the installed game is ahead of the version the catalog is checked against: "minor" (4.5.4 → 4.6.0: a new
 * game version, mods break), "patch" (4.5.4 → 4.5.5), or undefined (the same or older).
 */
export function gameAhead(installed: string | undefined, target: string): "minor" | "patch" | undefined {
  if (!installed || compareGameVersions(installed, target) <= 0) return undefined;
  const mm = (v: string) => v.replace(/^v/i, "").split(".").slice(0, 2).join(".");
  return compareGameVersions(mm(installed), mm(target)) > 0 ? "minor" : "patch";
}
