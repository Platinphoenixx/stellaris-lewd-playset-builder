import { describe, expect, it } from "vitest";
import { canonical, childKeys, definitions, localisationKeys, parse, scalar, serialize } from "./paradox";

describe("parse", () => {
  it("reads keys, operators, strings, blocks and bare lists", () => {
    const { nodes, errors } = parse(`﻿# comment
trait_robust = {
	cost = 1  # inline comment
	name = "Robust \\"one\\""
	allowed_archetypes = { BIOLOGICAL LITHOID }
	modifier = { pop_happiness >= 0.1 }
	potential = { NOT = { has_trait = trait_frail } num_pops != 3 x ?= y }
}
@var = 5`);
    expect(errors).toEqual([]);
    expect(nodes.map((n) => n.key)).toEqual(["trait_robust", "@var"]);
    const body = nodes[0].value as any[];
    expect(scalar(body, "cost")).toBe("1");
    expect(scalar(body, "name")).toBe('Robust \\"one\\"'); // escapes stay as written
    expect((body[2].value as any[]).map((n: any) => n.value)).toEqual(["BIOLOGICAL", "LITHOID"]);
    expect(body[3].value[0]).toMatchObject({ key: "pop_happiness", op: ">=", value: "0.1" });
    const pot = body[4].value as any[];
    expect(pot.map((n: any) => n.op)).toEqual(["=", "!=", "?="]);
  });

  it("keeps going after broken braces and reports them", () => {
    const { nodes, errors } = parse(`a = { b = 1 }\n}\nc = { d = 2`);
    expect(nodes.map((n) => n.key)).toEqual(["a", "c"]);
    expect(errors.map((e) => e.message)).toEqual(["unmatched '}'", "1 unclosed '{' at end of file"]);
  });

  it("treats inline-script parameters as words", () => {
    const { nodes, errors } = parse(`t = { [[MAX] value = $MAX$ ] }`);
    expect(errors).toEqual([]);
    expect(canonical(nodes[0].value)).toBe("{[[MAX] value=$MAX$ ]}");
  });

  it("canonical text ignores formatting", () => {
    const a = parse("x = {\n  a = 1\n  b = { c }\n}").nodes[0].value;
    const b = parse("x={a=1 b={c}} # same").nodes[0].value;
    expect(canonical(a)).toBe(canonical(b));
    expect(childKeys(a)).toEqual(["a", "b"]);
  });
});

describe("definitions", () => {
  it("identifies events by id and skips namespaces", () => {
    const { nodes } = parse(`namespace = lv\ncountry_event = { id = lv.1 }\nplanet_event = { id = lv.2 }\nmy_trigger = { always = yes }`);
    expect(definitions(nodes).map((d) => d.id)).toEqual(["event:lv.1", "event:lv.2", "my_trigger"]);
  });
  it("names wrapped entries by their inner key or name", () => {
    const { nodes } = parse(`event = { id = x.1 }\nspecial_project = { key = A }\nspecial_project = { key = B }\ndefined_text = { name = T }\nfoo = { name = n1 }\nfoo = { name = n2 }\nbar = { name = n3 }\nbar = { other = 1 }`);
    // known wrappers always, other repeated keys only when every block is named
    expect(definitions(nodes).map((d) => d.id)).toEqual(["event:x.1", "A", "B", "T", "n1", "n2", "bar", "bar"]);
    // keys made by an inline script: named by the call
    const gen = parse(`utility_component_template = { inline_script = { script = x KEY = A } }\nutility_component_template = { inline_script = { script = x KEY = B } }`);
    expect(definitions(gen.nodes).map((d) => d.id)).toEqual(["utility_component_template:{script=x KEY=A}", "utility_component_template:{script=x KEY=B}"]);
  });
});

describe("localisationKeys", () => {
  it("reads keys with and without version numbers", () => {
    const keys = localisationKeys(`﻿l_english:\n trait_robust:0 "Robust"\n trait_robust_desc: "Tough" # c\n # comment\n`);
    expect([...keys]).toEqual([["trait_robust", "Robust"], ["trait_robust_desc", "Tough"]]);
  });
});

import { guiElements, spriteDefinitions, spriteReferences, topLevelTypes } from "./gui";

