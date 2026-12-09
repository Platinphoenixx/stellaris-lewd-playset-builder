import { describe, expect, it } from "vitest";
import { canonical, parse, serialize } from "./paradox";
import { mergeObject } from "./merge";

const obj = (src: string) => parse(src).nodes[0];
const merged = (base: string, ...versions: string[]) => mergeObject(obj(base), versions.map(obj));
const same = (a: string, b: string) => expect(canonical(obj(a).value)).toBe(canonical(obj(b).value));

describe("serialize", () => {
  it("round-trips", () => {
    const src = 'x = { a = 1 b = "two words" c = { d > 2 } { e f } g = { } }';
    expect(canonical(parse(serialize(parse(src).nodes)).nodes)).toBe(canonical(parse(src).nodes));
  });
});

describe("mergeObject", () => {
  const base = "t = { cost = 10 potential = { always = yes } allow = { has_x = yes } }";
  it("combines changes to different keys", () => {
    const r = merged(base, "t = { cost = 20 potential = { always = yes } allow = { has_x = yes } }", "t = { cost = 10 potential = { always = no } allow = { has_x = yes } }");
    same(serialize([r.node!]), "t = { cost = 20 potential = { always = no } allow = { has_x = yes } }");
  });
  it("keeps the same change once", () => {
    const v = "t = { cost = 20 potential = { always = yes } allow = { has_x = yes } }";
    same(serialize([merged(base, v, v).node!]), v);
  });
  it("reports different values for the same key", () => {
    const r = merged(base, "t = { cost = 20 potential = { always = yes } allow = { has_x = yes } }", "t = { cost = 30 potential = { always = yes } allow = { has_x = yes } }");
    expect(r.node).toBeUndefined();
    expect(r.conflicts).toEqual(["cost"]);
  });
  it("goes into blocks: conditions added by two mods both apply", () => {
    const r = merged(base, "t = { cost = 10 potential = { always = yes } allow = { has_x = yes has_y = yes } }", "t = { cost = 10 potential = { always = yes } allow = { has_x = yes has_z = yes } }");
    same(serialize([r.node!]), "t = { cost = 10 potential = { always = yes } allow = { has_x = yes has_y = yes has_z = yes } }");
  });
  it("repeated keys: additions and removals of several mods", () => {
    const b = "w = { modifier = { factor = 2 a = yes } modifier = { factor = 0 b = yes } }";
    const r = merged(b, "w = { modifier = { factor = 2 a = yes } }", "w = { modifier = { factor = 2 a = yes } modifier = { factor = 0 b = yes } modifier = { factor = 3 c = yes } }");
    same(serialize([r.node!]), "w = { modifier = { factor = 2 a = yes } modifier = { factor = 3 c = yes } }");
  });
  it("repeated keys: two mods editing items of the same group is a conflict", () => {
    const b = "w = { modifier = { factor = 2 a = yes } modifier = { factor = 0 b = yes } }";
    const r = merged(b, "w = { modifier = { factor = 3 a = yes } modifier = { factor = 0 b = yes } }", "w = { modifier = { factor = 4 a = yes } modifier = { factor = 0 b = yes } }");
    expect(r.conflicts).toEqual(["modifier (repeated)"]);
  });
  it("a key used once: two mods changing a value inside it is a conflict at that path", () => {
    const r = merged("w = { modifier = { factor = 2 a = yes } }", "w = { modifier = { factor = 3 a = yes } }", "w = { modifier = { factor = 4 a = yes } }");
    expect(r.conflicts).toEqual(["modifier/factor"]);
  });
  it("one mod removes a key another leaves alone", () => {
    const r = merged(base, "t = { cost = 10 potential = { always = yes } }", base);
    same(serialize([r.node!]), "t = { cost = 10 potential = { always = yes } }");
  });
});

describe("if / else_if / else chains", () => {
  it("stay together when another mod adds statements", () => {
    const b = "e = { immediate = { if = { limit = { a = yes } x = 1 } else_if = { limit = { b = yes } x = 2 } every_pop = { y = 1 } } }";
    const r = merged(b,
      "e = { immediate = { if = { limit = { a = yes } x = 1 } else_if = { limit = { b = yes } x = 2 } every_pop = { y = 1 } every_pop = { y = 2 } } }",
      "e = { immediate = { if = { limit = { a = yes } x = 1 } else_if = { limit = { b = yes } x = 2 } if = { limit = { c = yes } x = 3 } else = { x = 4 } every_pop = { y = 1 } } }");
    same(serialize([r.node!]), "e = { immediate = { if = { limit = { a = yes } x = 1 } else_if = { limit = { b = yes } x = 2 } if = { limit = { c = yes } x = 3 } else = { x = 4 } every_pop = { y = 1 } every_pop = { y = 2 } } }");
  });
  it("two mods changing the same chain differently is a conflict", () => {
    const b = "e = { immediate = { if = { limit = { a = yes } x = 1 } else = { x = 2 } z = 1 } }";
    const r = merged(b, "e = { immediate = { if = { limit = { a = yes } x = 5 } else = { x = 2 } z = 1 } }", "e = { immediate = { if = { limit = { a = yes } x = 6 } else = { x = 2 } z = 1 } }");
    expect(r.node).toBeUndefined();
  });
});
