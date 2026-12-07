// Builds contact-sheet.jpg: every item's cover in library order, labelled,
// with problems marked in red. For eyeballing the cover pipeline's output.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { loadLibrary, ROOT } from "./lib.mjs";

const gen = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "generated.json"), "utf8")).items;
const items = loadLibrary();
const COLS = 12, CW = 150, CH = 290, IMG_H = 210, PAD = 16, HEAD = 70;
const rows = Math.ceil(items.length / COLS);
const W = COLS * CW + PAD * 2, H = rows * CH + PAD * 2 + HEAD;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const wrap = (s, n) => { const out = []; let line = ""; for (const w of String(s).split(" ")) { if ((line + " " + w).trim().length > n) { out.push(line.trim()); line = w; } else line += " " + w; } out.push(line.trim()); return out; };

const comps = [];
const svgParts = [`<text x="${PAD}" y="42" font-family="Times New Roman" font-size="30" font-weight="bold">earmarked · contact sheet</text>`,
  `<text x="${PAD + 380}" y="42" font-family="Courier New" font-size="14" fill="#555">${items.length} items · red = no cover / fallback · orange = low-res or shape mismatch</text>`];

for (let i = 0; i < items.length; i++) {
  const it = items[i], g = gen[it.id] || {};
  const x = PAD + (i % COLS) * CW, y = PAD + HEAD + Math.floor(i / COLS) * CH;
  let colour = null;
  if (!g.cover || g.fallback) colour = "#c62828";
  else if ((g.notes || []).some((n) => /low resolution|differs|wraparound/.test(n))) colour = "#ef8a00";
  if (g.cover) {
    const buf = await sharp(path.join(ROOT, g.cover)).resize({ height: IMG_H, width: CW - 14, fit: "inside" }).toBuffer({ resolveWithObject: true });
    comps.push({ input: buf.data, left: x + Math.round((CW - buf.info.width) / 2), top: y });
  } else {
    svgParts.push(`<rect x="${x + 20}" y="${y}" width="${CW - 40}" height="${IMG_H}" fill="#f3f3f3" stroke="#c62828" stroke-dasharray="4 3"/><text x="${x + CW / 2}" y="${y + IMG_H / 2}" text-anchor="middle" font-family="Courier New" font-size="13" fill="#c62828">no cover</text>`);
  }
  if (colour) svgParts.push(`<rect x="${x + 2}" y="${y - 4}" width="${CW - 4}" height="${IMG_H + 8}" fill="none" stroke="${colour}" stroke-width="4"/>`);
  wrap(it.title, 22).slice(0, 3).forEach((l, k) =>
    svgParts.push(`<text x="${x + CW / 2}" y="${y + IMG_H + 18 + k * 14}" text-anchor="middle" font-family="Courier New" font-size="11.5" fill="#222">${esc(l)}</text>`));
  svgParts.push(`<text x="${x + CW / 2}" y="${y + IMG_H + 64}" text-anchor="middle" font-family="Courier New" font-size="10" fill="#888">${esc(g.coverSource || "")}</text>`);
}

const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svgParts.join("")}</svg>`);
await sharp({ create: { width: W, height: H, channels: 3, background: "#ffffff" } })
  .composite([...comps, { input: svg, left: 0, top: 0 }])
  .jpeg({ quality: 82 })
  .toFile(path.join(ROOT, "contact-sheet.jpg"));
console.log("wrote contact-sheet.jpg");
