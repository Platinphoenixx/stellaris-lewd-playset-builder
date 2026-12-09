/**
 * Interface files: GUI types (interface/*.gui → guiTypes = { containerWindowType = { name = "x" … } }) and sprites
 * (*.gfx → spriteTypes = { spriteType = { name = "GFX_x" … } }).
 *
 * Every top-level GUI type has a global name (other files and the engine refer to it by that name); inside it, the
 * elements form a tree of named children. An element's id is its path of names: "planet_view/surface_tab/build_queue".
 * An element's own properties are everything except its child elements, so a change deep inside a window is reported
 * for that element only, not for every parent.
 */
import { canonical, scalar, type Node } from "./paradox.ts";

export interface GuiElement {
  /** Path of names from the top-level type, e.g. "planet_view/tabs/surface_button". */
  id: string;
  /** e.g. "containerWindowType", "buttonType" (as written, case kept). */
  type: string;
  /** Canonical text of its own properties (without child elements). */
  own: string;
  /** Ids of its direct child elements. */
  children: string[];
}

const isElement = (n: Node) => n.key !== undefined && /type$/i.test(n.key) && Array.isArray(n.value);

/** All elements of the GUI types a file defines, keyed by id (top-level types by their name). */
export function guiElements(nodes: Node[]): Map<string, GuiElement> {
  const out = new Map<string, GuiElement>();
  const visit = (n: Node, parent: string | undefined, index: number) => {
    const body = n.value as Node[];
    const name = scalar(body, "name") ?? `${n.key}#${index}`;
    const id = parent ? `${parent}/${name}` : name;
    const kids = body.filter(isElement);
    const own = canonical(body.filter((c) => !isElement(c)));
    out.set(id, { id, type: n.key!, own, children: [] });
    kids.forEach((k, i) => {
      const childId = visit(k, id, i);
      out.get(id)!.children.push(childId);
    });
    return id;
  };
  for (const top of nodes) {
    if (top.key?.toLowerCase() !== "guitypes" || !Array.isArray(top.value)) continue;
    top.value.filter(isElement).forEach((t, i) => visit(t, undefined, i));
  }
  return out;
}

/** Sprite definitions of a .gfx file (spriteTypes/objectTypes/bitmapfonts children with a name): name → canonical text. */
export function spriteDefinitions(nodes: Node[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const top of nodes) {
    if (!top.key || !Array.isArray(top.value) || !/^(spritetypes|objecttypes|bitmapfonts)$/i.test(top.key)) continue;
    for (const s of top.value) {
      if (!s.key || !Array.isArray(s.value)) continue;
      const name = scalar(s.value, "name");
      if (name) out.set(name, canonical(s.value));
    }
  }
  return out;
}

/** Top-level GUI type names in an element map (ids without "/"). */
export const topLevelTypes = (els: Map<string, GuiElement>) => [...els.keys()].filter((id) => !id.includes("/"));

/** Sprite names a GUI or GFX file refers to (spriteType = "GFX_x", quadTextureSprite = "GFX_x", texture-less references). */
export function spriteReferences(nodes: Node[]): Set<string> {
  const out = new Set<string>();
  const visit = (ns: Node[]) => {
    for (const n of ns) {
      if (typeof n.value === "string") { if (/^GFX_/.test(n.value)) out.add(n.value); }
      else visit(n.value);
    }
  };
  visit(nodes);
  return out;
}
