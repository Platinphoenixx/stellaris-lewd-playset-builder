import { describe, expect, it } from "vitest";
import { parseDescriptor } from "./descriptor";
import { declaredCompat, declaredStatus, gameVersionFromLauncherSettings } from "./version";
import { resolveOverlap } from "./loadorder";

describe("parseDescriptor", () => {
  it("reads strings, lists and bare values, ignoring comments", () => {
    const d = parseDescriptor(`\uFEFFversion="1.4"
tags={
	"Balance"
	"Total Conversion"
}
# a comment
name="Project \\"X\\""
supported_version="v4.0.23"
path="C:\\Users\\me\\mod\\X"
remote_file_id="3555173938"
dependencies={ "Lustful Void" }`);
    expect(d.version).toBe("1.4");
    expect(d.tags).toEqual(["Balance", "Total Conversion"]);
    expect(d.supportedVersion).toBe("v4.0.23");
    expect(d.path).toBe("C:/Users/me/mod/X");
    expect(d.remoteFileId).toBe("3555173938");
    expect(d.dependencies).toEqual(["Lustful Void"]);
  });
});

describe("versions", () => {
  const game = gameVersionFromLauncherSettings({ version: "Cygnus v4.5.4 (1b4f)", rawVersion: "v4.5.4", modsCompatibilityVersion: "4.5" });
  it("reads launcher-settings.json", () => expect(game).toEqual({ raw: "4.5.4", compat: "4.5", codename: "Cygnus" }));
  it("reads a codename of two words (4.6)", () => expect(gameVersionFromLauncherSettings({ version: "Corona Borealis v4.6.1 (25d2)", rawVersion: "v4.6.1" })).toEqual({ raw: "4.6.1", compat: "4.6", codename: "Corona Borealis" }));
  it.each([
    ["v4.5.*", "current"], ["4.5.1", "current"], ["v4.*", "current"], ["*", "current"], ["*.*.*", "current"], ["4.**.*", "current"],
    ["v4.4.*", "outdated"], ["3.14.159265", "outdated"], ["v4.0.23", "outdated"], ["", "no-version"], [undefined, "no-version"],
  ])("%s is %s", (spec, status) => expect(declaredStatus(spec, game)).toBe(status));
  it("finds the version a mod was made for", () => {
    expect(declaredCompat("v4.4.*")).toBe("4.4");
    expect(declaredCompat("3.14.159265")).toBe("3.14");
    expect(declaredCompat("3.*")).toBe("3");
    expect(declaredCompat("*")).toBeUndefined();
  });
});

describe("resolveOverlap", () => {
  const groups = [
    { kind: "file" as const, folder: "events", rule: "replace", count: 2, examples: [] },
    { kind: "object" as const, folder: "common/traits", rule: "lios", a: "common/traits/zz_a.txt", b: "common/traits/00_b.txt", count: 3, examples: [] },
    { kind: "object" as const, folder: "events", rule: "fios", a: "events/x.txt", b: "events/x.txt", count: 1, examples: [] },
    { kind: "object" as const, folder: "common/name_lists", rule: "duplicate-error", a: "a.txt", b: "b.txt", count: 1, examples: [] },
  ];
  it("whole files: the later mod wins", () => {
    expect(resolveOverlap(groups, true)[0].winner).toBe("b");
    expect(resolveOverlap(groups, false)[0].winner).toBe("a");
  });
  it("lios: the file name read last wins, whatever the playset order", () => {
    expect(resolveOverlap(groups, true)[1].winner).toBe("a");
    expect(resolveOverlap(groups, false)[1].winner).toBe("a");
  });
  it("fios with the same file name: the earlier mod wins", () => {
    expect(resolveOverlap(groups, true)[2].winner).toBe("a");
    expect(resolveOverlap(groups, false)[2].winner).toBe("b");
  });
  it("duplicate-error: no winner", () => expect(resolveOverlap(groups, true)[3].winner).toBeUndefined());
});
