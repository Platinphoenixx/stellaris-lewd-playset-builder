import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical, parse } from "./paradox.ts";
import { bagText, catalogRelations, checkMerged, deadAlone, dedupe, hashedBag, indexMod, isPlaceholder, oldGameFromFingerprints, planMergePatch, shortHash, switchesOff, writeMergePatch } from "./merge-patch.ts";
import type { OverrideRule } from "./loadorder.ts";

const RULES: OverrideRule[] = [{ path: "common/traits", objects: "lios", wholeFile: "replace", confidence: "high" }];

function folder(root: string, name: string, text: string) {
  const dir = join(root, name);
  mkdirSync(join(dir, "common", "traits"), { recursive: true });
  writeFileSync(join(dir, "common", "traits", `${name === "game" ? "00_traits" : name}.txt`), text); // the game names its files 00_…
  return dir;
}

describe("merge patch", () => {
  it("combines changes, offers contradictions, takes a choice, and treats an unchanged old copy as no change", () => {
    const root = mkdtempSync(join(tmpdir(), "mp-"));
    try {
      const game = indexMod(folder(root, "game", "trait_a = { cost = 1 opinion = 5 }\ntrait_b = { cost = 2 }\ntrait_c = { cost = 3 x = 1 }\n"), RULES);
      // A and B change different keys of trait_a (combinable) and the same key of trait_b differently (a contradiction);
      // B carries trait_c exactly as the old game had it
      const a = indexMod(folder(root, "a", "trait_a = { cost = 4 opinion = 5 }\ntrait_b = { cost = 7 }\ntrait_c = { cost = 9 x = 1 }\n"), RULES);
      const b = indexMod(folder(root, "b", "trait_a = { cost = 1 opinion = 8 }\ntrait_b = { cost = 8 }\ntrait_c = { cost = 3 x = 0 old = yes }\n"), RULES);
      const oldTraitC = parse("trait_c = { cost = 3 x = 0 old = yes }").nodes[0];
      const old = oldGameFromFingerprints({ "common/traits|trait_c": { h: shortHash(canonical(oldTraitC.value)), b: bagText(hashedBag(canonical(oldTraitC.value))) } });
      const mods = [{ id: "A", label: "Mod A", isPatch: false, index: a }, { id: "B", label: "Mod B", isPatch: false, index: b }];
      const opts = catalogRelations([]);
      const r = planMergePatch(game, mods, opts, old);
      const by = (id: string) => r.find((x) => x.id === id)!;
      expect(by("trait_a").outcome).toBe("merged");
      expect(canonical(by("trait_a").node!.value)).toBe("{cost=4 opinion=8}");
      // A and B contradict each other in trait_b: decided for the load order's winner (B) – the game's choice anyway
      expect(by("trait_b").outcome).toBe("already the result");
      expect(by("trait_b").winner).toBe("B");
      expect(by("trait_b").detail).toContain("Mod B's version is kept");
      // only A really changes trait_c – but B's unchanged copy of the old game's object is read later, so the game does not
      // use A's change: it is put back (review 2026-11-20)
      expect(by("trait_c").outcome).toBe("restored");
      expect(canonical(by("trait_c").node!.value)).toBe("{cost=9 x=1}");

      const chosen = planMergePatch(game, mods, { ...opts, choices: { "common/traits|trait_b": "A" } }, old);
      expect(chosen.find((x) => x.id === "trait_b")!.outcome).toBe("chosen");
      const files = writeMergePatch(chosen, [game, a, b], "test");
      expect(files.files.map((f) => f.path)).toEqual(["common/traits/~~~_app_merge_patch.txt"]);
      expect(files.reparsed).toBe(3);
      expect(files.parseErrors).toBe(0);
      expect(files.files[0].text).toContain("cost = 7");

      // the rules: a reference to something no file defines, a key that must stay single, a mixed effect block
      const node = (t: string) => parse(t).nodes[0];
      const names = { engine: new Set(["has_trait", "add_resource", "energy"]), removed: new Set(["old_thing_gone"]) };
      const known = { names: new Set(["trait_a"]), keys: new Set(["cost", "potential", "on_gain", "has_trait", "add_resource", "energy"]) };
      const g = node("x = { cost = 1 potential = { has_trait = trait_a } on_gain = { add_resource = { energy = 1 } } }");
      expect(checkMerged(node("x = { cost = 1 potential = { has_trait = acot_missing_trait } }"), g, g, [], known, names).join(" ")).toContain("acot_missing_trait");
      expect(checkMerged(node("x = { cost = 1 potential = { has_trait = old_thing_gone } }"), g, g, [], known, names).join(" ")).toContain("old_thing_gone");
      const v1 = node("x = { on_gain = { add_resource = { energy = 1 } add_resource = { energy = 2 } } }");
      const v2 = node("x = { on_gain = { add_resource = { energy = 3 } add_resource = { energy = 1 } } }");
      const mixed = node("x = { on_gain = { add_resource = { energy = 3 } add_resource = { energy = 1 } add_resource = { energy = 2 } } }");
      expect(checkMerged(mixed, g, v2, [v1, v2], known, names).join()).toContain("order-sensitive");
      // planets with effects keep a version's order (rule 4): the one that creates the country must stay first
      const s0 = node("s = { planet = { init_effect = { create_country = { } } } planet = { init_effect = { create_fleet = { } } } }");
      const s1 = node("s = { planet = { init_effect = { create_country = { } } } planet = { size = 5 init_effect = { create_fleet = { } } } }");
      const swapped = node("s = { planet = { size = 5 init_effect = { create_fleet = { } } } planet = { init_effect = { create_country = { } } } }");
      expect(checkMerged(swapped, s0, s1, [s1], known, names).join()).toContain("order of blocks");
      expect(checkMerged(s1, s0, s1, [s1], known, names).join()).not.toContain("order of blocks");
      const twice = node("x = { potential = { has_trait = trait_a has_trait = trait_a } }");
      expect(canonical(dedupe(twice, g).value)).toBe("{potential={has_trait=trait_a}}");

      // outside blocks of conditions a repeated statement is meant and stays (two orbit steps, two buildings)
      const steps = node("s = { change_orbit = 45 change_orbit = 45 init_effect = { add_building = b add_building = b } }");
      expect(canonical(dedupe(steps, g).value)).toBe(canonical(steps.value));
      // statements that repeat in a solar system are positions: a merge that moves an orbit step is refused
      const i0 = node("s = { planet = { class = a } change_orbit = 30 planet = { class = b } }");
      const i1 = node("s = { planet = { class = a } change_orbit = 30 planet = { class = c } change_orbit = 40 planet = { class = d } }");
      const moved = node("s = { planet = { class = a } change_orbit = 30 change_orbit = 40 planet = { class = c } planet = { class = d } }");
      expect(checkMerged(moved, i0, i1, [i1], known, names, "common/solar_system_initializers").join()).toContain("order of blocks");
      expect(checkMerged(i1, i0, i1, [i1], known, names, "common/solar_system_initializers")).toEqual([]);
      // a scripted effect runs from top to bottom: a mix of two versions is refused, one version is fine
      const e0 = node("fx = { create_country = { } set_owner = last_created_country }");
      const e1 = node("fx = { create_country = { } set_owner = last_created_country add_x = 1 }");
      const e2 = node("fx = { add_y = 1 create_country = { } set_owner = last_created_country }");
      const eMix = node("fx = { create_country = { } set_owner = last_created_country add_x = 1 add_y = 1 }");
      expect(checkMerged(eMix, e0, e2, [e1, e2], known, names, "common/scripted_effects").join()).toContain("runs in order");
      expect(checkMerged(e2, e0, e2, [e1, e2], known, names, "common/scripted_effects")).toEqual([]);

      // two mods that clash in at least clashLimit objects are kept apart: nothing of theirs is mixed
      const clashed = planMergePatch(game, mods, { ...opts, clashLimit: 1 }, old);
      expect(clashed.find((x) => x.id === "trait_a")!.outcome).toBe("left to load order");
      expect(clashed.find((x) => x.id === "trait_a")!.detail).toContain("probably alternatives");

      // a patch mod among the changers: left to the patch
      const patched = planMergePatch(game, [mods[0], { ...mods[1], isPatch: true }], opts, old);
      expect(patched.every((x) => x.outcome === "left to patch")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("sanity check 2026-11-17", () => {
  const file = (root: string, mod: string, name: string, text: string) => {
    const dir = join(root, mod, "common", "traits");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), text);
    return join(root, mod);
  };
  const mod = (id: string, index: ReturnType<typeof indexMod>) => ({ id, label: id, isPatch: false, index });
  it("never takes away what the load order's winner changed", () => {
    const root = mkdtempSync(join(tmpdir(), "mp-"));
    try {
      // the winner (B, loaded last) changes the effect; A changes it too. An effect block is never a mix, so the merge
      // only passes without one of them – and then it must stay with the load order, not become A's version
      const game = indexMod(file(root, "game", "00_traits.txt", "t = { cost = 1 on_gain = { add_a = 1 } }\n"), RULES);
      const a = indexMod(file(root, "a", "a.txt", "t = { cost = 1 on_gain = { add_a = 1 add_b = 1 } }\n"), RULES);
      const b = indexMod(file(root, "b", "b.txt", "t = { cost = 1 on_gain = { add_c = 1 add_a = 1 } }\n"), RULES);
      const r = planMergePatch(game, [mod("A", a), mod("B", b)], catalogRelations([]))[0];
      expect(r.winner).toBe("B");
      expect(r.node).toBeUndefined();
      expect(["held back by a check", "conflict", "left to load order", "already the result"]).toContain(r.outcome);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it("knows the winner when a mod replaces the game's file, and leaves ids alone that are not one object", () => {
    const root = mkdtempSync(join(tmpdir(), "mp-"));
    try {
      const game = indexMod(file(root, "game", "00_traits.txt", "t = { cost = 1 x = 1 }\nlink = { a = 1 }\n"), RULES);
      // A replaces the game's file (same path) and changes t; B changes t in a file read before it ("0…" < "00_…")
      const a = indexMod(file(root, "a", "00_traits.txt", "t = { cost = 2 x = 1 }\nlink = { a = 2 }\nlink = { b = 2 }\n"), RULES);
      const b = indexMod(file(root, "b", "0.txt", "t = { cost = 1 x = 5 }\nlink = { a = 3 }\n"), RULES);
      const rs = planMergePatch(game, [mod("A", a), mod("B", b)], catalogRelations([]));
      // the game's own file is replaced by A's: A's version is what the game uses (read last), not the game's. B's
      // definition is read before the game's file and never wins, not even with B alone: it is no change (review 2026-11-20)
      expect(rs.find((x) => x.id === "t")).toBeUndefined();
      expect(deadAlone(b, b.defs.get("common/traits|t")!, game.defs.get("common/traits|t")!)).toBe(true);
      expect(deadAlone(a, a.defs.get("common/traits|t")!, game.defs.get("common/traits|t")!)).toBe(false);
      // "link" is there twice in A: entries of a list, not one object – not merged, not even listed
      expect(rs.some((x) => x.id === "link")).toBe(false);
      expect(a.multi.has("common/traits|link")).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("objects lost to a replaced file (2026-11-18)", () => {
  const RULES2: OverrideRule[] = [{ path: "common/agreement_terms", objects: "lios", wholeFile: "replace", confidence: "high" }];
  const put = (root: string, mod: string, name: string, text: string) => { const d = join(root, mod, "common", "agreement_terms"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, name), text); return join(root, mod); };
  it("puts back a mod's own objects and the game's new ones that a later mod's copy of the file lacks", () => {
    const root = mkdtempSync(join(tmpdir(), "mp-"));
    try {
      const game = indexMod(put(root, "game", "00_agreement_terms.txt", "old_term = { a = 1 }\nnew_term = { a = 2 }\n"), RULES2);
      const ve = indexMod(put(root, "ve", "00_agreement_terms.txt", "old_term = { a = 1 }\nve_term = { b = 1 }\n"), RULES2);
      const mld = indexMod(put(root, "mld", "00_agreement_terms.txt", "old_term = { a = 1 }\nmld_term = { c = 1 }\n"), RULES2);
      const mods = [{ id: "VE", label: "VE", isPatch: false, index: ve }, { id: "MLD", label: "MLD", isPatch: false, index: mld }];
      const names = { engine: new Set<string>(), removed: new Set<string>(), added: new Set(["common/agreement_terms|new_term"]) };
      const rs = planMergePatch(game, mods, { ...catalogRelations([]), names });
      const restored = rs.filter((r) => r.outcome === "restored").map((r) => r.id).sort();
      // VE's own term (its file is replaced by MLD's) and the game's new term come back; old_term is read from MLD's copy
      expect(restored).toEqual(["new_term", "ve_term"]);
      // a patch made for VE that replaces its file on purpose: VE's term stays out
      const meant = planMergePatch(game, [mods[0], { ...mods[1], isPatch: true }], { ...catalogRelations([]), names });
      expect(meant.filter((r) => r.outcome === "restored").map((r) => r.id)).toEqual(["new_term"]);
      const files = writeMergePatch(rs, [game, ve, mld], "t");
      expect(files.files[0].text).toContain("ve_term");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("placeholders and switch-offs (2026-11-20)", () => {
  const one = (t: string) => parse(t).nodes[0];
  const waystation = one(`waystation_megastructure = { entity = "" construction_entity = x portrait = y build_type = outside_gravity_well starbase = s construction_blocks_and_blocked_by = self_type potential = { is_nomadic = yes } }`);
  it("a stub that leaves out most of the object is a placeholder (Gigastructures' dummy waystation)", () => {
    expect(isPlaceholder(one(`waystation_megastructure = { entity = "" }`), waystation)).toBe(true);
    expect(isPlaceholder(one(`waystation_megastructure = { entity = "" construction_entity = x portrait = y build_type = outside_gravity_well starbase = s construction_blocks_and_blocked_by = self_type potential = { is_nomadic = yes } ai_weight = { factor = 2 } }`), waystation)).toBe(false);
    expect(isPlaceholder(one(`waystation_megastructure = { entity = "" construction_entity = x portrait = y build_type = outside_gravity_well starbase = s }`), waystation)).toBe(false);
  });
  it("a dummy read first does not take part in a merge – the waystation keeps its rules", () => {
    const root = mkdtempSync(join(tmpdir(), "mp-stub-"));
    try {
      const R: OverrideRule[] = [{ path: "common/megastructures", objects: "lios", wholeFile: "replace", confidence: "high" }];
      const game = indexMod(folder(root, "game", ""), R);
      mkdirSync(join(root, "game/common/megastructures"), { recursive: true });
      writeFileSync(join(root, "game/common/megastructures/30_nomad_waystation.txt"), `waystation_megastructure = { entity = "" construction_entity = x portrait = y build_type = outside_gravity_well starbase = s construction_blocks_and_blocked_by = self_type ai_weight = { factor = 1 } }`);
      const g = indexMod(join(root, "game"), R);
      const giga = join(root, "giga/common/megastructures"); mkdirSync(giga, { recursive: true });
      writeFileSync(join(giga, "000_a_dummy.txt"), `waystation_megastructure = { entity = "" }`);
      const under = join(root, "under/common/megastructures"); mkdirSync(under, { recursive: true });
      writeFileSync(join(under, "30_nomad_waystation.txt"), `waystation_megastructure = { entity = "" construction_entity = x portrait = y build_type = outside_gravity_well starbase = s construction_blocks_and_blocked_by = self_type ai_weight = { factor = 2 } }`);
      const mods = [{ id: "giga", label: "Giga", isPatch: false, index: indexMod(join(root, "giga"), R) }, { id: "under", label: "Undercoat", isPatch: false, index: indexMod(join(root, "under"), R) }];
      const res = planMergePatch(g, mods, { meant: new Set(), related: new Set() });
      expect(res.find((r) => r.key === "common/megastructures|waystation_megastructure")).toBeUndefined();
      void game;
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it("a version that switches the object off is never merged", () => {
    const base = one(`country_event = { id = leader.1 title = t desc = d option = { name = a } }`);
    expect(switchesOff(one(`country_event = { id = leader.1 hide_window = yes trigger = { always = no } }`), base)).toBe(true);
    expect(switchesOff(one(`country_event = { id = leader.1 title = t2 desc = d option = { name = a } }`), base)).toBe(false);
  });
});

describe("never worse than the load order (2026-11-20)", () => {
  const one = (t: string) => parse(t).nodes[0];
  it("a merge that drops a statement the load order's winner has is a problem", () => {
    const base = one(`x = { a = 1 b = { c = 1 } d = 1 }`);
    const winner = one(`x = { a = 2 b = { c = 1 } d = 1 }`);
    expect(checkMerged(one(`x = { a = 2 d = 1 }`), base, winner, [winner], undefined).join(" ")).toContain("drops b");
    expect(checkMerged(one(`x = { a = 2 b = { c = 1 } d = 1 e = 1 }`), base, winner, [winner], undefined)).toEqual([]);
  });
  it("also what the winner added itself", () => {
    const base = one(`x = { a = 1 }`);
    const winner = one(`x = { a = 1 extra = yes }`);
    expect(checkMerged(one(`x = { a = 2 }`), base, winner, [winner], undefined).join(" ")).toContain("drops extra");
  });
});
