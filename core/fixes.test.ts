import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { fixText, gameRejectsNameListBom, NAME_LIST_BOM, playsetRepairs, playsetRules } from "./fixes.ts";

describe("repairs of renamed game names", () => {
  it("applies only the 1:1 renames, in references, and leaves the rest alone", () => {
    const src = [
      "x = {",
      "\tpotential = { has_utopia = yes has_not_humanoids = yes my_has_utopia = yes }",
      "\tcost = @shield_l_t7_upkeep_energy",
      "\tany_system_colony = { exists = owner }",
      "\thas_district = district_generator_uncapped",
      "\tcreate_pop = { species = root size = 2 }",
      "\tcreate_pop = { species = root ethos = owner }",
      "\tmodifier = { planet_max_branch_office_buildings_add = 1 planet_max_buildings_add = 1 }",
      "}",
    ].join("\n");
    const { text, applied } = fixText(src, "common/buildings/x.txt");
    // DLC now base game: has_utopia = yes is always true, has_not_humanoids = yes always false; my_has_utopia is another name
    expect(text).toContain("potential = { always = yes always = no my_has_utopia = yes }");
    expect(text).toContain("@defense_l_t7_upkeep_energy");
    expect(text).toContain("any_system_planet_colony = {");
    expect(text).toContain("has_district = district_generator\n");
    expect(text).toContain("create_pop_group = { species = root size = 2 }");
    expect(text).toContain("create_pop = { species = root ethos = owner }"); // a country as ethos: create_pop_group cannot take it
    expect(text).toContain("branch_office_target_max_buildings_add = 1 planet_max_buildings_add = 1"); // removed without a 1:1 successor
    expect(applied).toEqual({ "dlc-into-base": 2, "defense-upkeep-variables": 1, "system-colony-iterators": 1, "uncapped-districts": 1, "create-pop-group": 1, "holding-building-slots": 1 });
    // a file that defines the old upkeep variables keeps them (renaming collides with the game's own @defense_*)
    expect(fixText("@shield_s_t1_upkeep_energy = 2\nx = { cost = @shield_s_t1_upkeep_energy }", "common/scripted_variables/x.txt").applied).toEqual({})
    // definitions of the old district types are not renamed (that would replace the game's own district)
    expect(fixText("district_generator_uncapped = { }", "common/districts/x.txt").text).toBe("district_generator_uncapped = { }");
  });
});

describe("sanity check 2026-11-17", () => {
  it("renames district references, not picture names", () => {
    expect(fixText("x = { has_district = district_farming_uncapped }", "common/buildings/x.txt").text).toBe("x = { has_district = district_farming }");
    const icon = 'x = { icon = "gfx/interface/icons/districts/district_farming_uncapped.dds" }';
    expect(fixText(icon, "common/buildings/x.txt").text).toBe(icon);
    expect(fixText("spriteType = { name = district_farming_uncapped }", "interface/x.gfx").applied).toEqual({});
  });
});

describe("name lists with a BOM (4.6)", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "fix-bom-"));
  const put = (root: string, rel: string, data: Buffer | string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), data); };
  const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
  it("takes the BOM off a mod's name list only when the game's own name lists have none", () => {
    const game46 = tmp(), game45 = tmp(), mod = tmp();
    put(game46, "common/name_lists/HUMAN1.txt", "HUMAN1 = { }");
    put(game45, "common/name_lists/HUMAN1.txt", Buffer.concat([BOM, Buffer.from("HUMAN1 = { }")]));
    put(mod, "common/name_lists/LV1.txt", Buffer.concat([BOM, Buffer.from("LV1 = { randomized = yes }")]));
    put(mod, "common/name_lists/plain.txt", "PLAIN = { }");
    // not UTF-8 after the BOM: more than the BOM is wrong, so the file is left alone
    put(mod, "common/name_lists/latin1.txt", Buffer.concat([BOM, Buffer.from([0x58, 0x20, 0x3d, 0x20, 0xe9])]));
    // a localisation file keeps its BOM (the game needs it there)
    put(mod, "common/buildings/b.txt", Buffer.concat([BOM, Buffer.from("b = { }")]));
    expect(gameRejectsNameListBom(game46)).toBe(true);
    expect(gameRejectsNameListBom(game45)).toBe(false);
    const fixed = playsetRepairs([mod], playsetRules([mod], game46))[0];
    expect(fixed.map((f) => f.path)).toEqual(["common/name_lists/LV1.txt"]);
    expect(fixed[0].text).toBe("LV1 = { randomized = yes }");
    expect(fixed[0].applied).toEqual({ [NAME_LIST_BOM]: 1 });
    // on 4.5 (the game's name lists have a BOM) nothing changes
    expect(playsetRepairs([mod], playsetRules([mod], game45))[0]).toEqual([]);
    // only the playset's owner of the path is repaired: a later mod's copy at the same path wins
    const later = tmp();
    put(later, "common/name_lists/LV1.txt", "LV1 = { }");
    const both = playsetRepairs([mod, later], playsetRules([mod, later], game46));
    expect(both[0]).toEqual([]);
    expect(both[1]).toEqual([]);
  });
});

describe("4.6 renames", () => {
  it("renames governor modifiers, zone building keys, the Megacorp trigger and the war on action", () => {
    const zone = "zone_x = {\n\tinclude = { building_a }\n\texclude = { building_b }\n\tpotential = { include = yes }\n\t# include = { c }\n\tname = \"include = x\"\n}\n";
    const z = fixText(zone, "common/zones/x.txt");
    expect(z.text).toBe("zone_x = {\n\tincluded_buildings = { building_a }\n\texcluded_buildings = { building_b }\n\tpotential = { include = yes }\n\t# include = { c }\n\tname = \"include = x\"\n}\n");
    expect(z.applied["zone-buildings"]).toBe(2);
    // only in zones
    expect(fixText(zone, "common/buildings/x.txt").applied["zone-buildings"]).toBeUndefined();
    const sm = fixText("skill_lv_matron_planet_governor = { custom_tooltip = skill_lv_matron_planet_governor_tt }\nskill_official_background_planet_governor = { }", "common/static_modifiers/x.txt");
    expect(sm.text).toBe("skill_lv_matron_colony_governor = { custom_tooltip = skill_lv_matron_planet_governor_tt }\nskill_official_background_colony_governor = { }");
    expect(fixText("potential = { has_megacorp = yes has_not_megacorp = yes }", "common/civics/x.txt").text).toBe("potential = { has_megacorp_dlc = yes has_not_megacorp_dlc = yes }");
    // a mod that defines the old trigger itself keeps it
    expect(fixText("has_megacorp = { host_has_dlc = \"Megacorp\" }", "common/scripted_triggers/x.txt").applied).toEqual({});
    expect(fixText("on_entering_war = { events = { x.1 } }", "common/on_actions/x.txt").text).toBe("on_war_entered = { events = { x.1 } }");
  });
  it("applies them only for a game that has the new names", () => {
    const at = (v: string) => fileURLToPath(new URL(`../Stellaris-Spielversionen/Stellaris ${v}`, import.meta.url));
    const game45 = at("4.5.4"), game46 = at("4.6");
    if (!existsSync(game46) || !existsSync(game45)) return;
    const ids = (g: string) => playsetRules([], g).map((r) => r.id);
    for (const id of ["governor-skill-modifiers", "zone-buildings", "megacorp-trigger", "war-entered-on-action", NAME_LIST_BOM]) {
      expect(ids(game46)).toContain(id);
      expect(ids(game45)).not.toContain(id);
    }
    expect(playsetRules([]).map((r) => r.id)).not.toContain("zone-buildings");
  });
});
