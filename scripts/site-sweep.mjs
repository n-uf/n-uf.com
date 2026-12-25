#!/usr/bin/env node
// DRAFT. Site sweep for a static Astro site: build the site as it will be on each publishing day, then check every page
// in headless Chromium at several widths, plus anchors, vercel.json redirects and FAQ markup. See README.md.
//
//   node site-sweep.mjs --repo <checkout with node_modules> [--config <file>] [options]
//
//   --days all|today|future|YYYY-MM-DD[,…]   which states to check (default all: today plus each future publishing day)
//   --widths 375,768,1440                    viewport widths
//   --part i/n   --split pages|days          do only the i-th of n parts: of the pages of each build (default), or of the days
//   --pages /a/,/b/   --max-pages N          check only these pages / the first N
//   --list-days                              print the days and exit (no build)
//   --playwright <dir>                       the playwright-core package to use (or SWEEP_PLAYWRIGHT)
//   --settle <ms>                            wait after load and images (default 1000); a later error is not seen
//   --today YYYY-MM-DD   --work <dir>   --keep
//
// Exit 0: no failure. Exit 1: at least one FAIL line. Exit 2: the sweep itself could not run.
//
// The checkout is never written to: the script copies it to a work folder and publishes, builds and serves there.
// Nothing leaves the machine from the browser: every request is answered from the built folder or aborted.

import { spawnSync } from "node:child_process";
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

class SweepError extends Error {}
const die = (message) => { throw new SweepError(message); };

// ---------- options and config ----------

function parseArgs(argv) {
  const o = {
    repo: ".", days: "all", widths: [375, 768, 1440], part: [1, 1], split: "pages", pages: null, maxPages: Infinity,
    listDays: false, playwright: process.env.SWEEP_PLAYWRIGHT, settle: 1000,
    today: new Date().toISOString().slice(0, 10), work: null, keep: false, config: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => argv[++i] ?? die(`${a} needs a value`);
    if (a === "--repo") o.repo = value();
    else if (a === "--config") o.config = value();
    else if (a === "--days") o.days = value();
    else if (a === "--widths") o.widths = value().split(",").map(Number);
    else if (a === "--part") o.part = value().split("/").map(Number);
    else if (a === "--split") o.split = value();
    else if (a === "--pages") o.pages = value().split(",");
    else if (a === "--max-pages") o.maxPages = Number(value());
    else if (a === "--list-days") o.listDays = true;
    else if (a === "--playwright") o.playwright = resolve(value());
    else if (a === "--settle") o.settle = Number(value());
    else if (a === "--today") o.today = value();
    else if (a === "--work") o.work = resolve(value());
    else if (a === "--keep") o.keep = true;
    else die(`unknown option ${a}`);
  }
  o.repo = resolve(o.repo);
  if (!o.widths.length || o.widths.some((w) => !Number.isInteger(w) || w < 200)) die("--widths must be a list like 375,768,1440");
  const [i, n] = o.part;
  if (!(Number.isInteger(i) && Number.isInteger(n) && n >= 1 && i >= 1 && i <= n)) die("--part must be i/n with 1 <= i <= n");
  if (!DAY_RE.test(o.today)) die("--today must be YYYY-MM-DD");
  if (!["pages", "days"].includes(o.split)) die("--split must be pages or days");
  return o;
}

/** The site's config: --config, else site-sweep.json next to the repo's scripts, else sites/<package name>.json. */
function readConfig(o) {
  const name = JSON.parse(readFileSync(join(o.repo, "package.json"), "utf8")).name;
  const file = [o.config && resolve(o.config), join(o.repo, "scripts", "site-sweep.json"), join(HERE, "sites", `${name}.json`)]
    .find((f) => f && existsSync(f));
  if (!file) die(`no config for "${name}": pass --config`);
  const c = JSON.parse(readFileSync(file, "utf8"));
  for (const key of ["origin", "build", "publish", "content", "faqQuestions"]) if (c[key] === undefined) die(`${file}: "${key}" is missing`);
  return { name, canonicalSlash: true, stub: [], exclude: [], ignoreConsole: [], ignoreAnchors: [], ...c };
}

// ---------- files ----------

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else yield p;
  }
}

