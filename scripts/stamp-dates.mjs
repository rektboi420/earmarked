// Gives every item in data/library.yaml a date_added.
// New blocks without one get today's date (Mumbai time), written straight into
// the file just below their status: line. Existing dates are never touched.
import fs from "node:fs";
import path from "node:path";
import { loadLibrary, ROOT } from "./lib.mjs";
import { tidyFile } from "./tidy.mjs";

const FILE = path.join(ROOT, "data", "library.yaml");
const fixes = tidyFile(FILE);
if (fixes.length) console.log(`tidied:\n  ${fixes.join("\n  ")}`);

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()); // YYYY-MM-DD

const missing = loadLibrary().filter((it) => !it.date_added).map((it) => it.id);
if (!missing.length) {
  console.log("date_added: every item has one");
  process.exit(0);
}

const lines = fs.readFileSync(FILE, "utf8").split("\n");
for (const id of missing) {
  const start = lines.findIndex((l) => new RegExp(`^- id:\\s*["']?${id}["']?\\s*$`).test(l));
  if (start < 0) { console.error(`could not find the block for ${id}`); process.exit(1); }
  let end = lines.findIndex((l, i) => i > start && /^- /.test(l));
  if (end < 0) end = lines.length;
  const statusLine = lines.slice(start, end).findIndex((l) => /^\s+status:/.test(l));
  const at = statusLine >= 0 ? start + statusLine + 1 : start + 1;
  lines.splice(at, 0, `  date_added: ${today}`);
}
fs.writeFileSync(FILE, lines.join("\n"));
console.log(`date_added: stamped ${missing.length} item(s) with ${today}: ${missing.join(", ")}`);
