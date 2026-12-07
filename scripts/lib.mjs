import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TYPES = ["book", "comic", "graphic novel"];
const FORMATS = ["paperback", "hardcover", "single issue", "compact edition", "paperback collection", "hardcover collection", "manga volume"];
const STATUSES = ["reading", "to read", "finished"];
// "unread" (and a few spellings of to read) count as "to read"
const STATUS_ALIASES = { unread: "to read", "not read": "to read", tbr: "to read", "to-read": "to read", toread: "to read", read: "finished", done: "finished" };

// Reads data/library.yaml and fails loudly (with the item id) on mistakes,
// so a typo made on a phone shows up as a clear error in the Actions log.
export function loadLibrary() {
  const raw = YAML.parse(fs.readFileSync(path.join(ROOT, "data", "library.yaml"), "utf8")) || [];
  const errors = [];
  const seen = new Set();
  raw.forEach((it, i) => {
    const where = it?.id ? `"${it.id}"` : `item #${i + 1}`;
    if (!it || typeof it !== "object") return errors.push(`${where}: not a block`);
    for (const k of ["id", "title", "type", "format", "status"]) if (!it[k]) errors.push(`${where}: missing ${k}`);
    if (it.id && !/^[a-z0-9-]+$/.test(it.id)) errors.push(`${where}: id should be lowercase letters, numbers and dashes`);
    if (seen.has(it.id)) errors.push(`${where}: id used twice`);
    seen.add(it.id);
    if (it.type && !TYPES.includes(it.type)) errors.push(`${where}: type should be one of ${TYPES.join(", ")}`);
    if (it.format && !FORMATS.includes(it.format)) errors.push(`${where}: format should be one of ${FORMATS.join(", ")}`);
    if (typeof it.status === "string") { const k = it.status.trim().toLowerCase(); it.status = STATUS_ALIASES[k] || k; }
    if (it.status && !STATUSES.includes(it.status)) errors.push(`${where}: status should be one of ${STATUSES.join(", ")}`);
    if (it.isbn != null) it.isbn = String(it.isbn).replace(/[^0-9Xx]/g, "");
    if (it.date_added instanceof Date) it.date_added = it.date_added.toISOString().slice(0, 10);
    if (it.date_added != null) {
      it.date_added = String(it.date_added);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(it.date_added)) errors.push(`${where}: date_added should look like 2026-12-07`);
    }
  });
  if (errors.length) {
    console.error("data/library.yaml has problems:\n  " + errors.join("\n  "));
    process.exit(1);
  }
  return raw;
}

export function loadDigital() {
  return YAML.parse(fs.readFileSync(path.join(ROOT, "data", "digital.yaml"), "utf8")) || [];
}
