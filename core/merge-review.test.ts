/**
 * Review of the merge patch (2026-11-20): scenarios in which the patch decided wrongly or did nothing where the mods'
 * intent is clear. Each one was found by reading the code or measured on the maintainer's playset, reproduced here and
 * then fixed. The rule behind all of them: the patch is never worse than the load order.
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { canonical, parse } from "./paradox.ts";
import { mergeObject } from "./merge.ts";
import { catalogRelations, indexMod, oldGameFromFingerprints, bagText, hashedBag, shortHash, planMergePatch, type PatchMod } from "./merge-patch.ts";
import type { OverrideRule } from "./loadorder.ts";

const RULES: OverrideRule[] = [
  { path: "common/buildings", objects: "lios", wholeFile: "replace", confidence: "high" },
  { path: "common/solar_system_initializers", objects: "fios", wholeFile: "replace", confidence: "high" },
  { path: "events", objects: "fios", wholeFile: "replace", confidence: "high" },
];
const one = (t: string) => parse(t).nodes[0];
const text = (t: string) => canonical(one(`x = { ${t} }`).value);

/** Temporary game and mod folders: files are { "common/buildings/a.txt": "…" }. */
function world<T>(run: (make: (name: string, files: Record<string, string>) => ReturnType<typeof indexMod>) => T): T {
  const root = mkdtempSync(join(tmpdir(), "mp-review-"));
  try {
    return run((name, files) => {
      for (const [rel, body] of Object.entries(files)) { mkdirSync(dirname(join(root, name, rel)), { recursive: true }); writeFileSync(join(root, name, rel), body); }
      mkdirSync(join(root, name), { recursive: true });
      return indexMod(join(root, name), RULES);
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const mod = (id: string, index: ReturnType<typeof indexMod>, isPatch = false): PatchMod => ({ id, label: id, isPatch, index });
const NAMES = (added: string[] = []) => ({ engine: new Set<string>(), removed: new Set<string>(), added: new Set(added) });

describe("repeated statements: who edited what", () => {
  const base = one(`x = { m = { f = 1 a = yes } m = { f = 2 b = yes } m = { f = 3 c = yes } }`);
  it("two mods that edit DIFFERENT entries are both applied (was: the winner's whole group, the other edit lost)", () => {
    const a = one(`x = { m = { f = 10 a = yes } m = { f = 2 b = yes } m = { f = 3 c = yes } }`);
    const w = one(`x = { m = { f = 1 a = yes } m = { f = 2 b = yes } m = { f = 30 c = yes } }`);
    const r = mergeObject(base, [a, w], 1);
    expect(canonical(r.node!.value)).toBe(text(`m = { f = 10 a = yes } m = { f = 2 b = yes } m = { f = 30 c = yes }`));
    expect(r.decided ?? []).toEqual([]);
  });
  it("an entry the winner deleted does not come back in another mod's edited form (was: kept, not even reported)", () => {
    const a = one(`x = { m = { f = 10 a = yes } m = { f = 2 b = yes } m = { f = 3 c = yes } }`); // edits the first entry
    const w = one(`x = { m = { f = 2 b = yes } m = { f = 3 c = yes } }`); // deletes it
    const r = mergeObject(base, [a, w], 1);
    expect(canonical(r.node!.value)).toBe(canonical(w.value));
    expect(r.decided).toEqual(["m (repeated)"]);
    // without a preferred version this is a contradiction
    expect(mergeObject(base, [a, w]).conflicts).toEqual(["m (repeated)"]);
  });
  it("the same entry edited two ways: the winner's edit, and nothing of the other mod's edits of that list", () => {
    const a = one(`x = { m = { f = 10 a = yes } m = { f = 2 b = yes } m = { f = 3 c = yes } m = { f = 4 d = yes } }`);
    const w = one(`x = { m = { f = 11 a = yes } m = { f = 2 b = yes } m = { f = 3 c = yes } }`);
    const r = mergeObject(base, [a, w], 1);
    expect(canonical(r.node!.value)).toBe(canonical(w.value));
  });
  it("an edited or inserted entry keeps its place (was: moved behind the last entry)", () => {
    const b0 = one(`x = { w = { base = 1 m = { factor = 2 a = yes } m = { factor = 3 b = yes } k = 1 } }`);
    // A puts an "add" before the factors and edits the first factor; B changes another value of the same block
    const a = one(`x = { w = { base = 1 m = { add = 5 } m = { factor = 4 a = yes } m = { factor = 3 b = yes } k = 1 } }`);
    const b = one(`x = { w = { base = 1 m = { factor = 2 a = yes } m = { factor = 3 b = yes } k = 2 } }`);
    expect(canonical(mergeObject(b0, [a, b], 1).node!.value)).toBe(text(`w = { base = 1 m = { add = 5 } m = { factor = 4 a = yes } m = { factor = 3 b = yes } k = 2 }`));
  });
  it("identical edits by two mods are one edit", () => {
    const a = one(`x = { m = { f = 10 a = yes } m = { f = 2 b = yes } m = { f = 3 c = yes } }`);
    expect(canonical(mergeObject(base, [a, a], 1).node!.value)).toBe(canonical(a.value));
  });
});

describe("a nested block is one unit once a mod loses a contradiction in it", () => {
  it("the loser's other changes in that block go with it; its changes elsewhere stay", () => {
    const base = one(`x = { cost = 1 potential = { owner = { is_ai = no } has_x = yes } weight = { factor = 1 } }`);
    // A and W contradict each other in potential/has_x; A also adds a condition there, and changes cost
    const a = one(`x = { cost = 5 potential = { owner = { is_ai = no } has_x = no has_y = yes } weight = { factor = 1 } }`);
    const w = one(`x = { cost = 1 potential = { owner = { is_ai = no } has_x = maybe } weight = { factor = 2 } }`);
    const r = mergeObject(base, [a, w], 1);
    // was: potential = { … has_x = maybe has_y = yes } – the winner's value with the loser's extra condition, a rule no mod wrote
    expect(canonical(r.node!.value)).toBe(text(`cost = 5 potential = { owner = { is_ai = no } has_x = maybe } weight = { factor = 2 }`));
    expect(r.decided).toEqual(["potential/has_x"]);
  });
  it("at the top of the object the fields are independent", () => {
    const base = one(`x = { cost = 1 size = 1 }`);
    const r = mergeObject(base, [one(`x = { cost = 2 size = 5 }`), one(`x = { cost = 3 size = 1 }`)], 1);
    expect(canonical(r.node!.value)).toBe(text(`cost = 3 size = 5`));
  });
});

describe("objects lost to a replaced file: only what was lost by accident", () => {
  it("a game object a mod's copy of the file leaves out stays out, also when another mod's copy still has it", () => {
    world((make) => {
      // the game had both systems in 4.0 already; Real Space's copy leaves sol_neighbor out on purpose; Undercoat ships
      // the same game file with a hook in it (measured: 10 such systems were put back "from Undercoat")
      const game = make("game", { "common/solar_system_initializers/sol.txt": "sol = { a = 1 }\nsol_neighbor = { a = 1 }\n" });
      const under = make("under", { "common/solar_system_initializers/sol.txt": "sol = { a = 1 }\nsol_neighbor = { a = 1 hook = yes }\n" });
      const real = make("real", { "common/solar_system_initializers/sol.txt": "sol = { a = 2 }\nalpha_centauri = { a = 1 }\n" });
      const rs = planMergePatch(game, [mod("under", under), mod("real", real)], { ...catalogRelations([]), names: NAMES() });
      expect(rs.filter((r) => r.outcome === "restored").map((r) => r.id)).toEqual([]);
    });
  });
  it("… unless something the game reads still refers to it – then it is put back, and what it refers to in turn", () => {
    world((make) => {
      // launch test 2026-11-20: Real Space takes the game's Sol neighbours out; Planetary Diversity's start system still
      // names them ("Invalid initializer") – a Sol start without neighbours
      const game = make("game", { "common/solar_system_initializers/sol.txt": "sol = { neighbor = { initializer = sol_neighbor } }\nsol_neighbor = { neighbor = { initializer = sol_far } }\nsol_far = { a = 1 }\nsol_unused = { a = 1 }\n" });
      const real = make("real", { "common/solar_system_initializers/sol.txt": "sol = { a = 2 }\nalpha_centauri = { a = 1 }\n" });
      const pd = make("pd", { "common/solar_system_initializers/!pd_sol.txt": "pd_sol = { neighbor = { initializer = sol_neighbor } } # sol_unused is only named in this comment\n" });
      const rs = planMergePatch(game, [mod("real", real), mod("pd", pd)], { ...catalogRelations([]), names: NAMES() });
      const restored = rs.filter((r) => r.outcome === "restored");
      expect(restored.map((r) => r.id).sort()).toEqual(["sol_far", "sol_neighbor"]);
      expect(restored.find((r) => r.id === "sol_neighbor")!.detail).toContain("pd still refers to it");
      // without the mod that uses them they stay out (the game's own file that named them is not read any more)
      expect(planMergePatch(game, [mod("real", real)], { ...catalogRelations([]), names: NAMES() }).filter((r) => r.outcome === "restored")).toEqual([]);
    });
  });
  it("nothing is put back into a file a mod emptied (a switch-off file)", () => {
    world((make) => {
      const game = make("game", { "common/buildings/00_b.txt": "old_b = { a = 1 }\nnew_b = { a = 1 }\n" });
      const other = make("other", { "common/buildings/00_b.txt": "old_b = { a = 1 }\nnew_b = { a = 1 }\nother_b = { a = 1 }\n" });
      const off = make("off", { "common/buildings/00_b.txt": "# switched off\n" });
      const rs = planMergePatch(game, [mod("other", other), mod("off", off)], { ...catalogRelations([]), names: NAMES(["common/buildings|new_b"]) });
      expect(rs.filter((r) => r.outcome === "restored").map((r) => r.id)).toEqual([]);
    });
  });
  it("a copy of an older game file still gets the game's new objects, a stripped-down copy does not", () => {
    world((make) => {
      const game = make("game", { "common/buildings/00_b.txt": "b1 = { a = 1 }\nb2 = { a = 1 }\nb3 = { a = 1 }\nb4 = { a = 1 }\nnew_b = { a = 1 }\n" });
      const oldCopy = make("old", { "common/buildings/00_b.txt": "b1 = { a = 2 }\nb2 = { a = 1 }\nb3 = { a = 1 }\nb4 = { a = 1 }\n" });
      const names = NAMES(["common/buildings|new_b"]);
      expect(planMergePatch(game, [mod("old", oldCopy)], { ...catalogRelations([]), names }).filter((r) => r.outcome === "restored").map((r) => r.id)).toEqual(["new_b"]);
      const stripped = make("stripped", { "common/buildings/00_b.txt": "b1 = { a = 2 }\n" });
      expect(planMergePatch(game, [mod("stripped", stripped)], { ...catalogRelations([]), names }).filter((r) => r.outcome === "restored")).toEqual([]);
    });
  });
  it("a file the game added since the older versions has no older state: measured against the game's own file (Undercoat on 4.6.2, 2026-12-12)", () => {
    world((make) => {
      // Undercoat copied 4.6.0's forceofwill_events.txt; 4.6.2 added events to it that the game's on_actions fire. Every
      // event of the file is new since 4.5.4, so "half of what the file held then" had nothing to measure: 38 objects stayed lost
      const game = make("game", { "events/will.txt": "namespace = will\ncountry_event = { id = will.1 a = 1 }\ncountry_event = { id = will.2 a = 1 }\ncountry_event = { id = will.3 a = 1 }\n" });
      const names = NAMES(["events|event:will.1", "events|event:will.2", "events|event:will.3"]);
      const copy = make("copy", { "events/will.txt": "namespace = will\ncountry_event = { id = will.1 a = 1 }\ncountry_event = { id = will.2 a = 2 }\n" });
      const ids = (m: ReturnType<typeof make>) => planMergePatch(game, [mod("m", m)], { ...catalogRelations([]), names }).filter((r) => r.outcome === "restored").map((r) => r.id);
      expect(ids(copy)).toEqual(["will.3"]);
      // a copy that keeps only a small part of the file is a deliberate cut, as before; so is an emptied file
      expect(ids(make("cut", { "events/will.txt": "namespace = will\ncountry_event = { id = will.1 a = 1 }\n" }))).toEqual([]);
      expect(ids(make("empty", { "events/will.txt": "# off\n" }))).toEqual([]);
    });
  });
  it("a mod that overrides another mod's own file knows it: nothing is put back; two files that only share a name are both kept", () => {
    world((make) => {
      const game = make("game", { "common/buildings/00_b.txt": "b1 = { a = 1 }\n" });
      const lv = make("lv", { "common/buildings/lv_b.txt": "lv_one = { a = 1 }\nlv_two = { a = 1 }\n" });
      const mld = make("mld", { "common/buildings/lv_b.txt": "lv_one = { a = 2 }\n" }); // its own copy of LV's file, without lv_two
      expect(planMergePatch(game, [mod("lv", lv), mod("mld", mld)], { ...catalogRelations([]), names: NAMES() }).filter((r) => r.outcome === "restored")).toEqual([]);
      const x = make("x", { "common/buildings/my_buildings.txt": "x_one = { a = 1 }\n" });
      const y = make("y", { "common/buildings/my_buildings.txt": "y_one = { a = 1 }\n" });
      expect(planMergePatch(game, [mod("x", x), mod("y", y)], { ...catalogRelations([]), names: NAMES() }).filter((r) => r.outcome === "restored").map((r) => r.id)).toEqual(["x_one"]);
    });
  });
});

describe("definitions that are not in effect", () => {
  it("a definition that never wins, even with its mod alone, is no change (a default read before the game's own file)", () => {
    world((make) => {
      // measured: BPVR's 000_… file is read before the game's 00_… file (lios: the game's wins); merged with another
      // mod's change it put a value into the game that no playset ever had
      const game = make("game", { "common/buildings/00_b.txt": "b = { limit = 1 cost = 1 }\n" });
      const bpv = make("bpv", { "common/buildings/000_default.txt": "b = { limit = 9 cost = 1 }\n" });
      const pt = make("pt", { "common/buildings/pt.txt": "b = { limit = 1 cost = 2 }\n" });
      const rs = planMergePatch(game, [mod("bpv", bpv), mod("pt", pt)], catalogRelations([]));
      expect(rs.find((r) => r.id === "b")).toBeUndefined();
    });
  });
  it("one mod's change that an unchanged copy read later hides is put back", () => {
    world((make) => {
      // measured: Better Performance ships vanilla objects unchanged in files read last; Gigastructures' and Undercoat's
      // changes to them are lost in the game – there is nothing to combine, only to give back
      const game = make("game", { "common/buildings/00_b.txt": "b = { cost = 1 }\nc = { cost = 1 }\n" });
      const giga = make("giga", { "common/buildings/giga.txt": "b = { cost = 5 }\n" });
      const perf = make("perf", { "common/buildings/zz_perf.txt": "b = { cost = 1 }\nc = { cost = 9 }\n" });
      const rs = planMergePatch(game, [mod("giga", giga), mod("perf", perf)], catalogRelations([]));
      const b = rs.find((r) => r.id === "b")!;
      expect(b.outcome).toBe("restored");
      expect(canonical(b.node!.value)).toBe("{cost=5}");
      expect(rs.find((r) => r.id === "c")).toBeUndefined(); // perf's own change is in effect anyway
      // the other way round (the changer is read last) there is nothing to do
      expect(planMergePatch(game, [mod("perf", perf), mod("giga", make("giga2", { "common/buildings/zzz.txt": "b = { cost = 5 }\n" }))], catalogRelations([])).find((r) => r.id === "b")).toBeUndefined();
    });
  });
});

describe("a compatibility patch that is not what the game uses", () => {
  it("is combined with the mod that wins by load order; the mods it patches do not take part again", () => {
    world((make) => {
      // measured: Ancient Empire's ~~~ file is read after the MLD + Vassals Expanded patch – 16 agreement terms were
      // "left to the patch" although the game never used the patch's version
      const game = make("game", { "common/buildings/00_b.txt": "b = { list = { a b } m = 1 n = 1 }\n" });
      const mld = make("mld", { "common/buildings/00_b.txt": "b = { list = { a b lewd } m = 1 n = 1 }\n" });
      const patch = make("patch", { "common/buildings/00_b.txt": "b = { list = { a b lewd ve } m = 1 n = 1 }\n" });
      const ae = make("ae", { "common/buildings/~~~_ae.txt": "b = { list = { a b } m = 2 n = 1 }\n" });
      const rel = catalogRelations([{ id: "patch", relations: [{ type: "patches", target: "mld" }] }]);
      const mods = [mod("mld", mld), mod("patch", patch, true), mod("ae", ae)];
      const b = planMergePatch(game, mods, rel).find((r) => r.id === "b")!;
      expect(b.winner).toBe("ae");
      expect(b.outcome).toBe("merged");
      expect(canonical(b.node!.value)).toBe("{list={a b lewd ve} m=2 n=1}");
      // where the patch itself is what the game uses, its objects are left alone as before
      const mld2 = make("mld2", { "common/buildings/m_mld.txt": "b = { list = { a b lewd } m = 1 n = 1 }\n" });
      const patch2 = make("patch2", { "common/buildings/zzz_patch.txt": "b = { list = { a b lewd ve } m = 1 n = 1 }\n" });
      const ae2 = make("ae2", { "common/buildings/ae.txt": "b = { list = { a b } m = 2 n = 1 }\n" });
      const won = planMergePatch(game, [mod("ae", ae2), mod("mld", mld2), mod("patch", patch2, true)], rel).find((r) => r.id === "b")!;
      expect(won.winner).toBe("patch");
      expect(won.outcome).toBe("left to patch");
    });
  });
});

describe("the fallback ladder", () => {
  it("leaves out two mods when each of them breaks a check (was: held back, every other change lost too)", () => {
    world((make) => {
      // measured: six districts – Undercoat drops planet_modifier, BPVR drops zone_slots, the winner keeps both; the
      // changes of Lustful Void, Plentiful Traditions and Planetary Diversity were held back with them
      const game = make("game", { "common/buildings/00_b.txt": "b = { one = 1 two = 2 cost = 1 size = 1 }\n" });
      const u = make("u", { "common/buildings/a_u.txt": "b = { two = 2 cost = 1 size = 1 }\n" });
      const v = make("v", { "common/buildings/b_v.txt": "b = { one = 1 cost = 1 size = 1 }\n" });
      const lv = make("lv", { "common/buildings/c_lv.txt": "b = { one = 1 two = 2 cost = 7 size = 1 }\n" });
      const w = make("w", { "common/buildings/z_w.txt": "b = { one = 1 two = 2 cost = 1 size = 3 }\n" });
      const b = planMergePatch(game, [mod("u", u), mod("v", v), mod("lv", lv), mod("w", w)], catalogRelations([])).find((r) => r.id === "b")!;
      expect(b.outcome).toBe("merged");
      expect(canonical(b.node!.value)).toBe("{one=1 two=2 cost=7 size=3}");
      expect(b.without).toEqual(["u", "v"]);
    });
  });
});

describe("an unchanged copy of an older game version that wins by load order", () => {
  it("does not hold a merge back with statements the game has dropped since", () => {
    world((make) => {
      const game = make("game", { "common/buildings/00_b.txt": "b = { cost = 1 size = 1 new_field = yes }\n" });
      const oldB = one("b = { cost = 1 size = 1 gone_field = yes }");
      const old = oldGameFromFingerprints({ "common/buildings|b": { h: shortHash(canonical(oldB.value)), b: bagText(hashedBag(canonical(oldB.value))) } });
      const a = make("a", { "common/buildings/a.txt": "b = { cost = 2 size = 1 new_field = yes }\n" });
      const c = make("c", { "common/buildings/c.txt": "b = { cost = 1 size = 4 new_field = yes }\n" });
      const stale = make("stale", { "common/buildings/zz.txt": "b = { cost = 1 size = 1 gone_field = yes }\n" }); // the 4.0 object, untouched
      const b = planMergePatch(game, [mod("a", a), mod("c", c), mod("stale", stale)], catalogRelations([]), old).find((r) => r.id === "b")!;
      expect(b.outcome).toBe("merged");
      expect(canonical(b.node!.value)).toBe("{cost=2 size=4 new_field=yes}");
    });
  });
});
