// Regenerates docs/DEVELOPMENT-BRIEF.md from the Obsidian note, which is the source of truth.
//
//   node scripts/sync-brief.mjs
//
// Keeps the repo copy readable outside the vault: drops the YAML frontmatter and rewrites
// the Obsidian wikilink syntax to plain text. Run it after editing the vault note, then
// commit the result. If the vault isn't present (a fresh clone on another machine), the
// script says so and exits 0 — the committed copy is still valid.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DST = path.join(ROOT, 'docs', 'DEVELOPMENT-BRIEF.md');
const SRC = path.join(
  os.homedir(),
  'ObsidianVault/02 Projects/IFC Sentinel/Development Brief — IFC Sentinel (Claude Code).md',
);

if (!fs.existsSync(SRC)) {
  console.log(`vault note not found at ${SRC} — leaving docs/DEVELOPMENT-BRIEF.md as is`);
  process.exit(0);
}

const header = `<!--
Mirror of the Obsidian note "Development Brief — IFC Sentinel (Claude Code)".
Source of truth: ObsidianVault / 02 Projects / IFC Sentinel /.
Regenerate with: node scripts/sync-brief.mjs
The PRD, Build Spec and UI Design Reference live alongside it in the same vault folder.
-->

> **Note:** this is a mirror of a vault note. Sibling documents referenced inline — the PRD,
> Build Spec and UI Design Reference — are **not** in this repo; they are in the Obsidian
> vault under \`02 Projects/IFC Sentinel/\`.

`;

const body = fs
  .readFileSync(SRC, 'utf8')
  .replace(/^---\n.*?\n---\n/s, '')        // YAML frontmatter
  .replace(/\[\[([^\]|#]+)\|([^\]]+)\]\]/g, '$2')  // [[target|label]] → label
  .replace(/\[\[([^\]|#]+)\]\]/g, '$1')            // [[target]] → target
  .replace(/^\n+/, '');

const out = header + body;
fs.writeFileSync(DST, out);
console.log(`synced ${path.relative(ROOT, DST)} — ${out.split('\n').length} lines`);