const copyTree = (from, to, skip = []) => cpSync(from, to, {
  recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
  filter: (src) => !skip.includes(relative(from, src)),
});

/** The file that answers a site path, as Vercel serves a static build, or null. */
function fileFor(dist, pathname) {
  let path;
  try { path = decodeURIComponent(pathname); } catch { path = pathname; }
  const file = resolve(dist, `.${path}`);
  if (file !== dist && !file.startsWith(dist + sep)) return null;
  const isFile = (f) => existsSync(f) && statSync(f).isFile();
  if (path.endsWith("/")) return isFile(join(file, "index.html")) ? join(file, "index.html") : null;
  return [file, join(file, "index.html"), `${file}.html`].find(isFile) ?? null;
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
  ".pdf": "application/pdf", ".mp4": "video/mp4", ".webm": "video/webm", ".webmanifest": "application/manifest+json",
};

/** The pages of a build: [{ path, file }], sorted by path. The paths the config excludes are added to `excluded`. */
function pagesOf(dist, config, excluded) {
  const pages = [];
  for (const file of walk(dist)) {
    if (!file.endsWith(".html")) continue;
    let path = `/${relative(dist, file).split(sep).join("/")}`;
    if (path.endsWith("/index.html")) {
      path = path.slice(0, -"index.html".length);
      if (!config.canonicalSlash && path !== "/") path = path.slice(0, -1);
    }
    if (config.exclude.some((prefix) => path.startsWith(prefix))) excluded.add(path);
    else pages.push({ path, file });
  }
  return pages.sort((a, b) => a.path.localeCompare(b.path));
}

// ---------- the clock of a publishing day ----------

// The sites' content schemas refuse a live page whose `published` is after "now", and pages print dates, so a future
// day's build and browser must believe it is that day. Shifts Date by a fixed offset; time still runs.
function shiftClock(offset) {
  const Real = Date;
  const now = () => Real.now() + offset;
  globalThis.Date = new Proxy(Real, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget),
    apply: () => new Real(now()).toString(),
    get: (target, key, receiver) => (key === "now" ? now : Reflect.get(target, key, receiver)),
  });
}

const offsetFor = (day, today) => (day === today && today === new Date().toISOString().slice(0, 10) ? 0 : Date.parse(`${day}T00:10:00Z`) - Date.now());

// ---------- publishing days, using the repo's own publish script ----------

function publish(work, config, day, { dryRun = false } = {}) {
  const args = [join(work, config.publish), "--today", day, "--root", work, ...(dryRun ? ["--dry-run"] : [])];
  const run = spawnSync(process.execPath, args, { cwd: work, encoding: "utf8" });
  // 0: done. 3: some front matter can't be read, the rest was processed. Anything else: the script did not run through.
  if (run.status !== 0 && run.status !== 3) die(`${config.publish} --today ${day} failed (exit ${run.status}): ${run.stderr.trim()}`);
  // one line per file it skips; its closing count of them is not one
  const unreadable = run.status === 3 ? run.stderr.trim().split("\n").filter((line) => !/file\(s\) skipped/.test(line)) : [];
  return { pages: run.stdout.split("\n").filter(Boolean), unreadable };
}

/**
 * The future days on which the publish script would publish something more than the day before. A draft it would never
 * publish (skipped as unreadable or refused, or not listed at all) is a failure: no day would ever build it.
 */
