// The repo's own instructions are split: a lean AGENTS.md hub (CLAUDE.md until 2026-11-15) plus path-scoped rules (.claude/rules/repo-*.md)
// that hold the mechanism notes. A test that pins a sentence of those notes reads them through here, so the
// sentence may live in any of the files. Order is fixed: the hub first, then the rules by name.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');

export function claudeDocFiles(root: string = ROOT): string[] {
  const rulesDir = path.join(root, '.claude', 'rules');
  const rules = fs.existsSync(rulesDir)
    ? fs.readdirSync(rulesDir).filter((f) => /^repo-.*\.md$/.test(f)).sort().map((f) => path.join('.claude', 'rules', f))
    : [];
  return ['AGENTS.md', ...rules];
}

export function readClaudeDocs(root: string = ROOT): string {
  return claudeDocFiles(root).map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
}
