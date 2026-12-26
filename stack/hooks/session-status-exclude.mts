// The pair an older release added to a git exclude file for each folder it wrote a status file in: the comment, and right under
// it the line of that folder. Nothing adds one now; this reads the pairs and takes them out for session-status-remove.mts.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gitCall, posix } from './session-status-base.mts';
import { BASE_FORM_RE, CONTROL_RE, EXCLUDE_COMMENT, EXCLUDE_GIT_MS, ROOT_FORM_LINE, STATUS_PARTS, WORKTREE_LEAD } from './session-status-constants.mts';
import type { Deps } from './session-status-types.mts';

// `/<base from its top>/.claude/session-inspector/status/`, anchored at the work tree's top; null for a path no line can name.
export function excludeLine(top: string, base: string): string | null {
  const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
  const rel = posix(path.relative(real(top), real(base)));
  if (CONTROL_RE.test(rel)) return null;
  const escaped = rel.replace(/[\\*?[]/g, (c) => `\\${c}`);
  return escaped ? `/${escaped}${ROOT_FORM_LINE}` : ROOT_FORM_LINE;
}
// git's answer in a work tree, through the prelude's safe call. Throws where git fails or runs past its time.
const gitSays = (top: string, args: string[], d: Deps): string => {
  const [cmd, argv, opts] = gitCall(d, ['-C', top, ...args], { encoding: 'utf8', timeout: EXCLUDE_GIT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
  return String((d.exec || execFileSync)(cmd, argv, opts));
};
// The exclude file a main checkout and its linked work trees share; null when git could not answer.
export function excludeFileOf(top: string, d: Deps): string | null {
  try {
    const common = gitSays(top, ['rev-parse', '--git-common-dir'], d).trim();
    return common ? path.join(path.resolve(top, common), 'info', 'exclude') : null;
  } catch { return null; }
}
// Every work tree of the repository; null when git could not answer.
export function workTreesOf(top: string, d: Deps): string[] | null {
  try {
    return gitSays(top, ['worktree', 'list', '--porcelain'], d).split('\n').filter((l) => l.startsWith(WORKTREE_LEAD)).map((l) => l.slice(WORKTREE_LEAD.length).trim()).filter(Boolean);
  } catch { return null; }
}
// Whether a work tree's own exclude file may hold the stack's pair: a file that is there without the marker comment, or a
// `.git` folder with none, holds nothing to take. A `.git` that is a file (a linked work tree) is read by git, so it may.
export function excludeMayHoldPair(top: string): boolean {
  try {
    if (!fs.statSync(path.join(top, '.git')).isDirectory()) return true;
    try { return fs.readFileSync(path.join(top, '.git', 'info', 'exclude'), 'utf8').includes(EXCLUDE_COMMENT); } catch (e) { return !(e && (e as NodeJS.ErrnoException).code === 'ENOENT'); }
  } catch { return true; }
}
// Whether a line names a base whose status folder stands in none of these work trees. The root form names no base.
export function isUnused(line: string, trees: string[] | null): boolean {
  const base = BASE_FORM_RE.exec(line)?.[1];
  if (!base || !trees || !trees.length) return false;
  const rel = base.replace(/\\(.)/g, '$1');
  return !trees.some((tree) => { try { return fs.statSync(path.join(tree, rel, ...STATUS_PARTS)).isDirectory(); } catch { return false; } });
}
// The text without the pairs whose line `goes`, and how many went. Each row keeps its own line ending, so every other byte of
// the file stays as it was.
export function withoutPairs(text: string, goes: (line: string) => boolean): { text: string; dropped: number } {
  const rows = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  const bare = (r: string): string => r.replace(/\r?\n$/, '').trim();
  const kept: string[] = [];
  let dropped = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? '';
    if (bare(row) === EXCLUDE_COMMENT && i + 1 < rows.length && goes(bare(rows[i + 1] ?? ''))) { i++; dropped++; continue; }
    kept.push(row);
  }
  return { text: kept.join(''), dropped };
}