function publishingDays(work, config, today) {
  const candidates = new Set();
  const drafts = [];
  const shift = (day, by) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86400000).toISOString().slice(0, 10);
  for (const file of walk(join(work, config.content))) {
    if (!/\.mdx?$/.test(file)) continue;
    const front = readFileSync(file, "utf8").replace(/^\uFEFF/, "").match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)?.[1] ?? "";
    if (/^(["']?)draft\1[ \t]*:[ \t]*(?:true|True|TRUE)[ \t]*(?:#.*)?\r?$/m.test(front)) drafts.push(file);
    const m = front.match(/^(["']?)published\1[ \t]*:[ \t]*["']?(\d{4}-\d{2}-\d{2})/m);
    // one day either side: a timestamp with a zone can fall on another UTC day than the one written
    if (m) for (const by of [-1, 0, 1]) candidates.add(shift(m[2], by));
  }
  // at the end of time every draft is due: what the script does not list then, it never publishes
  const ever = publish(work, config, "9999-12-31", { dryRun: true });
  for (const line of ever.unreadable) fail("-", "-", "-", line);
  const listed = new Set(ever.pages);
  for (const file of drafts) {
    const slug = relative(join(work, config.content), file).split(sep).join("/").replace(/\.mdx?$/, "");
    const name = relative(work, file).split(sep).join("/");
    if (!listed.has(slug) && !ever.unreadable.some((line) => line.includes(`${name}:`))) {
      fail("-", "-", "-", `${name} is a draft that ${config.publish} never publishes`);
    }
  }
  let count = publish(work, config, today, { dryRun: true }).pages.length;
  const days = [];
  for (const day of [...candidates].filter((d) => d > today).sort()) {
    const next = publish(work, config, day, { dryRun: true }).pages.length;
    if (next > count) days.push(day);
    count = next;
  }
  return days;
}

// ---------- report ----------

// One line per fault: the widths that show it are listed together. Lines are printed when a day is done.
const pending = new Map();
let failureCount = 0;

function fail(day, page, width, what) {
  const key = JSON.stringify([day, page, String(what).replace(/\s+/g, " ").trim().slice(0, 400)]);
  if (!pending.has(key)) pending.set(key, new Set());
  pending.get(key).add(width);
}

function flush() {
  for (const [key, widths] of pending) {
    const [day, page, what] = JSON.parse(key);
    console.log(`FAIL day=${day} page=${page} width=${[...widths].join(",")} ${what}`);
    failureCount++;
  }
  pending.clear();
}

// ---------- build ----------

/** Publishes the day's drafts in the work copy and builds it. Returns whether there are pages to check. */
function buildDay(o, config, work, day, reported) {
  rmSync(join(work, "src"), { recursive: true, force: true });
  copyTree(join(o.repo, "src"), join(work, "src"));
  for (const stale of ["dist", ".astro/data-store.json", "node_modules/.astro/data-store.json"]) rmSync(join(work, stale), { recursive: true, force: true });
  publish(work, config, day); // what it cannot read was reported when the days were found

  const env = { ...process.env, CI: "1", ASTRO_TELEMETRY_DISABLED: "1" };
  delete env.VERCEL_ENV; // a production build: drafts hidden
  const offset = offsetFor(day, o.today);
  if (offset) {
    const shim = join(work, ".sweep-clock.cjs");
    writeFileSync(shim, `(${shiftClock})(${offset});\n`);
    env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ""} --require=${JSON.stringify(shim)}`.trim();
  }
  const run = spawnSync(config.build[0], config.build.slice(1), { cwd: work, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const built = existsSync(join(work, "dist", "index.html"));
  if (run.status === 0) return built || die("the build passed but dist/index.html is missing");

  const log = `${run.stdout}\n${run.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
  // the repo's own link check names the page and the target; keep one line per link
  const links = [...log.matchAll(/^ {2}(\/\S*) -> (.+)$/gm)];
  for (const [, page, target] of links) {
    fail(day, page, "-", `broken link (the repo's check-links): ${target}`);
    reported.add(`${page} ${target}`);
  }
  if (!links.length) {
    const lines = log.split("\n").map((l) => l.trim()).filter(Boolean);
    const first = lines.findIndex((l) => /error|fail|invalid|cannot/i.test(l));
    fail(day, "-", "-", `build failed (exit ${run.status}): ${(first >= 0 ? lines.slice(first, first + 3) : lines.slice(-3)).join(" | ")}`);
  }
  // check-links runs after `astro build`: the pages are there, so check them too and report everything in one run
  return built;
}

// ---------- the browser ----------

function loadPlaywright(o) {
  const require = createRequire(join(o.repo, "package.json"));
  for (const id of [o.playwright, "playwright-core", "playwright"].filter(Boolean)) {
    try { return require(id); } catch (e) { if (e.code !== "MODULE_NOT_FOUND" || id === o.playwright) die(`cannot load ${id}: ${e.message}`); }
  }
  return die("playwright-core not found: install it, or pass --playwright <dir>");
}

async function newContext(browser, config, dist, width, offset, blocked) {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 800 : 900 }, serviceWorkers: "block" });
  if (offset) await context.addInitScript(`(${shiftClock})(${offset});`);
  await context.routeWebSocket(/.*/, (ws) => ws.close());
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== config.origin) {
      blocked.add(url.host);
      return route.abort("blockedbyclient");
    }
    // paths the host adds that are not in the build (Vercel Web Analytics)
    if (config.stub.some((prefix) => url.pathname.startsWith(prefix))) return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    const file = fileFor(dist, url.pathname);
    if (!file) return route.fulfill({ status: 404, contentType: "text/plain", body: "not in the build" });
    return route.fulfill({ status: 200, contentType: TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", body: readFileSync(file) });
  });
  return context;
}

// The functions below run in the page.

// Two ways a page is too wide: the page (or the site's main scroller) can be scrolled sideways, or something visible (an
// element's box, or text that spills out of one) reaches past the right edge with no scroller of its own, so it is cut
// off. A locked <body> or a full-window frame with overflow hidden stops the first from ever showing.
function measureOverflow(scroller) {
  const root = document.documentElement;
  const width = root.clientWidth;
  const main = scroller ? document.querySelector(scroller) : null;
  const overflowX = (el) => getComputedStyle(el).overflowX;
  const scrolls = (el) => ["auto", "scroll"].includes(overflowX(el));
  const locked = [root, document.body].some((el) => ["hidden", "clip"].includes(overflowX(el)));

  // the elements whose sideways scroll is the page's own
  const scrollers = [];
  if (!locked && root.scrollWidth > width) scrollers.push(root);
  if (main && scrolls(main) && main.scrollWidth > main.clientWidth) scrollers.push(main);

  /**
   * Where on the page something ends that reaches x = `right` inside `holder` (`inner` is its own element, if it is
   * one): -Infinity when a scroller of its own holds it.
   */
  const reach = (right, inner, holder) => {
    for (let node = inner, p = holder; p && p !== main && p !== document.body && p !== root; node = p, p = p.parentElement) {
      if (node && getComputedStyle(node).position === "fixed") break;
      if (scrolls(p)) return -Infinity;
      if (overflowX(p) === "visible") continue;
      // a box narrower than the window cuts its own content, as does an ellipsis; a full-window one is the page's frame
      const box = p.getBoundingClientRect();
      if (box.left > 0.5 || box.right < width - 0.5 || getComputedStyle(p).textOverflow === "ellipsis") right = Math.min(right, box.right);
    }
    return right;
  };
  const seen = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const edge = (el) => (main && main !== el && main.contains(el) ? Math.min(width, main.getBoundingClientRect().right) : width);

  const wide = new Map(); // element -> the x it, or its text, reaches
  const note = (el, x) => { if (x > edge(el) + 0.5) wide.set(el, Math.max(x, wide.get(el) ?? 0)); };
  for (const el of document.body.querySelectorAll("*")) if (seen(el)) note(el, reach(el.getBoundingClientRect().right, el, el.parentElement));
  // a long word or a line that may not wrap spills out of a box that itself fits
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const el = text.parentElement;
    if (!text.data.trim() || !seen(el)) continue;
    range.selectNodeContents(text);
    note(el, reach(range.getBoundingClientRect().right, null, el));
  }
  if (!wide.size && !scrollers.length) return null;

  const name = (el) => {
    const words = el.textContent.replace(/\s+/g, " ").trim();
    return el.tagName.toLowerCase() + (el.id ? `#${el.id}` : "") + [...el.classList].slice(0, 3).map((c) => `.${c}`).join("")
      + (words ? ` "${words.slice(0, 40)}${words.length > 40 ? "…" : ""}"` : "");
  };
  const reaches = Math.ceil(Math.max(0, ...wide.values(), ...scrollers.map((s) => s.scrollWidth)));
  // the cause: the deepest element whose removal makes the page, or its main box, narrower (containers only grow with it)
  const depth = (el) => (el.parentElement ? 1 + depth(el.parentElement) : 0);
  // every offender is tried: a shallow culprit sits below all the descendants of the containers it stretched
  const deepest = [...wide.keys()].sort((a, b) => depth(b) - depth(a)).slice(0, 3000);
  let cause;
  for (const box of new Set([...scrollers, main ?? root])) {
    const before = box.scrollWidth;
    if (before <= box.clientWidth) continue;
    cause ??= deepest.find((el) => {
      const style = el.getAttribute("style");
      el.style.setProperty("display", "none", "important");
      const narrower = box.scrollWidth < before;
      if (style === null) el.removeAttribute("style");
      else el.setAttribute("style", style);
      return narrower;
    });
  }
  const named = cause ? [cause] : [...wide.keys()].filter((el) => !wide.has(el.parentElement)).slice(0, 3);
  return { reaches, width, scrolls: scrollers.length > 0, widest: named.map(name) };
}

