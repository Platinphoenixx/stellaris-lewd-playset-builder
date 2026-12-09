import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lostTexts } from "./lost-texts.ts";

function world<T>(run: (make: (name: string, files: Record<string, string>) => { label: string; dir: string }) => T): T {
  const root = mkdtempSync(join(tmpdir(), "lost-texts-"));
  try {
    return run((name, files) => {
      mkdirSync(join(root, name), { recursive: true });
      for (const [rel, body] of Object.entries(files)) { mkdirSync(dirname(join(root, name, rel)), { recursive: true }); writeFileSync(join(root, name, rel), body); }
      return { label: name, dir: join(root, name) };
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const yml = (language: string, lines: Record<string, string>) => `﻿${language}:\n${Object.entries(lines).map(([k, v]) => ` ${k}:0 "${v}"`).join("\n")}\n`;

describe("texts lost to a replaced localisation file (2026-11-20)", () => {
  it("puts back the game's texts a mod's file of the same name leaves out (Family Oriented's scripted_loc_l_english.yml)", () => {
    world((make) => {
      const game = make("game", {
        "localisation/english/scripted_loc_l_english.yml": yml("l_english", { getscientistplural_normal: "scientists", getengineer_normal: "engineer" }),
        "localisation/english/other_l_english.yml": yml("l_english", { some_key: "text" }),
        "localisation/german/scripted_loc_l_german.yml": yml("l_german", { getscientistplural_normal: "Wissenschaftler" }),
      });
      // the mod's own texts under the game's file name; another mod happens to define one of the lost keys again
      const fo = make("fo", { "localisation/english/scripted_loc_l_english.yml": yml("l_english", { fo_child: "child" }) });
      const other = make("other", { "localisation/english/other_mod_l_english.yml": yml("l_english", { getengineer_normal: "engineer (mod)" }) });
      const lost = lostTexts([game, fo, other]);
      expect(lost.length).toBe(1);
      expect(lost[0].language).toBe("l_english");
      expect(lost[0].path).toBe("localisation/english/app_merge_patch_restored_l_english.yml");
      expect(lost[0].keys).toBe(1);
      expect(lost[0].text).toBe(`﻿l_english:\n getscientistplural_normal:0 "scientists"\n`);
      expect(lost[0].from).toEqual([{ file: "localisation/english/scripted_loc_l_english.yml", of: "game", replacedBy: "fo", keys: 1 }]);
    });
  });
  it("finds nothing where the copy that is read has every key, and compares paths without case", () => {
    world((make) => {
      const game = make("game", { "localisation/english/dip_l_english.yml": yml("l_english", { a: "A", b: "B" }) });
      const full = make("full", { "localisation/English/DIP_l_english.yml": yml("l_english", { a: "A lewd", b: "B lewd" }) });
      expect(lostTexts([game, full])).toEqual([]);
      const old = make("old", { "localisation/English/DIP_l_english.yml": yml("l_english", { a: "A lewd" }) });
      expect(lostTexts([game, old])[0].text).toContain(` b:0 "B"`);
    });
  });
  it("also a mod's own texts that another mod's file of the same name leaves out – from the last copy that has them", () => {
    world((make) => {
      const game = make("game", { "localisation/english/x_l_english.yml": yml("l_english", { k: "game" }) });
      const a = make("a", { "localisation/english/x_l_english.yml": yml("l_english", { k: "from a", a_only: "a" }) });
      const b = make("b", { "localisation/english/x_l_english.yml": yml("l_english", { other: "b" }) });
      const lost = lostTexts([game, a, b])[0];
      expect(lost.text).toContain(` k:0 "from a"`);
      expect(lost.text).toContain(` a_only:0 "a"`);
      expect(lost.keys).toBe(2);
    });
  });
});
