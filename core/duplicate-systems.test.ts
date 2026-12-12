import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cutDuplicateSystems, topLevelBlocks } from "./duplicate-systems.ts";
import { canonical, definitions, parse } from "./paradox.ts";

const DIR = "common/solar_system_initializers";
function world<T>(run: (make: (name: string, files: Record<string, string>) => { label: string; dir: string }) => T): T {
  const root = mkdtempSync(join(tmpdir(), "dup-sys-"));
  try {
    return run((name, files) => {
      for (const [rel, body] of Object.entries(files)) { mkdirSync(dirname(join(root, name, DIR, rel)), { recursive: true }); writeFileSync(join(root, name, DIR, rel), body); }
      return { label: name, dir: join(root, name) };
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const ids = (t: string) => definitions(parse(t).nodes).map((d) => d.id);

describe("top-level blocks", () => {
  it("finds blocks with their exact span, past comments, strings and variables", () => {
    const src = `@x = 5\n# a = { not this }\none = { n = "a } b" # }\n b = { c = 1 } }\n"two" = { a = @x }\nloose = 3\nthree={a=1}`;
    const b = topLevelBlocks(src);
    expect(b.map((x) => x.id)).toEqual(["one", "two", "three"]);
    expect(src.slice(b[0].start, b[0].end)).toBe(`one = { n = "a } b" # }\n b = { c = 1 } }`);
    expect(src.slice(b[2].start, b[2].end)).toBe("three={a=1}");
  });
});

describe("solar systems defined twice (since 4.6 a duplicate costs the rest of its file)", () => {
  it("the patch's merged system wins; the original file comes without it and keeps everything else", () => {
    world((make) => {
      const game = make("game", { "relics.txt": "relic_1 = { a = 1 }\n" });
      const real = make("real", { "relics.txt": "@d = 5\nrelic_1 = { a = 1 }\nzro = { a = @d }\nrelic_4 = { a = 2 }\nrubricator = { a = 3 }\n" });
      const out = cutDuplicateSystems([game, real], [{ path: `${DIR}/!!!_app_merge_patch.txt`, text: "zro = { a = 9 }\n" }]);
      expect(out.map((f) => [f.path, f.from, f.cut])).toEqual([[`${DIR}/relics.txt`, "real", ["zro"]]]);
      expect(ids(out[0].text).filter((x) => !x.startsWith("@"))).toEqual(["relic_1", "relic_4", "rubricator"]);
      expect(out[0].text).toContain("@d = 5");
      expect(parse(out[0].text).errors).toEqual([]);
    });
  });
  it("a mod that defines a game system again in a file read earlier: the game's file comes without it (Gigastructures)", () => {
    world((make) => {
      const game = make("game", { "utopia.txt": "﻿dyson = { a = 1 }\nring = { a = 1 }\n" });
      const giga = make("giga", { "giga.txt": "dyson = { a = 2 }\n" });
      const out = cutDuplicateSystems([game, giga], []);
      expect(out.map((f) => [f.path, f.cut])).toEqual([[`${DIR}/utopia.txt`, ["dyson"]]]);
      expect(canonical(parse(out[0].text).nodes)).toBe(canonical(parse("ring = { a = 1 }").nodes));
    });
  });
  it("starts from the patch's repaired copy of a file; a replaced file does not count; a system twice in one file is cut once", () => {
    world((make) => {
      const game = make("game", { "a.txt": "one = { a = 1 }\n", "b.txt": "one = { a = 1 }\ntwo = { a = 1 }\n" });
      const mod = make("mod", { "b.txt": "two = { a = 1 }\ntwo = { a = 2 }\nthree = { a = 1 }\n" });
      // the game's own b.txt repeats "one", but the mod's b.txt is the one that is read
      const out = cutDuplicateSystems([game, mod], [{ path: `${DIR}/b.txt`, text: "two = { a = 1 fixed = yes }\ntwo = { a = 2 }\nthree = { a = 1 }\n" }]);
      expect(out).toHaveLength(1);
      expect(out[0].cut).toEqual(["two"]);
      expect(out[0].text).toContain("fixed = yes");
      expect(ids(out[0].text)).toEqual(["two", "three"]);
    });
  });
  it("nothing to do without duplicates", () => {
    world((make) => expect(cutDuplicateSystems([make("game", { "a.txt": "one = { }\n" }), make("m", { "c.txt": "two = { }\n" })], [])).toEqual([]));
  });
});