function readHead() {
  return {
    h1: document.querySelectorAll("h1").length,
    title: document.title.trim(),
    descriptions: [...document.querySelectorAll('meta[name="description"]')].map((m) => (m.getAttribute("content") ?? "").trim()),
    canonicals: [...document.querySelectorAll('link[rel="canonical"]')].map((l) => l.getAttribute("href")),
  };
}

function readFaq(selectors) {
  const norm = (s) => s.replace(/\u00a0/g, " ").replace(/\u2011/g, "-").replace(/\s+/g, " ").trim();
  const asHtml = (s) => new DOMParser().parseFromString(s, "text/html").body.textContent;
  const hidden = (el) => {
    const cs = getComputedStyle(el);
    return cs.display === "none" || cs.visibility === "hidden" || cs.clipPath !== "none" || (cs.position === "absolute" && (el.offsetWidth <= 1 || el.offsetHeight <= 1));
  };
  // text without what only a screen reader gets (the "(opens in a new tab)" note after a link)
  const seenText = (node) => (node.nodeType === 3 ? node.data : node.nodeType === 1 && !hidden(node) ? [...node.childNodes].map(seenText).join("") : "");
  const variants = (els) => [...new Set([els.map((e) => e.textContent).join(" "), els.map(seenText).join(" ")].map(norm))];

  const shown = [...document.querySelectorAll(selectors.join(","))].map((q) => {
    const answer = [];
    for (let el = q.nextElementSibling; el && el.matches("p") && !el.matches(selectors.join(",")); el = el.nextElementSibling) answer.push(el);
    return { q: variants([q]), a: variants(answer.filter((el) => el.checkVisibility())), visible: q.checkVisibility() };
  });

  const marked = [];
  const problems = [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return undefined;
    if ([node["@type"]].flat().includes("FAQPage")) {
      for (const e of [node.mainEntity].flat()) {
        const q = String(e?.name ?? "");
        const a = String([e?.acceptedAnswer].flat()[0]?.text ?? "");
        marked.push({ q: [norm(q), norm(asHtml(q))], a: [norm(a), norm(asHtml(a))] });
      }
    }
    return Object.values(node).forEach(visit);
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { visit(JSON.parse(script.textContent)); } catch (e) { problems.push(`JSON-LD does not parse: ${e.message}`); }
  }

  const short = (s) => (s.length > 70 ? `${s.slice(0, 70)}…` : s);
  const same = (x, y) => x.some((v) => y.includes(v));
  const visible = shown.filter((s) => s.visible);
  if (marked.length && !visible.length) problems.push(`FAQ: the JSON-LD has ${marked.length} questions, the page shows none`);
  else if (!marked.length && visible.length) problems.push(`FAQ: the page shows ${visible.length} questions, with no FAQPage JSON-LD`);
  else {
    for (const m of marked) {
      const s = visible.find((v) => same(v.q, m.q));
      if (!s) problems.push(`FAQ: in the JSON-LD but not on the page: "${short(m.q[0])}"`);
      else if (!same(s.a, m.a)) {
        // show the two texts where they part, not their (often equal) beginnings
        const [x, y] = [m.a[0], s.a[0]];
        let i = 0;
        while (i < x.length && x[i] === y[i]) i++;
        const around = (t) => `${i > 30 ? "…" : ""}${short(t.slice(Math.max(0, i - 30)))}`;
        problems.push(`FAQ: the answer differs for "${short(m.q[0])}" at character ${i}: JSON-LD "${around(x)}", page "${around(y)}"`);
      }
    }
    for (const s of visible) if (!marked.some((m) => same(s.q, m.q))) problems.push(`FAQ: on the page but not in the JSON-LD: "${short(s.q[0])}"`);
  }
  return problems;
}

