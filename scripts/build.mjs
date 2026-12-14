// Builds the static site into dist/.
//
// Layout model (all computed here, at a fixed design width):
//  * Every owned thing is an "object": a book/collection, or a stack of single
//    issues from one series that share a status.
//  * The surface is a grid of cells. Each object owns one cell and sits in it at
//    real scale (24px = 1 inch), nudged and tilted by a random generator seeded
//    by its id. Objects are bigger than cells, so neighbours overlap.
//  * Cells are remembered in data/layout.json. An object keeps its place for good.
//    New or moved objects land on top of their status cluster, near the top of the
//    page, overlapping what's beneath. So adding a book or changing a status never
//    reshuffles anything else, and the newest thing is always on top.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import sharp from "sharp";
import { loadLibrary, loadDigital, ROOT } from "./lib.mjs";

const DIST = path.join(ROOT, "dist");
const SITE = path.join(ROOT, "site");
const LAYOUT_FILE = path.join(ROOT, "data", "layout.json");

const S = 24; // px per inch
const W = 1144; // design width of the surface
const COLS = 9;
const CW = W / COLS; // cell width
const CH = 184; // cell height
const Y0 = 96; // room at the top for the two handwritten notes
const LAYOUT_VERSION = 1;

// ---------- helpers ----------
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = hash(seed);
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const round = (v) => Math.round(v * 10) / 10;

// "A & A" -> "A" (the sheet repeats writer & artist when they're the same person)
function creatorOf(c) {
  if (!c) return "";
  const parts = c.split(" & ");
  if (parts.length === 2 && parts[0].trim() === parts[1].trim()) return parts[0].trim();
  return c;
}
function surname(c) {
  const first = creatorOf(c).split(/ & |, /)[0].trim();
  return first ? first.split(" ").slice(-1)[0] : "";
}
const SERIES_RE = /^(.*?)\s+#(\d+)\b\s*(.*)$/;
function seriesOf(title) {
  const m = title.match(SERIES_RE);
  return m ? { series: m[1].trim(), num: +m[2], edition: m[3].trim() } : { series: title, num: 0, edition: "" };
}

// ---------- data ----------
const items = loadLibrary();
const gen = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "generated.json"), "utf8")).items;
const digital = loadDigital();

