// Cover pipeline: fetches a cover for every item in data/library.yaml,
// trims borders, saves covers/<id>.webp, works out spine colours,
// fills missing trim sizes and page counts, and writes
// data/generated.json + cover-report.md.
//
//   node scripts/covers.mjs                 fetch only new or changed items
//   node scripts/covers.mjs --retry-failed  also retry items that failed before
//   node scripts/covers.mjs --force         refetch everything
//   node scripts/covers.mjs --only=id1,id2  refetch just these ids
//
// Optional env: GOOGLE_BOOKS_API_KEY (the anonymous Google Books quota is often used up).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { loadLibrary, ROOT } from "./lib.mjs";

const PIPELINE_VERSION = 5;
const COVERS_DIR = path.join(ROOT, "covers");
const FALLBACK_DIR = path.join(COVERS_DIR, "fallback");
const MANUAL_DIR = path.join(COVERS_DIR, "manual"); // your own images: always win, nothing is fetched
const GEN_FILE = path.join(ROOT, "data", "generated.json");
const REPORT_FILE = path.join(ROOT, "cover-report.md");
const UA = "Mozilla/5.0 (compatible; earmarked-covers/1.0)";
const TARGET_H = 900;
const MIN_H = 350; // fetched images shorter than this are "tiny" and rejected
const MIN_H_FALLBACK = 150; // the hand-collected fallbacks are allowed to be small
const LOWRES_H = 700; // accepted but flagged
const RETRY_AFTER_DAYS = 7;

const args = process.argv.slice(2);
const FORCE = args.includes("--force");
const RETRY_FAILED = args.includes("--retry-failed");
const ONLY = (args.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const GKEY = process.env.GOOGLE_BOOKS_API_KEY || "";

// ---------- trim size + page rules (from the brief) ----------
const FORMAT_TRIM = {
  "single issue": [6.625, 10.25],
  "compact edition": [5.5, 8.25],
  "paperback collection": [6.625, 10.2],
  "hardcover collection": [6.625, 10.2],
  "manga volume": [5, 7.5],
};
const PROSE_TRIM = { paperback: [5.1, 7.8], hardcover: [6.1, 9.25] };

// ---------- small helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hostLast = new Map();
async function politeFetch(url, opts = {}) {
  const host = new URL(url).host;
  const wait = (hostLast.get(host) || 0) + 400 - Date.now();
  hostLast.set(host, Date.now() + Math.max(0, wait));
  if (wait > 0) await sleep(wait);
  return fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(25000),
    ...opts,
    headers: { "user-agent": UA, accept: "*/*", ...(opts.headers || {}) },
  });
}