/** A hash a page's script acts on, with no element of that id: `ignoreAnchors` matches "<path>#<anchor>". */
const scripted = (config, pathname, anchor) => config.ignoreAnchors.some((re) => new RegExp(re).test(`${pathname}#${anchor}`));

/** Anchors and link targets of one loaded page. `ids` caches the ids of target pages. */
async function checkLinks(page, config, dist, day, path, ids, reported) {
  const { links, own } = await page.evaluate(() => ({
    links: [...document.querySelectorAll("a[href]")].map((a) => ({ raw: a.getAttribute("href"), url: String(a.href) })),
    own: [...document.querySelectorAll("[id], a[name]")].map((e) => e.id || e.getAttribute("name")),
  }));
  for (const { raw, url } of links) {
    let target;
    try { target = new URL(url); } catch { fail(day, path, "-", `link is not a URL: ${raw}`); continue; }
    if (target.origin !== config.origin) continue;
    const file = fileFor(dist, target.pathname);
    if (!file) {
      // not a second line for what the repo's check-links already named
      if (![raw, target.pathname].some((t) => reported.has(`${path} ${t}`))) fail(day, path, "-", `broken link: ${raw}`);
      continue;
    }
    let anchor = target.hash.slice(1);
    try { anchor = decodeURIComponent(anchor); } catch { /* looked up as written */ }
    if (!anchor || anchor === "top" || anchor.startsWith(":~:") || !file.endsWith(".html")) continue;
    if (scripted(config, target.pathname, anchor)) continue;
    if (target.pathname === new URL(page.url()).pathname && own.includes(anchor)) continue;
    if (!ids.has(file)) ids.set(file, new Set(await idsIn(page, readFileSync(file, "utf8"))));
    if (!ids.get(file).has(anchor)) fail(day, path, "-", `broken anchor: ${raw} (no element with id "${anchor}")`);
  }
}

