// Forgives the usual phone-editing slips in data/library.yaml before anything reads it,
// and writes the tidied file back so the repo shows the corrected version:
//  - text values containing ": " or " #" (or starting with a YAML symbol) get wrapped in quotes
//  - ids with capitals or spaces become lowercase-with-dashes ("The Ball is Round" -> "the-ball-is-round")
//  - trailing spaces are removed
import fs from "node:fs";
import path from "node:path";

const TEXT = /^(\s*(?:-\s+)?)(title|creator|note|check|series|edition|variant):[ \t]+(.+?)\s*$/;
const ID = /^(\s*-\s+id:)[ \t]+(.+?)\s*$/;
const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function tidyFile(file) {
  const before = fs.readFileSync(file, "utf8");
  const fixes = [];
  const after = before.split("\n").map((line, i) => {
    let m;
    if ((m = line.match(ID))) {
      const raw = m[2].replace(/^["']|["']$/g, "");
      if (!/^[a-z0-9-]+$/.test(raw)) { fixes.push(`line ${i + 1}: id "${raw}" -> "${slug(raw)}"`); return `${m[1]} ${slug(raw)}`; }
      return line.trimEnd();
    }
    if ((m = line.match(TEXT))) {
      const v = m[3];
      const quoted = /^".*"$/.test(v) || /^'.*'$/.test(v);
      if (!quoted && (/: |:$| #/.test(v) || /^[\[\]{}&*!|>%@`"',?#-]/.test(v))) {
        fixes.push(`line ${i + 1}: quoted ${m[2]}`);
        return `${m[1]}${m[2]}: "${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      }
    }
    return line.trimEnd();
  }).join("\n");
  if (after !== before) fs.writeFileSync(file, after);
  return fixes;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const fixes = tidyFile(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data", "library.yaml"));
  console.log(fixes.length ? `tidied:\n  ${fixes.join("\n  ")}` : "tidy: nothing to fix");
}