async function getJson(url) {
  const r = await politeFetch(url, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Downloads url; if it is an HTML page, follows its og:image once.
async function getImageBuffer(url, depth = 0) {
  const r = await politeFetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}${r.status === 403 ? " (blocked)" : ""}`);
  const ct = r.headers.get("content-type") || "";
  const buf = Buffer.from(await r.arrayBuffer());
  if (ct.includes("text/html")) {
    if (depth > 0) throw new Error("page, not an image");
    const html = buf.toString("utf8");
    if (/Just a moment|cf_chl_opt/.test(html)) throw new Error("blocked by bot check");
    const m =
      html.match(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (!m) throw new Error("page has no og:image");
    const img = new URL(m[1].replace(/&amp;/g, "&"), url).href;
    const out = await getImageBuffer(img, depth + 1);
    return { ...out, viaPage: true, finalUrl: img };
  }
  return { buf, finalUrl: url };
}

function hashKey(it) {
  const relevant = {
    v: PIPELINE_VERSION,
    isbn: it.isbn || "",
    locg: it.locg || "",
    cover_url: it.cover_url || "",
    type: it.type,
    format: it.format,
    title: it.title,
    trim: it.trim || "",
    pages: it.pages || "",
    fallback: fallbackFile(it.id) ? fs.statSync(fallbackFile(it.id)).size : 0,
    manual: manualFile(it.id) ? fs.statSync(manualFile(it.id)).size : 0,
  };
  return crypto.createHash("sha1").update(JSON.stringify(relevant)).digest("hex").slice(0, 12);
}

function findImage(dir, id) {
  for (const ext of [".png", ".jpg", ".jpeg", ".webp", ".PNG", ".JPG", ".JPEG", ".WEBP"]) {
    const p = path.join(dir, id + ext);
    if (fs.existsSync(p)) return p;
  }
  return null;
}
const fallbackFile = (id) => findImage(FALLBACK_DIR, id);
const manualFile = (id) => findImage(MANUAL_DIR, id);

// ---------- image processing ----------
// Returns { img: sharp pipeline input buffer (trimmed, flattened), w, h, flags } or throws.
async function prepare(buf, it, minH = MIN_H) {
  const flags = [];
  let base = await sharp(buf, { failOn: "none" }).rotate().flatten({ background: "#ffffff" }).png().toBuffer();
  let meta = await sharp(base).metadata();
  if (meta.height < minH || meta.width < minH * 0.5) throw new Error(`tiny image (${meta.width}×${meta.height})`);

  // trim any white or flat border (uses the corner colour as the border colour)
  try {
    const trimmed = await sharp(base).trim({ threshold: 22 }).toBuffer({ resolveWithObject: true });
    const tw = trimmed.info.width, th = trimmed.info.height;
    if (tw >= meta.width * 0.4 && th >= meta.height * 0.6) {
      if (tw < meta.width - 2 || th < meta.height - 2) flags.push("trimmed border");
      base = await sharp(trimmed.data).png().toBuffer();
      meta = { width: tw, height: th };
    } else {
      flags.push("border trim skipped (would cut too much)");
    }
  } catch {
    /* nothing to trim */
  }

  // wraparound covers: keep the front (right half)
  let ar = meta.width / meta.height;
  if (ar > 1.05) {
    if (/wrap/i.test(it.title)) {
      base = await sharp(base).extract({ left: Math.floor(meta.width / 2), top: 0, width: Math.ceil(meta.width / 2), height: meta.height }).png().toBuffer();
      meta = { width: Math.ceil(meta.width / 2), height: meta.height };
      ar = meta.width / meta.height;
      flags.push("wraparound: kept the right (front) half");
    } else {
      throw new Error(`not cover-shaped (${meta.width}×${meta.height})`);
    }
  }
  if (ar < 0.45 || ar > 0.95) throw new Error(`not cover-shaped (${meta.width}×${meta.height})`);
  if (meta.height < minH) throw new Error(`tiny after trim (${meta.width}×${meta.height})`);

  // placeholder check: nearly flat images are placeholders
  const st = await sharp(base).stats();
  const sd = st.channels.slice(0, 3).reduce((a, c) => a + c.stdev, 0) / 3;
  if (sd < 12) throw new Error("looks like a placeholder (almost no detail)");
  // "Cover coming soon" style placeholders: almost all white, no colour at all
  {
    const { data } = await sharp(base).resize(64, 96, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let white = 0, colour = 0;
    for (let i = 0; i < data.length; i += 3) {
      const mx = Math.max(data[i], data[i + 1], data[i + 2]), mn = Math.min(data[i], data[i + 1], data[i + 2]);
      if (mn > 215) white++;
      if (mx > 40 && (mx - mn) / mx > 0.25) colour++;
    }
    const n = data.length / 3;
    if (white / n > 0.85 && colour / n < 0.01) throw new Error("placeholder image (\"cover coming soon\")");
  }
  if (meta.height < LOWRES_H) flags.push(`low resolution (${meta.width}×${meta.height})`);
  return { base, w: meta.width, h: meta.height, flags };
}

async function writeCover(id, base) {
  const out = path.join(COVERS_DIR, id + ".webp");
  const info = await sharp(base)
    .resize({ height: TARGET_H, withoutEnlargement: false })
    .webp({ quality: 82 })
    .toFile(out);
  return { file: `covers/${id}.webp`, w: info.width, h: info.height };
}

// dominant colour of the left (spine-side) edge
async function spineColour(base) {
  const meta = await sharp(base).metadata();
  const sw = Math.max(2, Math.round(meta.width * 0.05));
  const { data, info } = await sharp(base)
    .extract({ left: 0, top: 0, width: sw, height: meta.height })
    .resize({ width: 8, height: 120, fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const bins = new Map();
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const k = `${r >> 4},${g >> 4},${b >> 4}`;
    const e = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += b;
    bins.set(k, e);
  }
  const top = [...bins.values()].sort((a, b) => b.n - a.n)[0];
  const rgb = [top.r / top.n, top.g / top.n, top.b / top.n].map((v) => Math.round(v));
  const hex = "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
  return { spine: hex, spineText: readableOn(rgb) };
}

function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function readableOn(rgb) {
  const L = lum(rgb);
  const dark = [0x1b, 0x1a, 0x17], light = [0xf6, 0xf3, 0xea];
  const c = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return c(L, lum(dark)) >= c(L, lum(light)) ? "#1b1a17" : "#f6f3ea";
}

// ---------- sources ----------
async function fromOpenLibrary(isbn) {
  const { buf, finalUrl } = await getImageBuffer(`https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`);
  return { buf, url: finalUrl, source: "Open Library" };
}

const gbCache = new Map();
async function googleVolume(isbn) {
  if (gbCache.has(isbn)) return gbCache.get(isbn);
  const p = (async () => {
    const key = GKEY ? `&key=${GKEY}` : "";
    const j = await getJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}${key}`);
    if (!j.items?.length) throw new Error("no Google Books match");
    let v = j.items[0];
    try { v = await getJson(`https://www.googleapis.com/books/v1/volumes/${v.id}${GKEY ? `?key=${GKEY}` : ""}`); } catch {}
    return v;
  })();
  gbCache.set(isbn, p);
  return p;
}
async function fromGoogle(isbn) {
  const v = await googleVolume(isbn);
  const links = v.volumeInfo?.imageLinks || {};
  const cands = [];
  const any = links.extraLarge || links.large || links.medium || links.small || links.thumbnail;
  if (!any) throw new Error("Google Books has no image");
  cands.push(`https://books.google.com/books/content?id=${v.id}&printsec=frontcover&img=1&zoom=0&source=gbs_api`);
  for (const k of ["extraLarge", "large", "medium"]) if (links[k]) cands.push(links[k].replace(/^http:/, "https:").replace(/&edge=curl/, ""));
  let lastErr;
  for (const u of cands) {
    try { const { buf, finalUrl } = await getImageBuffer(u); return { buf, url: finalUrl, source: "Google Books" }; } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

// Penguin Random House serves covers for everything it distributes (DC, Marvel, Penguin…).
async function fromPRH(isbn) {
  let lastErr;
  for (const size of ["tif", "700jpg"]) {
    try {
      const { buf, finalUrl } = await getImageBuffer(`https://images.penguinrandomhouse.com/cover/${size}/${isbn}`);
      return { buf, url: finalUrl, source: "Penguin Random House" };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function fromUrl(url, label) {
  const prh = url.match(/^https:\/\/images\.penguinrandomhouse\.com\/cover\/(?:[a-z0-9]+\/)?(\d{13})/);
  if (prh) url = `https://images.penguinrandomhouse.com/cover/tif/${prh[1]}`;
  const { buf, finalUrl, viaPage } = await getImageBuffer(url);
  return { buf, url: finalUrl, source: label, viaPage };
}

// ---------- metadata (pages + dimensions) from ISBN ----------
const olCache = new Map();
async function openLibraryEdition(isbn) {
  if (!olCache.has(isbn)) olCache.set(isbn, getJson(`https://openlibrary.org/isbn/${isbn}.json`).catch(() => null));
  return olCache.get(isbn);
}
function parseDims(str) {
  if (!str) return null;
  const m = str.match(/([\d.]+)\s*x\s*([\d.]+)(?:\s*x\s*([\d.]+))?\s*(inches|inch|in|centimeters|cm|mm)?/i);
  if (!m) return null;
  let a = +m[1], b = +m[2];
  const unit = (m[4] || "inches").toLowerCase();
  const k = unit.startsWith("c") ? 1 / 2.54 : unit === "mm" ? 1 / 25.4 : 1;
  a *= k; b *= k;
  const w = Math.min(a, b), h = Math.max(a, b);
  return sane(w, h) ? [round2(w), round2(h)] : null;
}
const round2 = (v) => Math.round(v * 100) / 100;
const sane = (w, h) => w >= 3.5 && w <= 9.5 && h >= 6 && h <= 12.5 && w < h;

async function lookupDims(isbn) {
  const ed = await openLibraryEdition(isbn);
  const d = parseDims(ed?.physical_dimensions);
  if (d) return { v: d, source: "Open Library" };
  try {
    const v = await googleVolume(isbn);
    const dm = v.volumeInfo?.dimensions;
    if (dm?.height && dm?.width) {
      const h = parseFloat(dm.height), w = parseFloat(dm.width);
      const k = /cm/.test(dm.height) ? 1 / 2.54 : 1;
      if (sane(w * k, h * k)) return { v: [round2(w * k), round2(h * k)], source: "Google Books" };
    }
  } catch {}
  return null;
}
async function lookupPages(isbn) {
  const ed = await openLibraryEdition(isbn);
  if (ed?.number_of_pages > 0) return { n: ed.number_of_pages, source: "Open Library" };
  try {
    const v = await googleVolume(isbn);
    if (v.volumeInfo?.pageCount > 0) return { n: v.volumeInfo.pageCount, source: "Google Books" };
  } catch {}
  return null;
}

// ---------- per-item work ----------
function isProse(it) {
  return it.type === "book";
}

async function resolveTrim(it, notes) {
  if (it.trim) {
    const m = String(it.trim).match(/([\d.]+)\s*[x×]\s*([\d.]+)/);
    if (m) return { w: +m[1], h: +m[2], source: "library.yaml" };
    notes.push(`trim "${it.trim}" not understood, used a default`);
  }
  if (FORMAT_TRIM[it.format]) {
    const [w, h] = FORMAT_TRIM[it.format];
    if (it.format === "compact edition" && !/DC Compact|Oni Compact/i.test(it.title))
      notes.push("compact edition that isn't DC/Oni: used the DC/Oni compact size");
    return { w, h, source: `default for ${it.format}` };
  }
  // paperback / hardcover
  if (it.isbn) {
    const d = await lookupDims(it.isbn);
    if (d) return { w: d.v[0], h: d.v[1], source: `${d.source} (ISBN)` };
  }
  if (isProse(it) && PROSE_TRIM[it.format]) {
    const [w, h] = PROSE_TRIM[it.format];
    return { w, h, source: `default for prose ${it.format}` };
  }
  const [w, h] = FORMAT_TRIM["paperback collection"];
  notes.push(`${it.type} in ${it.format}: no publisher size found, used the collection size`);
  return { w, h, source: "default (collection size)" };
}

async function resolvePages(it) {
  if (it.pages) return { n: +it.pages, source: "library.yaml" };
  if (it.format === "single issue") return { n: 32, source: "default for single issue" };
  if (it.isbn) {
    const p = await lookupPages(it.isbn);
    if (p) return { n: p.n, source: `${p.source} (ISBN)` };
  }
  return { n: 250, source: "default (nothing found)" };
}

function sourcesFor(it) {
  const s = [];
  const isbnSources = it.isbn
    ? [["Open Library", () => fromOpenLibrary(it.isbn)], ["Google Books", () => fromGoogle(it.isbn)], ["Penguin Random House", () => fromPRH(it.isbn)]]
    : [];
  if (it.type === "comic") {
    if (it.cover_url) s.push(["sheet cover url", () => fromUrl(it.cover_url, "sheet cover url")]);
    if (it.locg) s.push(["League of Comic Geeks", () => fromUrl(it.locg, "League of Comic Geeks")]);
    s.push(...isbnSources);
  } else {
    s.push(...isbnSources);
    if (it.cover_url) s.push(["sheet cover url", () => fromUrl(it.cover_url, "sheet cover url")]);
  }
  return s;
}

async function processItem(it) {
  const notes = [];
  const attempts = [];
  let chosen = null;

  // Sources are tried in the brief's order. The first one that is sharp enough wins;
  // if none is, the largest usable one is kept (and flagged as low resolution).
  const manual = manualFile(it.id);
  const srcs = manual
    ? [["your image (covers/manual)", async () => ({ buf: fs.readFileSync(manual), url: path.relative(ROOT, manual), source: "your image (covers/manual)", minH: MIN_H_FALLBACK })]]
    : sourcesFor(it);
  for (const [label, fn] of srcs) {
    try {
      const got = await fn();
      const prep = await prepare(got.buf, it, got.minH);
      const cand = { ...got, ...prep };
      if (!chosen || cand.h > chosen.h) chosen = cand;
      if (prep.h >= LOWRES_H) { attempts.push(`${label}: ok`); break; }
      attempts.push(`${label}: ok but low-res (${prep.w}×${prep.h})`);
    } catch (e) {
      attempts.push(`${label}: ${e.message}`);
    }
  }
  if (!manual && !it.locg && it.type === "comic") attempts.push("League of Comic Geeks: no issue link in library.yaml (site search is behind a bot check)");

  let usedFallback = false;
  if (!chosen) {
    const fb = fallbackFile(it.id);
    if (fb) {
      try {
        const prep = await prepare(fs.readFileSync(fb), it, MIN_H_FALLBACK);
        chosen = { ...prep, source: "fallback (covers/fallback)", url: path.relative(ROOT, fb) };
        usedFallback = true;
      } catch (e) {
        attempts.push(`fallback: ${e.message}`);
      }
    }
  }

  const rec = { key: hashKey(it), checkedAt: new Date().toISOString(), attempts, notes };
  if (chosen) {
    const out = await writeCover(it.id, chosen.base);
    Object.assign(rec, await spineColour(chosen.base));
    rec.cover = out.file;
    rec.coverPx = [out.w, out.h];
    rec.coverSource = chosen.source;
    rec.coverUrl = chosen.url;
    rec.ok = !usedFallback;
    rec.fallback = usedFallback;
    notes.push(...chosen.flags);
    if (chosen.viaPage) notes.push("cover url was a web page; used its preview image");
  } else {
    rec.ok = false;
    rec.cover = null;
    const old = path.join(COVERS_DIR, it.id + ".webp");
    if (fs.existsSync(old)) fs.unlinkSync(old);
  }

  rec.trim = await resolveTrim(it, notes);
  rec.pages = await resolvePages(it);

  if (rec.cover) {
    const coverAr = rec.coverPx[0] / rec.coverPx[1];
    const trimAr = rec.trim.w / rec.trim.h;
    const diff = Math.abs(coverAr - trimAr) / trimAr;
    if (diff > 0.08) notes.push(`cover shape differs from trim size by ${Math.round(diff * 100)}% (wrong image or wrong size?)`);
  }
  return rec;
}

// ---------- report ----------
function writeReport(items, gen) {
  const L = [];
  const rows = items.map((it) => ({ it, g: gen.items[it.id] }));
  const failed = rows.filter((r) => !r.g.cover);
  const fallback = rows.filter((r) => r.g.fallback);
  const variant = rows.filter((r) => r.g.cover && r.it.format === "single issue" && /variant|cover [a-z]\b|printing|facsimile/i.test(r.it.title));
  const flagged = rows.filter((r) => r.g.cover && r.g.notes.some((n) => /differs|wraparound|skipped|web page|isn't DC|no publisher size/.test(n)));
  const lowres = rows.filter((r) => r.g.cover && r.g.notes.some((n) => /low resolution/.test(n)));
  const trimDefault = rows.filter((r) => /default/.test(r.g.trim.source) && !/single issue|compact edition|collection|manga/.test(r.g.trim.source));
  const pageDefault = rows.filter((r) => r.g.pages.source === "default (nothing found)");
  const bySource = {};
  for (const r of rows) if (r.g.cover) bySource[r.g.coverSource] = (bySource[r.g.coverSource] || 0) + 1;

  L.push("# Cover report", "");
  L.push(`Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by \`scripts/covers.mjs\`. Nothing here is invented: every value says where it came from in \`data/generated.json\`.`, "");
  L.push(`**${rows.length} items.** ${rows.length - failed.length} have a cover, ${failed.length} don't. ${fallback.length} of the covers are the old fallback images because every fetch failed.`, "");
  L.push("Covers by source: " + Object.entries(bySource).map(([k, v]) => `${k} ${v}`).join(" · "), "");

  const sec = (title, list, fmt, intro) => {
    L.push(`## ${title} (${list.length})`, "");
    if (intro) L.push(intro, "");
    if (!list.length) L.push("None.", "");
    else { for (const r of list) L.push(fmt(r)); L.push(""); }
  };
  const name = (r) => `**${r.it.title}** (\`${r.it.id}\`)`;
  sec("No cover", failed, (r) => `- ${name(r)}: ${r.g.attempts.join("; ") || "no ISBN, cover url or fallback"}`);
  sec("Using an old fallback image", fallback, (r) => `- ${name(r)}: ${r.g.attempts.filter((a) => !/ok$/.test(a)).join("; ")}`,
    "Every fresh fetch failed, so these use the rough images from the handoff. Worth replacing.");
  sec("Variants and printings to eyeball", variant, (r) => `- ${name(r)}: from ${r.g.coverSource}${r.it.id.startsWith("daredevil-1-") ? ". **Blind bag: check it is the Marvel Rivals cover you own.**" : ""}`,
    "League of Comic Geeks is behind a bot check, so variant covers could not be matched there. These came from the sheet's cover url. Check each matches your copy.");
  sec("Other things that look uncertain", flagged, (r) => `- ${name(r)}: ${r.g.notes.filter((n) => !/^trimmed border$|low resolution/.test(n)).join("; ")}`);
  sec("Low resolution (fine on the collage, soft when opened)", lowres, (r) => `- ${name(r)}: ${r.g.coverPx ? "" : ""}${r.g.notes.find((n) => /low resolution/.test(n)).replace("low resolution ", "")} from ${r.g.coverSource}`,
    "No source had a cover at least 700px tall. A better `cover_url:` fixes any of these.");
  sec("Prose trim sizes that are defaults", trimDefault, (r) => `- ${name(r)}: ${r.g.trim.w}×${r.g.trim.h} in (${r.g.trim.source})`,
    "No publisher dimensions were found for these ISBNs, so the brief's defaults were used.");
  sec("Page counts that are the 250 default", pageDefault, (r) => `- ${name(r)}`);
  L.push("## How to fix", "", "- Wrong or missing cover: add or change `cover_url:` on that item in `data/library.yaml` and push. Only that item is refetched.", "- Or drop an image named `<id>.jpg` into `covers/fallback/`; it is used when fetching fails.", "- Run `npm run covers -- --retry-failed` to retry everything that failed.", "");
  fs.writeFileSync(REPORT_FILE, L.join("\n"));
}

// ---------- main ----------
async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } }));
}

async function main() {
  const items = loadLibrary();
  fs.mkdirSync(COVERS_DIR, { recursive: true });
  const gen = fs.existsSync(GEN_FILE) ? JSON.parse(fs.readFileSync(GEN_FILE, "utf8")) : { items: {} };
  const ids = new Set(items.map((i) => i.id));
  for (const id of Object.keys(gen.items)) if (!ids.has(id)) {
    delete gen.items[id];
    const f = path.join(COVERS_DIR, id + ".webp");
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }

  const todo = items.filter((it) => {
    if (ONLY.length) return ONLY.includes(it.id);
    if (FORCE) return true;
    const g = gen.items[it.id];
    if (!g || g.key !== hashKey(it)) return true;
    if (g.cover && !fs.existsSync(path.join(ROOT, g.cover))) return true;
    if (!g.ok) {
      if (RETRY_FAILED) return true;
      const age = (Date.now() - Date.parse(g.checkedAt)) / 864e5;
      return age > RETRY_AFTER_DAYS;
    }
    return false;
  });
  console.log(`${items.length} items, ${todo.length} to (re)fetch`);
  let done = 0;
  await pool(todo, 6, async (it) => {
    try {
      gen.items[it.id] = await processItem(it);
    } catch (e) {
      console.error(`  ${it.id}: unexpected error ${e.stack}`);
      return;
    }
    const g = gen.items[it.id];
    console.log(`  [${++done}/${todo.length}] ${it.id}: ${g.cover ? g.coverSource : "NO COVER"}`);
  });

  const ordered = { note: "Generated by scripts/covers.mjs. Do not edit by hand.", items: {} };
  for (const it of items) if (gen.items[it.id]) ordered.items[it.id] = gen.items[it.id];
  fs.writeFileSync(GEN_FILE, JSON.stringify(ordered, null, 1) + "\n");
  writeReport(items, ordered);
  console.log("wrote data/generated.json and cover-report.md");
}

main().catch((e) => { console.error(e); process.exit(1); });