const idsIn = (page, html) => page.evaluate(
  (source) => [...new DOMParser().parseFromString(source, "text/html").querySelectorAll("[id], a[name]")].map((e) => e.id || e.getAttribute("name")),
  html,
);

async function checkPage(context, o, config, dist, day, { path, file }, width, ids, reported) {
  const page = await context.newPage();
  const at = (what) => fail(day, path, width, what);
  page.on("console", (m) => {
    // a failed request is reported below by its address; an aborted outside request is this script's own doing
    if (m.type() !== "error" || m.text().startsWith("Failed to load resource")) return;
    if (!config.ignoreConsole.some((re) => new RegExp(re).test(m.text()))) at(`console error: ${m.text()}`);
  });
  page.on("pageerror", (e) => { if (!config.ignoreConsole.some((re) => new RegExp(re).test(e.message))) at(`page error: ${e.message}`); });
  const ownRequest = (request) => new URL(request.url()).origin === config.origin;
  page.on("response", (r) => { if (r.status() >= 400 && ownRequest(r.request())) at(`request failed: ${r.status()} ${new URL(r.url()).pathname}`); });
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText;
    if (ownRequest(r) && why !== "net::ERR_ABORTED") at(`request failed: ${why} ${new URL(r.url()).pathname}`);
  });
  try {
    await page.goto(config.origin + path, { waitUntil: "load", timeout: 30000 });
    await page.evaluate(async () => {
      for (const el of document.querySelectorAll('img[loading="lazy"], iframe[loading="lazy"]')) el.loading = "eager";
      const done = (img) => img.complete || new Promise((r) => { img.addEventListener("load", r); img.addEventListener("error", r); });
      await Promise.race([Promise.all([...document.images].map(done)), new Promise((r) => setTimeout(r, 5000))]);
      await document.fonts.ready;
    });
    await page.waitForTimeout(o.settle);

    // a main scroller that is not found would be taken for a widget's own, and hide every overflow inside it
    if (config.scroller && !(await page.$(config.scroller))) at(`the main scroller "${config.scroller}" of the config is not on the page`);
    const wide = async (note, known) => {
      const over = await page.evaluate(measureOverflow, config.scroller ?? null);
      // the same element reaching just as far is the fault already reported for the page as loaded
      if (over && !(known && known.reaches === over.reaches && known.widest[0] === over.widest[0])) {
        const what = over.scrolls ? "sideways scroll" : "cut off at the right edge";
        at(`${what}${note}: content reaches ${over.reaches}px in a ${over.width}px window (widest: ${over.widest.join(", ") || "unknown"})`);
      }
      return over;
    };
    const overAsLoaded = await wide("");

    const head = await page.evaluate(readHead);
    if (head.h1 !== 1) at(`${head.h1} h1 elements, expected 1`);
    if (!head.title) at("title is missing or empty");
    if (head.descriptions.length !== 1 || !head.descriptions[0]) at(`meta description: ${head.descriptions.length} tag(s), expected 1 with text`);
    const notFound = file.endsWith(`${sep}404.html`);
    const address = config.origin + path;
    if (!notFound && (head.canonicals.length !== 1 || head.canonicals[0] !== address)) {
      at(`canonical is ${head.canonicals.join(", ") || "missing"}, expected ${address}`);
    }

    // closed <details> hide their answers: open them, and look for overflow they cause
    const opened = await page.evaluate(() => {
      const closed = [...document.querySelectorAll("details:not([open])")];
      for (const d of closed) d.open = true;
      return closed.length;
    });
    if (opened) await wide(" with every <details> open", overAsLoaded);

    for (const problem of await page.evaluate(readFaq, config.faqQuestions)) at(problem);
    await checkLinks(page, config, dist, day, path, ids, reported);
  } catch (e) {
    at(`page could not be checked: ${e.message.split("\n")[0]}`);
  } finally {
    await page.close();
  }
}

