/**
 * Inline scripts (common/inline_scripts/<path>.txt) are pasted in by path with parameters:
 *   inline_script = { script = jobs/x  JOB = miner  COUNT = 2 }
 * Inside the file, `$JOB$` is replaced by the passed value, `$COUNT|1$` has a default, and `[[JOB] … ]` /
 * `[[!JOB] … ]` blocks are kept only if the parameter is (not) passed.
 */
export interface InlineParams {
  /** Used as $NAME$ without a default and not only inside a [[NAME] …] block: must be passed. */
  required: string[];
  /** Has a default ($NAME|x$) or is only tested with [[NAME] …]: may be passed. */
  optional: string[];
}

export function inlineParams(text: string): InlineParams {
  const withoutDefault = new Set<string>(), withDefault = new Set<string>(), conditional = new Set<string>();
  for (const m of text.matchAll(/\$([A-Za-z_][\w]*)(\|[^$\n]*)?\$/g)) (m[2] ? withDefault : withoutDefault).add(m[1]);
  for (const m of text.matchAll(/\[\[!?([A-Za-z_][\w]*)\]/g)) conditional.add(m[1]);
  // a $NAME$ inside a [[NAME] … ] block of the same name is only used when it is passed: optional
  const guardedOnly = new Set<string>();
  for (const name of withoutDefault) {
    const outside = text.replace(new RegExp(`\\[\\[${name}\\][^\\]]*\\]`, "g"), "");
    if (!new RegExp(`\\$${name}\\$`).test(outside)) guardedOnly.add(name);
  }
  const required = [...withoutDefault].filter((n) => !guardedOnly.has(n)).sort();
  const optional = [...new Set([...withDefault, ...conditional, ...guardedOnly])].filter((n) => !required.includes(n)).sort();
  return { required, optional };
}
