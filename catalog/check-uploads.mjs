// Which mods of the catalog got a new upload since the catalog checked them – run every day by
// .github/workflows/check-uploads.yml in the public repository (no dependencies, Node 20+).
//
// The catalog is checked by hand (files read against the game, a start of the game), which only happens every few days.
// This check only notices that something new is there: the LoversLab Stellaris category sorted by last update (one or two
// listing pages – the dates are in the listing, no file page is opened) and the Workshop items' update dates (Steam's
// public API). It never changes the catalog. It writes catalog/uploads.json, which the app (0.5.10+) reads next to the
// catalog: a mod uploaded again after the catalog's date says so ("New upload, not checked yet"), and the installer takes
// the new file when the catalog's is gone. New pages in the category that the catalog does not know are listed for the
// maintainer. LoversLab shows automatic visitors a Cloudflare check at times: then its part keeps the last run's data and
// `loversLab.error` says why; the workflow fails (a mail to the maintainer) after a week without a good read, then once a week while it lasts.
//
//   node catalog/check-uploads.mjs [--out=<file>] [--html=<listing.html>,…]   (--html: read saved listing pages instead)

import { readFileSync, writeFileSync, existsSync } from "node:fs";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const OUT = arg("out") ?? "catalog/uploads.json";
const HTML = arg("html")?.split(",");
const CATEGORY = "https://www.loverslab.com/files/category/192-stellaris";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const MAX_PAGES = 8;
const LOOK_BACK_DAYS = 120; // at most this far before the catalog's date (entries known only from old dates would read every page)

const catalog = JSON.parse(readFileSync("catalog/catalog.json", "utf8"));
const before = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const day = (t) => (t ?? "").slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The entries a player is offered, by what tells their uploads apart: the page's own entry (not a file of a sub-entry, a
// thread attachment or an outdated copy – a page update says nothing about those) and Workshop items.
const OUTDATED = new Set(["updated", "replaced", "dead", "gone"]);
const offered = catalog.mods.filter((m) => !m.hidden && !OUTDATED.has(m.verdict?.kind));
const byPage = new Map();
const byItem = new Map();
for (const m of offered) {
  for (const s of m.sources) {
    if (s.site === "loverslab" && !s.folder && !s.attachment && m.id === `ll:${s.fileId}`) byPage.set(s.fileId, m);
    if (s.site === "workshop") byItem.set(s.id, m);
  }
}
const byId = new Map(offered.map((m) => [m.id, m]));
/** After when an upload is new to the catalog: `checked`, up to when the curator knows the source (an ISO time, or a day for
 *  older records – then an upload later that day counts as new, the safe side); the copy's own date only for entries without
 *  one (`updated` is refreshed from the sites without a check, so it can be newer; a day that stands for that day's upload, so
 *  it counts to the day's end). Compared as ISO strings. */
const since = (m) => (m ? m.checked ?? (m.updated ? `${m.updated}T23:59:59Z` : "") : "9999");
const isNew = (date, m) => date > since(m);
const allPages = new Set(catalog.mods.flatMap((m) => m.sources.filter((s) => s.site === "loverslab").map((s) => s.fileId)));