// ---------- redirects ----------

async function checkRedirects(browser, o, config, dist, day, unchecked) {
  const file = join(o.repo, "vercel.json");
  const redirects = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")).redirects ?? []) : [];
  const pattern = /[:(*]/;
  const sources = new Set(redirects.map((r) => r.source));
  const page = await browser.newPage();
  for (const { source, destination } of redirects) {
    const at = (what) => fail(day, source, "-", `redirect to ${destination}: ${what}`);
    if (pattern.test(source)) { unchecked.add(`${source} (a pattern)`); continue; }
    if (fileFor(dist, source)) at("the source is also a built page, which the redirect hides");
    const url = new URL(destination, config.origin);
    if (url.origin !== config.origin) { unchecked.add(`${destination} (another site)`); continue; }
    if (sources.has(url.pathname)) { at("the destination is itself redirected (two hops)"); continue; }
    const target = fileFor(dist, url.pathname);
    if (!target) at("the destination is not a page of this build");
    else if (url.hash && !scripted(config, url.pathname, url.hash.slice(1)) && !(await idsIn(page, readFileSync(target, "utf8"))).includes(url.hash.slice(1))) {
      at(`no element with id "${url.hash.slice(1)}"`);
    }
  }
  await page.close();
}

// ---------- main ----------

async function main() {
  const started = Date.now();
  const o = parseArgs(process.argv.slice(2));
  const config = readConfig(o);
  if (!o.listDays && !existsSync(join(o.repo, "node_modules"))) die(`${o.repo} has no node_modules: install first`);

  // the work folder is deleted at the end, so it must be one this run fills from empty
  if (o.work && existsSync(o.work) && readdirSync(o.work).length) die(`--work ${o.work} is not empty`);
  let work = o.work ?? mkdtempSync(join(tmpdir(), "site-sweep-"));
  mkdirSync(work, { recursive: true });
  // the real path: the publish scripts compare it with their own file's, and do nothing when the two differ (macOS /var)
  work = realpathSync(work);
  if (work === o.repo || work.startsWith(o.repo + sep)) die("--work must be outside the repo");
  const cleanup = () => { if (!o.keep) rmSync(work, { recursive: true, force: true }); };
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { flush(); cleanup(); process.exit(2); });

  let browser;
  try {
    // --list-days needs no build, so no copy of node_modules
    copyTree(o.repo, work, [".git", "dist", ".astro", ".vercel", ...(o.listDays ? ["node_modules"] : [])]);
    const future = publishingDays(work, config, o.today);
    const allDays = o.days === "all" ? [o.today, ...future] : o.days === "future" ? future : o.days === "today" ? [o.today] : o.days.split(",");
    if (allDays.some((d) => !DAY_RE.test(d))) die("--days must be all, today, future or a list of YYYY-MM-DD");
    // a part by days needs no dates in the request, so a fixed check set keeps working as the schedule changes
    const days = o.split === "days" ? allDays.filter((_, i) => i % o.part[1] === o.part[0] - 1) : allDays;
    if (o.listDays) {
      console.log(days.join("\n"));
      console.error(`site-sweep: ${config.name}: today and ${future.length} future publishing day(s); ${days.length} selected`);
      flush();
      return failureCount ? 1 : 0;
    }
    // more parts than days: the others have them all. Green only while there are days, and nothing was wrong so far
    if (!days.length && allDays.length) {
      flush();
      console.log(`site-sweep: ${config.name}: nothing to check in this part (${o.part.join("/")}): all ${allDays.length} day(s) are in other parts; ${failureCount} failure(s)`);
      return failureCount ? 1 : 0;
    }

    const playwright = loadPlaywright(o);
    // the resolver rule is a second lock: nothing is found even if a request got past the router
    browser = await playwright.chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });

    const blocked = new Set();
    const unchecked = new Set();
    const excluded = new Set();
    let loads = 0;
    let pageCount = 0;
    const seconds = (from) => ((Date.now() - from) / 1000).toFixed(1);
    for (const day of days) {
      flush();
      const reported = new Set();
      let from = Date.now();
      if (!buildDay(o, config, work, day, reported)) continue;
      const buildTime = seconds(from);
      const dist = join(work, "dist");
      await checkRedirects(browser, o, config, dist, day, unchecked);

      let pages = pagesOf(dist, config, excluded);
      const all = pages.length;
      if (o.pages) {
        for (const p of o.pages) if (!pages.some((x) => x.path === p)) fail(day, p, "-", "asked for with --pages but not in the build");
        pages = pages.filter((p) => o.pages.includes(p.path));
      }
      if (o.split === "pages") pages = pages.filter((_, i) => i % o.part[1] === o.part[0] - 1);
      pages = pages.slice(0, o.maxPages);
      if (!pages.length) fail(day, "-", "-", "no page to check");
      pageCount += pages.length;

      from = Date.now();
      const ids = new Map();
      for (const width of o.widths) {
        const context = await newContext(browser, config, dist, width, offsetFor(day, o.today), blocked);
        for (const page of pages) {
          await checkPage(context, o, config, dist, day, page, width, ids, reported);
          loads++;
        }
        await context.close();
      }
      console.error(`site-sweep: ${day}: built in ${buildTime}s; ${pages.length} of ${all} pages x ${o.widths.length} widths in ${seconds(from)}s`);
    }

    if (!loads) fail("-", "-", "-", `no page was visited (--days ${o.days}: ${days.length} day(s))`);
    flush();
    if (excluded.size) console.log(`not checked: ${excluded.size} excluded page(s): ${[...excluded].sort().join(", ")}`);
    if (unchecked.size) console.log(`not checked: ${unchecked.size} redirect(s): ${[...unchecked].join(", ")}`);
    if (blocked.size) console.log(`blocked outside requests to: ${[...blocked].sort().join(", ")}`);
    console.log(`site-sweep: ${config.name}: ${days.length} day(s) [${days.join(", ")}], widths ${o.widths.join("/")}, part ${o.part.join("/")}: `
      + `${pageCount} pages checked, ${loads} page loads, ${failureCount} failure(s) in ${seconds(started)}s`);
    return failureCount ? 1 : 0;
  } finally {
    flush(); // nothing found is lost when the sweep itself breaks
    await browser?.close();
    cleanup();
  }
}

try {
  process.exitCode = await main();
} catch (e) {
  console.error(`site-sweep: ${e instanceof SweepError ? e.message : e.stack}`);
  process.exitCode = 2;
}