const fileOrder = new Map(items.map((it, i) => [it.id, i]));
function rich(it) {
  const g = gen[it.id] || {};
  const trim = g.trim || { w: 6, h: 9 };
  const pages = g.pages?.n || it.pages || 250;
  const { series, num, edition } = seriesOf(it.title);
  return {
    id: it.id,
    t: it.title,
    a: creatorOf(it.creator),
    sur: surname(it.creator),
    type: it.type,
    fmt: it.format,
    st: it.status,
    isbn: it.isbn || "",
    edition: it.format === "single issue" ? edition : "",
    note: it.note || "",
    added: it.date_added || "2000-01-01",
    order: fileOrder.get(it.id),
    img: g.cover ? g.cover.replace(/^covers\//, "covers/") : "",
    sp: g.spine || "#6b6358",
    spf: g.spineText || "#f6f3ea",
    w: Math.round(trim.w * S),
    h: Math.round(trim.h * S),
    pages,
    series, num,
    single: it.format === "single issue",
  };
}
const all = items.map(rich);
const newer = (a, b) => (a.added === b.added ? a.order - b.order : a.added < b.added ? -1 : 1); // ascending: oldest first

// ---------- objects ----------
const objects = [];
for (const it of all.filter((x) => !x.single)) objects.push({ key: it.id, kind: "item", st: it.st, members: [it] });
const groups = new Map();
for (const it of all.filter((x) => x.single)) {
  const key = `stack:${slug(it.series)}:${slug(it.st)}`;
  if (!groups.has(key)) groups.set(key, { key, kind: "stack", st: it.st, series: it.series, members: [] });
  groups.get(key).members.push(it);
}
for (const g of groups.values()) {
  g.members.sort((a, b) => a.num - b.num || a.order - b.order);
  objects.push(g);
}
for (const o of objects) {
  const top = o.members[0];
  o.top = top;
  o.added = o.members.reduce((m, x) => (newer(m, x) < 0 ? x : m), o.members[0]).added;
  o.order = Math.max(...o.members.map((x) => x.order));
  o.w = top.w; o.h = top.h;
  o.label = o.kind === "stack" && o.members.length > 1 ? `${o.series}, ${o.members.length} issues` : `${top.t}${top.a ? " by " + top.a : ""}`;
}

// ---------- stable cell assignment ----------
const ZONES = {
  reading: { anchor: [0.9, 0.4], score: (c, r, a) => (c - a[0]) ** 2 + ((r - a[1]) * 1.3) ** 2 },
  "to read": { anchor: [COLS - 1.6, 0.6], score: (c, r, a) => ((c - a[0]) * 1.2) ** 2 + ((r - a[1]) * 0.75) ** 2 },
  finished: { anchor: [COLS / 2 - 0.5, 0], score: (c, r, a) => r * 100 + Math.abs(c - a[0]) },
};
let saved = { version: LAYOUT_VERSION, cols: COLS, cells: {} };
if (fs.existsSync(LAYOUT_FILE)) {
  const s = JSON.parse(fs.readFileSync(LAYOUT_FILE, "utf8"));
  if (s.version === LAYOUT_VERSION && s.cols === COLS) saved = s;
}
const taken = new Map(); // "c,r" -> key
const placed = new Map(); // key -> {c, r, st}
const liveKeys = new Set(objects.map((o) => o.key));
// keep existing placements whose object still exists and still has the same status
for (const [key, cell] of Object.entries(saved.cells)) {
  const o = objects.find((x) => x.key === key);
  if (!o || o.st !== cell.st) continue;
  if (cell.land) { placed.set(key, cell); continue; } // landed on top: owns no grid cell
  const k = `${cell.c},${cell.r}`;
  if (taken.has(k)) continue;
  taken.set(k, key);
  placed.set(key, cell);
}
// place the rest. Anything new to its cluster (a new item, or one whose status changed)
// lands ON TOP of that cluster, near the top of the page, overlapping what's beneath:
// like putting a book down on a pile. It doesn't take a grid cell, so nothing else moves.
// Each landing gets a sequence number; the newest is drawn above everything in its cluster.
const zoneOrder = { reading: 0, "to read": 1, finished: 2 };
let seq = saved.nextSeq || 1;
const landers = () => [...placed.values()].filter((p) => p.land);
const todo = objects
  .filter((o) => !placed.has(o.key))
  .sort((a, b) => zoneOrder[a.st] - zoneOrder[b.st] || (a.added < b.added ? -1 : a.added > b.added ? 1 : hash(a.key) - hash(b.key)));
for (const o of todo) {
  const a = ZONES[o.st].anchor;
  // the cluster's territory: half-cell points over cells its own status already holds
  const own = new Set([...placed.entries()].filter(([, p]) => !p.land && p.st === o.st).map(([, p]) => `${p.c},${p.r}`));
  const cand = [];
  for (let r = 0; r <= 3; r += 0.5) for (let c = 0; c <= COLS - 1; c += 0.5) {
    const near = own.has(`${Math.round(c)},${Math.round(r)}`) || Math.hypot(c - a[0], r - a[1]) <= 1;
    if (!near) continue;
    const crowd = landers().filter((p) => p.st === o.st && Math.hypot(p.c - c, p.r - r) < 0.8).length;
    cand.push({ c, r, s: Math.hypot(c - a[0], (r - a[1]) * 1.4) + crowd * 1.1 + rng(o.key + `:${c},${r}`)() * 0.3 });
  }
  cand.sort((x, y) => x.s - y.s);
  const pick = cand[0] || { c: a[0], r: a[1] };
  placed.set(o.key, { c: pick.c, r: pick.r, st: o.st, land: true, seq: seq++ });
}
const cellsOut = {};
for (const o of objects) cellsOut[o.key] = placed.get(o.key);
fs.writeFileSync(LAYOUT_FILE, JSON.stringify({ note: "Generated by scripts/build.mjs. Remembers where each thing sits so nothing reshuffles. Do not edit by hand.", version: LAYOUT_VERSION, cols: COLS, nextSeq: seq, cells: cellsOut }, null, 1) + "\n");

// ---------- positions: everything ----------
for (const o of objects) {
  const { c, r } = placed.get(o.key);
  const R = rng(o.key);
  const k = placed.get(o.key).land ? 0.3 : 1;
  const jx = (R() - 0.5) * CW * 0.55 * k, jy = (R() - 0.5) * CH * 0.45 * k;
  const cx = (c + 0.5) * CW + jx, cy = Y0 + (r + 0.5) * CH + jy;
  let rot = (R() - 0.5) * 8; // ±4°
  if (R() < 0.12) rot = (R() < 0.5 ? -1 : 1) * (5 + R() * 5); // a few more off
  if (o.st === "reading") rot *= 0.8;
  o.x = Math.round(Math.max(-6, Math.min(W - o.w + 6, cx - o.w / 2)));
  o.y = Math.round(Math.max(Y0 - 20, cy - o.h / 2));
  o.r = round(rot);
  o.tape = R() < 0.1 ? { x: round(15 + R() * 55), w: Math.round(54 + R() * 26), r: round((R() - 0.5) * 50) } : null;
}
// ensure about 1 tape per 10 objects
{
  const want = Math.max(1, Math.round(objects.length / 10));
  const withTape = objects.filter((o) => o.tape);
  const byHash = [...objects].sort((a, b) => hash(a.key + "tape") - hash(b.key + "tape"));
  for (const o of byHash) { if (withTape.length >= want) break; if (!o.tape) { const R = rng(o.key + "tape"); o.tape = { x: round(15 + R() * 55), w: Math.round(54 + R() * 26), r: round((R() - 0.5) * 50) }; withTape.push(o); } }
  for (const o of byHash.reverse()) { if (withTape.length <= want) break; if (o.tape) { o.tape = null; withTape.splice(withTape.indexOf(o), 1); } }
}
// z-order: finished by hash, to read by age (newest on top), reading above all.
// Within each cluster, things that landed on top sit above the rest, newest highest.
{
  const seqOf = (o) => placed.get(o.key).seq || 0;
  const byLanding = (rest) => (a, b) => seqOf(a) - seqOf(b) || rest(a, b);
  const fin = objects.filter((o) => o.st === "finished").sort(byLanding((a, b) => hash(a.key + "z") - hash(b.key + "z")));
  fin.forEach((o, i) => (o.z = 1 + i));
  const tbr = objects.filter((o) => o.st === "to read").sort(byLanding((a, b) => (a.added === b.added ? a.order - b.order : a.added < b.added ? -1 : 1)));
  tbr.forEach((o, i) => (o.z = 200 + i));
  objects.filter((o) => o.st === "reading").sort(byLanding(() => 0)).forEach((o, i) => (o.z = 400 + i));
}
const surfaceH = Math.max(...objects.map((o) => o.y + o.h)) + 50;

// ---------- positions: reading ----------
{
  const rd = objects.filter((o) => o.st === "reading").sort((a, b) => placed.get(a.key).c - placed.get(b.key).c || hash(a.key) - hash(b.key));
  const gap = 250;
  rd.forEach((o, i) => {
    const cx = W / 2 + (i - (rd.length - 1) / 2) * gap;
    const R = rng(o.key + "read");
    o.read = { x: Math.round(cx - o.w / 2), y: Y0 + 70 + Math.round(R() * 50), r: round((R() - 0.5) * 8) };
  });
}

// ---------- positions: to-read pile ----------
let pileNote = null;
{
  const tbr = objects.filter((o) => o.st === "to read").sort((a, b) => (a.added === b.added ? b.order - a.order : a.added > b.added ? -1 : 1)); // newest first
  const spine = (o) => {
    const len = Math.round(o.h * 1.3);
    const n = o.members.length;
    const t = o.kind === "stack" ? Math.max(22, n * 12) : Math.max(22, Math.round(o.top.pages * 0.0035 * S * 1.3));
    return { len, t };
  };
  const sizes = tbr.map(spine);
  const total = sizes.reduce((s, x) => s + x.t + 2, 0);
  const maxPile = Math.max(520, surfaceH - Y0 - 120);
  const piles = total > maxPile ? 2 : 1;
  // split newest-first list into piles, newest on top of the first pile
  const perPile = [[], []];
  let acc = 0;
  tbr.forEach((o, i) => { const p = piles === 2 && acc > total / 2 ? 1 : 0; perPile[p].push(i); acc += sizes[i].t + 2; });
  const centers = piles === 2 ? [W * 0.32, W * 0.68] : [W / 2];
  let tallest = 0;
  perPile.slice(0, piles).forEach((idxs, p) => {
    const h = idxs.reduce((s, i) => s + sizes[i].t + 2, 0);
    tallest = Math.max(tallest, h);
  });
  const bottom = Y0 + 30 + tallest;
  perPile.slice(0, piles).forEach((idxs, p) => {
    let y = bottom;
    // build from the bottom up: oldest at the bottom
    for (const i of [...idxs].reverse()) {
      const o = tbr[i], sz = sizes[i];
      const R = rng(o.key + "pile");
      y -= sz.t + 2;
      o.pile = { x: Math.round(centers[p] - sz.len / 2 + (R() - 0.5) * 34), y: Math.round(y), w: sz.len, h: sz.t, r: round((R() - 0.5) * 2.8), z: 600 + (tbr.length - i) };
    }
  });
  pileNote = { bottom };
}

// ---------- positions: finished grid ----------
// A tidy grid, alphabetical, nothing overlapping: each row sits on a common
// baseline, with a little jitter and tilt so it doesn't look machine-made.
{
  const fin = objects.filter((o) => o.st === "finished").sort((a, b) => (a.series || a.top.t).localeCompare(b.series || b.top.t, "en", { sensitivity: "base" }));
  const GCOLS = 6, cellW = W / GCOLS;
  let y = 44;
  for (let i = 0; i < fin.length; i += GCOLS) {
    const row = fin.slice(i, i + GCOLS);
    const rowH = Math.max(...row.map((o) => o.h));
    const inset = (GCOLS - row.length) * cellW / 2; // centre a short last row
    row.forEach((o, c) => {
      const R = rng(o.key + "grid");
      const cx = inset + (c + 0.5) * cellW;
      o.grid = { x: Math.round(cx - o.w / 2 + (R() - 0.5) * 6), y: Math.round(y + rowH - o.h + (R() - 0.5) * 4), r: round((R() - 0.5) * 3) };
    });
    y += rowH + 58;
  }
  // sanity check: no two finished objects may touch in the grid (with tilt slack)
  for (let a = 0; a < fin.length; a++) for (let b = a + 1; b < fin.length; b++) {
    const A = fin[a], B = fin[b], m = 6;
    const hit = A.grid.x - m < B.grid.x + B.w && B.grid.x - m < A.grid.x + A.w && A.grid.y - m < B.grid.y + B.h && B.grid.y - m < A.grid.y + A.h;
    if (hit) throw new Error(`finished grid overlap: ${A.key} / ${B.key}`);
  }
}

// ---------- notes ----------
function bbox(list, pick) {
  const xs = list.map((o) => pick(o));
  return { x0: Math.min(...xs.map((p) => p.x)), x1: Math.max(...xs.map((p) => p.x + p.w)), y0: Math.min(...xs.map((p) => p.y)) };
}
const rdObjs = objects.filter((o) => o.st === "reading");
const tbObjs = objects.filter((o) => o.st === "to read");
const notes = [];
if (rdObjs.length) {
  const b = bbox(rdObjs, (o) => ({ x: o.x, y: o.y, w: o.w }));
  notes.push({ kind: "nightstand", x: Math.max(0, b.x0 - 4), y: Math.max(0, b.y0 - 92) });
}
if (tbObjs.length) {
  const b = bbox(tbObjs, (o) => ({ x: o.x, y: o.y, w: o.w }));
  notes.push({ kind: "next", x: Math.min(W - 170, Math.max(0, (b.x0 + b.x1) / 2 - 110)), y: Math.max(0, b.y0 - 92) });
}

// ---------- digital list ----------
function digitalList() {
  const books = [], comics = new Map();
  for (const d of digital) {
    if (d.series) {
      const name = String(d.series).replace(/\s*\(.*\)\s*$/, "");
      const m = String(d.title).match(/#(\d+)/);
      if (!comics.has(name)) comics.set(name, { name, nums: [], other: [] });
      if (m) comics.get(name).nums.push(+m[1]); else comics.get(name).other.push(d.title);
    } else books.push({ t: String(d.title), a: String(d.author || "") });
  }
  const ranges = (nums) => {
    const n = [...new Set(nums)].sort((a, b) => a - b), out = [];
    for (let i = 0; i < n.length; i++) { let j = i; while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++; out.push(j > i ? `${n[i]}–${n[j]}` : `${n[i]}`); i = j; }
    return "#" + out.join(", ");
  };
  const out = books.map((b) => ({ t: b.t, a: b.a }));
  for (const c of comics.values()) {
    if (c.nums.length) out.push({ t: `${c.name} ${ranges(c.nums)}`, a: "" });
    for (const o of c.other) out.push({ t: o, a: "" });
  }
  return out.sort((a, b) => a.t.localeCompare(b.t, "en", { sensitivity: "base" }));
}

// ---------- last updated by hand ----------
// "last updated by hand": the last time a person (not the build bot) changed the list
// itself (library.yaml or digital.yaml), in Mumbai time. Code-only changes don't count.
function lastHandUpdate() {
  const fmt = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).format(d).replace(/\//g, ".");
  const human = (cmd) => {
    const log = execSync(cmd, { cwd: ROOT, encoding: "utf8" }).trim().split("\n").filter(Boolean);
    const hit = log.map((l) => l.split("|")).find(([an]) => !/github-actions|\[bot\]/i.test(an));
    return hit ? new Date(+hit[1] * 1000) : null;
  };
  try {
    const d = human('git log -n 200 --format="%an|%ct" -- data/library.yaml data/digital.yaml') || human('git log -n 50 --format="%an|%ct"');
    if (d) return fmt(d);
  } catch {}
  return fmt(new Date());
}

// ---------- html ----------
const shadow = (o) => {
  const t = o.top.single ? 1 : Math.max(2, Math.min(7, Math.round((o.top.pages * 0.0035 * S) / 2.5)));
  return `${t}px ${t}px 0 0 #f4f1ea, ${t}px ${t}px 0 1px #b3ab9a, ${t + 2}px ${t + 3}px 0 1px rgba(0,0,0,.13)`;
};
const thumb = (img) => img.replace(/^covers\//, "covers/thumb/");
function coverLayer(it, extraStyle = "") {
  if (it.img) return `<img class="layer cover" src="${esc(thumb(it.img))}" alt="" decoding="async" style="${extraStyle}">`;
  return `<div class="layer cover blank" style="background:${it.sp};color:${it.spf};${extraStyle}"><span>${esc(it.t)}</span><em>${esc(it.a)}</em></div>`;
}
function objectHtml(o) {
  const it = o.top;
  const n = o.members.length;
  const fan = [];
  if (o.kind === "stack" && n > 1) {
    const R = rng(o.key + "fan");
    o.members.slice(1, 4).reverse().forEach((m, i) => {
      const k = Math.min(n - 1, 3) - i;
      fan.push(`<div class="fan" aria-hidden="true" style="transform:translate(${round(k * (5 + R() * 4))}px,${round(-k * (2 + R() * 3))}px) rotate(${round(k * (2.5 + R() * 2.5) * (R() < 0.5 ? -1 : 1))}deg)">${coverLayer(m, `box-shadow:${shadow(o)}`)}<div class="bag"></div></div>`);
    });
  }
  const pileLabel = o.kind === "stack" ? (n > 1 ? `${o.series} #${o.members[0].num}–${o.members[n - 1].num}` : it.t) : it.t;
  const pileSur = o.kind === "stack" ? (n > 1 ? `×${n}` : (it.sur || "").toUpperCase()) : (it.sur || "").toUpperCase();
  return `<button class="obj${o.kind === "stack" ? " stack" : ""}" type="button" data-key="${esc(o.key)}" data-st="${esc(o.st)}" aria-label="${esc(o.label)}, ${esc(o.st)}" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px;transform:rotate(${o.r}deg);z-index:${o.z};--w:${o.w}px;--ar:${o.w}/${o.h};--mr:${o.r}deg">
<div class="lift">${fan.join("")}
${coverLayer(it, `box-shadow:${shadow(o)}`)}
${it.single ? '<div class="bag"></div>' : ""}
<div class="layer spine" aria-hidden="true" style="background:${it.sp};color:${it.spf}"><span class="mono st">${esc(pileLabel)}</span><span class="mono ss">${esc(pileSur)}</span></div>
${o.kind === "stack" && n > 1 ? `<span class="mono count" aria-hidden="true">×${n}</span>` : ""}
${o.tape ? `<div class="tape" style="left:${o.tape.x}%;top:-11px;width:${o.tape.w}px;transform:rotate(${o.tape.r}deg)"></div>` : ""}
</div></button>`;
}

const notesHtml = notes.map((n) => n.kind === "nightstand"
  ? `<div class="note" data-note="all" aria-hidden="true" style="left:${n.x}px;top:${n.y}px"><span class="hand" style="font-size:30px">on the nightstand</span><svg width="46" height="60" viewBox="0 0 46 60" fill="none" stroke="#1f3fb8" stroke-width="2" stroke-linecap="round"><path d="M4 8 C 26 6, 38 22, 36 54"/><path d="M28 46 L36 56 L42 45"/></svg></div>`
  : `<div class="note" data-note="all" aria-hidden="true" style="left:${n.x}px;top:${n.y}px"><span class="hand" style="font-size:30px">next up</span><svg width="46" height="60" viewBox="0 0 46 60" fill="none" stroke="#1f3fb8" stroke-width="2" stroke-linecap="round"><path d="M4 8 C 26 6, 38 22, 36 54"/><path d="M28 46 L36 56 L42 45"/></svg></div>`).join("\n");

const data = {
  W, surfaceH, Y0,
  objects: Object.fromEntries(objects.map((o) => [o.key, {
    st: o.st, kind: o.kind, series: o.series || "",
    x: o.x, y: o.y, w: o.w, h: o.h, r: o.r, z: o.z,
    read: o.read || null, pile: o.pile || null, grid: o.grid || null,
    members: o.members.map((m) => ({ id: m.id, t: m.t, a: m.a, fmt: m.fmt, st: m.st, isbn: m.isbn, edition: m.edition, note: m.note, img: m.img, w: m.w, h: m.h, single: m.single, sp: m.sp, spf: m.spf, pages: m.pages })),
  }])),
};

const template = fs.readFileSync(path.join(SITE, "index.html"), "utf8");
const digitalHtml = digitalList().map((d) => `<li>${esc(d.t)}${d.a ? `, <span class="it">${esc(d.a)}</span>` : ""}</li>`).join("\n");
const html = template
  .replace("{{UPDATED}}", lastHandUpdate())
  .replace("{{SURFACE_H}}", String(surfaceH))
  .replace("{{NOTES}}", notesHtml)
  .replace("{{OBJECTS}}", objects.map(objectHtml).join("\n"))
  .replace("{{DIGITAL}}", digitalHtml)
  .replace("{{COUNTS}}", `${items.length} things on the shelf`)
  .replace("{{DATA}}", JSON.stringify(data).replace(/</g, "\\u003c"));

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, "covers"), { recursive: true });
fs.writeFileSync(path.join(DIST, "index.html"), html);
for (const f of ["style.css", "app.js"]) fs.copyFileSync(path.join(SITE, f), path.join(DIST, f));
fs.mkdirSync(path.join(DIST, "covers", "thumb"), { recursive: true });
await Promise.all(all.filter((it) => it.img).map(async (it) => {
  fs.copyFileSync(path.join(ROOT, it.img), path.join(DIST, it.img));
  await sharp(path.join(ROOT, it.img)).resize({ height: Math.min(900, Math.round(it.h * 2.2)) }).webp({ quality: 78 }).toFile(path.join(DIST, thumb(it.img)));
}));
fs.writeFileSync(path.join(DIST, ".nojekyll"), "");
console.log(`built dist/: ${objects.length} objects (${items.length} items), surface ${W}×${surfaceH}px`);