/** The rows of a listing page: file id, title, the date it shows (last update, else submission), pinned or not. */
export function listingRows(html) {
  const start = html.indexOf('data-role="tableRows"');
  if (start < 0) return undefined;
  const rows = [];
  for (const r of html.slice(start, html.indexOf("</ol>", start)).split(/<li class=.ipsDataItem[ '"]/).slice(1)) {
    const id = Number(/files\/file\/(\d+)-/.exec(r)?.[1]);
    const date = /<time[^>]*datetime=['"]([^'"]+)/.exec(r)?.[1];
    const title = /title=['"]View the file ([^'"]*?)\s*['"]/.exec(r)?.[1]?.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#0?39;/g, "'");
    if (id && date) rows.push({ id, date, title, pinned: /title=['"]Pinned['"]/.test(r) });
  }
  return rows;
}

async function readLoversLab() {
  // back to the oldest date an offered page entry is known from, but not further than LOOK_BACK_DAYS before the catalog
  const floor = new Date(Date.parse(catalog.generatedAt) - LOOK_BACK_DAYS * 86400e3).toISOString();
  const oldest = [...byPage.values()].map(since).sort()[0] ?? floor;
  const cutoff = oldest > floor ? oldest : floor;
  const rows = [];
  for (let page = 1; page <= (HTML?.length ?? MAX_PAGES); page++) {
    let html;
    if (HTML) html = readFileSync(HTML[page - 1], "utf8");
    else {
      const res = await fetch(`${CATEGORY}/page/${page}/?sortby=file_updated&sortdirection=desc`, { headers: { "user-agent": UA, "accept-language": "en" }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`LoversLab answered ${res.status} for listing page ${page}${res.status === 403 ? " (Cloudflare's check for automatic visitors)" : ""}`);
      html = await res.text();
      await sleep(1500);
    }
    const found = listingRows(html);
    if (!found) throw new Error(`no listing on page ${page} (blocked or the page layout changed)`);
    rows.push(...found);
    const last = found.filter((r) => !r.pinned).pop();
    if (!last || last.date < cutoff) break;
  }
  return rows;
}

async function readWorkshop() {
  const ids = [...byItem.keys()];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const body = new URLSearchParams({ itemcount: String(chunk.length) });
    chunk.forEach((id, k) => body.append(`publishedfileids[${k}]`, id));
    const res = await fetch("https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/", { method: "POST", body, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`Steam answered ${res.status}`);
    const details = (await res.json())?.response?.publishedfiledetails;
    // an answer without the items is no read (else every Workshop upload would vanish and come back as "new" next time)
    if (!Array.isArray(details) || details.length !== chunk.length) throw new Error(`Steam answered without the items (${Array.isArray(details) ? details.length : "none"} of ${chunk.length})`);
    for (const d of details) {
      if (d.result === 1 && d.time_updated) out.set(d.publishedfileid, { date: new Date(d.time_updated * 1000).toISOString().replace(/\.\d+Z$/, "Z"), title: d.title });
    }
  }
  return out;
}

const uploads = {}; // catalog id → { site, date, title } for every offered mod uploaded again after the catalog's date for it
const result = { checked: now, catalog: catalog.generatedAt, loversLab: { ...before.loversLab }, steam: { ...before.steam }, uploads, newPages: [] };

try {
  const rows = await readLoversLab();
  for (const r of rows) {
    const m = byPage.get(r.id);
    if (m && isNew(r.date, m)) uploads[m.id] = { site: "loverslab", date: r.date, title: m.name };
    if (!allPages.has(r.id)) result.newPages.push({ id: r.id, title: r.title, date: r.date, url: `https://www.loverslab.com/files/file/${r.id}-x/` });
  }
  result.loversLab = { lastOk: now, rows: rows.length };
} catch (e) {
  // keep what the last good read found (for the catalog that is current now), and say since when and why it fails
  for (const [id, u] of Object.entries(before.uploads ?? {})) if (u.site === "loverslab" && isNew(u.date, byId.get(id))) uploads[id] = u;
  result.loversLab = { lastOk: before.loversLab?.lastOk, failingSince: before.loversLab?.failingSince ?? now, error: e.message };
}
// pages found before stay listed while the catalog does not know them (a newer catalog moves the listing's cutoff)
for (const p of before.newPages ?? []) if (!allPages.has(p.id) && !result.newPages.some((q) => q.id === p.id)) result.newPages.push(p);

try {
  for (const [item, u] of await readWorkshop()) {
    const m = byItem.get(item);
    if (m && isNew(u.date, m)) uploads[m.id] = { site: "workshop", date: u.date, title: m.name };
  }
  result.steam = { lastOk: now };
} catch (e) {
  for (const [id, u] of Object.entries(before.uploads ?? {})) if (u.site === "workshop" && isNew(u.date, byId.get(id))) uploads[id] = u;
  result.steam = { lastOk: before.steam?.lastOk, failingSince: before.steam?.failingSince ?? now, error: e.message };
}

// stable output: the times of this run, the row count and the wording of an error are left out of the comparison, so a run
// that finds nothing new commits nothing (failingSince is in it: the start and the end of a failure are committed)
result.uploads = Object.fromEntries(Object.entries(uploads).sort(([a], [b]) => a.localeCompare(b)));
result.newPages.sort((a, b) => b.date.localeCompare(a.date));
const quiet = (s) => ({ ...s, lastOk: undefined, rows: undefined, error: undefined });
const strip = (x) => JSON.stringify({ ...x, checked: undefined, loversLab: quiet(x.loversLab ?? {}), steam: quiet(x.steam ?? {}) });
const changed = strip(result) !== strip(before);
writeFileSync(OUT, JSON.stringify(result, null, 1) + "\n");

// what is new since the last run, for the maintainer's issue (the workflow posts it when there is something)
const fresh = Object.entries(result.uploads).filter(([id, u]) => before.uploads?.[id]?.date !== u.date);
const freshPages = result.newPages.filter((p) => !(before.newPages ?? []).some((q) => q.id === p.id));
const lines = [
  ...fresh.map(([id, u]) => `- ${u.title} (\`${id}\`): new upload on ${u.site === "workshop" ? "the Workshop" : "LoversLab"} ${day(u.date)}`),
  ...freshPages.map((p) => `- New LoversLab page: ${p.title} (${day(p.date)}) ${p.url}`),
];
if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\nnews=${lines.length}\n`, { flag: "a" });
if (lines.length) writeFileSync(arg("news") ?? "uploads-news.md", lines.join("\n") + "\n");
console.log(`${Object.keys(result.uploads).length} mods with a new upload (${fresh.length} new since the last run), ${result.newPages.length} pages the catalog does not know${result.loversLab.error ? ` – LoversLab: ${result.loversLab.error}` : ""}${result.steam.error ? ` – Steam: ${result.steam.error}` : ""}`);

// a mail to the maintainer (a failed run) when a source has failed for a week without a good read in between – and then once a
// week while it lasts, not every day (LoversLab refused GitHub's runners on the first run, 2026-12-15)
const stale = (s) => {
  const days = s?.failingSince ? Math.floor((Date.now() - Date.parse(s.failingSince)) / 86400e3) : 0;
  return days >= 7 && days % 7 === 0;
};
if (stale(result.loversLab) || stale(result.steam)) {
  console.error(`not read for a week: ${[stale(result.loversLab) && `LoversLab (${result.loversLab.error})`, stale(result.steam) && `Steam (${result.steam.error})`].filter(Boolean).join(", ")}`);
  process.exitCode = 1;
}