describe("gui", () => {
  const gui = parse(`guiTypes = {
  containerWindowType = { name = "planet_view" size = { x = 10 y = 5 }
    buttonType = { name = "close" spriteType = "GFX_close" }
    containerWindowType = { name = "tab" iconType = { name = "bg" spriteType = "GFX_bg" } }
  }
  positionType = { name = "offset" position = { x = 1 y = 2 } }
}`).nodes;
  it("ids are paths of names, own properties exclude children", () => {
    const els = guiElements(gui);
    expect([...els.keys()]).toEqual(["planet_view", "planet_view/close", "planet_view/tab", "planet_view/tab/bg", "offset"]);
    expect(els.get("planet_view")!.children).toEqual(["planet_view/close", "planet_view/tab"]);
    expect(els.get("planet_view")!.own).toBe("{name=planet_view size={x=10 y=5}}");
    expect(topLevelTypes(els)).toEqual(["planet_view", "offset"]);
    expect([...spriteReferences(gui)]).toEqual(["GFX_close", "GFX_bg"]);
  });
  it("reads sprite definitions", () => {
    const s = spriteDefinitions(parse(`spriteTypes = { spriteType = { name = "GFX_a" textureFile = "a.dds" } corneredTileSpriteType = { name = "GFX_b" } }`).nodes);
    expect([...s.keys()]).toEqual(["GFX_a", "GFX_b"]);
  });
});

import { inlineParams } from "./inline";

describe("inlineParams", () => {
  it("tells required from optional parameters", () => {
    const p = inlineParams(`job_$JOB$_add = $COUNT|1$\n[[EXTRA] extra = $EXTRA$ ]\n[[!NO_AI] ai = yes ]\nsize = $SIZE$`);
    expect(p).toEqual({ required: ["JOB", "SIZE"], optional: ["COUNT", "EXTRA", "NO_AI"] });
  });
});

import { compareLoadOrder, ruleFor, type OverrideRule } from "./loadorder";

describe("loadorder", () => {
  const rules: OverrideRule[] = [
    { path: "**/*", objects: "unknown", wholeFile: "replace", confidence: "high" },
    { path: "common/* (default)", objects: "lios", wholeFile: "replace", confidence: "medium" },
    { path: "common/on_actions", objects: "merge", wholeFile: "replace", confidence: "high" },
    { path: "common/component_templates, common/event_chains", objects: "fios", wholeFile: "replace", confidence: "high" },
    { path: "events", objects: "fios", wholeFile: "replace", confidence: "high" },
    { path: "interface/*.gui (guiTypes)", objects: "lios", wholeFile: "replace", confidence: "medium" },
  ];
  it("finds the most specific rule", () => {
    expect(ruleFor("common/on_actions/00_on_actions.txt", rules)?.objects).toBe("merge");
    expect(ruleFor("common/event_chains/x.txt", rules)?.objects).toBe("fios");
    expect(ruleFor("common/traits/x.txt", rules)?.objects).toBe("lios");
    expect(ruleFor("events/a.txt", rules)?.objects).toBe("fios");
    expect(ruleFor("interface/planet_view.gui", rules)?.objects).toBe("lios");
    expect(ruleFor("flags/colors.txt", rules)?.objects).toBe("unknown");
  });
  it("orders files by file name in ASCII order", () => {
    expect(["common/x/zz_b.txt", "common/x/00_a.txt", "common/x/!!_c.txt", "common/x/Zed.txt", "common/x/_u.txt"].sort(compareLoadOrder))
      .toEqual(["common/x/!!_c.txt", "common/x/00_a.txt", "common/x/Zed.txt", "common/x/_u.txt", "common/x/zz_b.txt"]);
  });
});

describe("sanity check 2026-11-17", () => {
  it("writes back what it read: escapes, inline calculations, quoted keys", () => {
    const src = 'x = {\n\tname = "\\[This.GetName] says \\"hi\\"\\n"\n\tcost = @[ base_cost * 2 ]\n\t"Sol III" = {\n\t\ta = 1\n\t}\n}\n';
    const { nodes, errors } = parse(src);
    expect(errors).toEqual([]);
    expect(serialize(nodes)).toBe(src);
    const body = nodes[0].value as any[];
    // the calculation is one value, not loose words that a merge could pull apart
    expect(body.map((n: any) => n.key)).toEqual(["name", "cost", "Sol III"]);
    expect(scalar(body, "cost")).toBe("@[ base_cost * 2 ]");
    expect(scalar(parse("cost = @[ a\n  + b ]\nnext = 1").nodes, "cost")).toBe("@[ a + b ]");
    expect(parse("cost = @[ a\n  + b ]\nnext = 1").nodes[1].line).toBe(3);
  });
  it("names only real events by id; other keys ending in _event are ordinary objects", () => {
    const ids = definitions(parse("has_marauder_event = { has_country_flag = x }\ncountry_event = { id = a.1 }\ncountry_event = { title = t }\nship_behavior = { name = \"default\" }\nship_behavior = { name = \"flee\" }").nodes).map((d) => d.id);
    expect(ids).toEqual(["has_marauder_event", "event:a.1", "country_event@3", "default", "flee"]);
    // one ship behavior in a file is named by its name too (the game's file has a single one)
    expect(definitions(parse('ship_behavior = { name = "default" }').nodes).map((d) => d.id)).toEqual(["default"]);
  });
});
