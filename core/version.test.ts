import { describe, expect, it } from "vitest";
import { compareGameVersions, declaredStatus, gameAhead } from "./version";

describe("compareGameVersions", () => {
  it("orders by number, not by text, and ignores a leading v and missing parts", () => {
    expect(compareGameVersions("4.5.4", "4.5.4")).toBe(0);
    expect(compareGameVersions("4.5.4", "4.5.4.0")).toBe(0);
    expect(compareGameVersions("4.6.0", "4.5.4")).toBeGreaterThan(0);
    expect(compareGameVersions("4.10.1", "4.9.9")).toBeGreaterThan(0);
    expect(compareGameVersions("v4.5.2", "4.5.4")).toBeLessThan(0);
    expect(compareGameVersions("4.5.5", "4.5.4")).toBeGreaterThan(0);
  });
});

// prepared for 4.6 (2026-11-23): a game ahead of the catalog, and mods already updated for it
describe("a game update past the catalog", () => {
  it("tells a new game version from a patch", () => {
    expect(gameAhead("4.6.0", "4.5.4")).toBe("minor");
    expect(gameAhead("5.0.0", "4.5.4")).toBe("minor");
    expect(gameAhead("4.10.0", "4.9.2")).toBe("minor");
    expect(gameAhead("4.5.5", "4.5.4")).toBe("patch");
    expect(gameAhead("4.5.4", "4.5.4")).toBeUndefined();
    expect(gameAhead("4.5.2", "4.5.4")).toBeUndefined();
    expect(gameAhead(undefined, "4.5.4")).toBeUndefined();
  });
  it("counts a mod declared for a later game as newer, not as outdated", () => {
    const game = { compat: "4.5" };
    expect(declaredStatus("v4.6.*", game)).toBe("newer");
    expect(declaredStatus("4.10.0", { compat: "4.9" })).toBe("newer");
    expect(declaredStatus("v4.4.*", game)).toBe("outdated");
    expect(declaredStatus("v4.5.*", game)).toBe("current");
    expect(declaredStatus("v4.*", game)).toBe("current");
  });
});
