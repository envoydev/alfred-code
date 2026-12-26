// guard-read-whole-file-git.mts - the git reads of guard-read-whole-file-command.mts: the blobs and added files a git command prints whole, and a file's state in the working tree.
// A part of that command: it keeps no state of its own.
import { execFileSync, type ExecFileSyncOptionsWithBufferEncoding } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import pathMod from 'node:path';
import { isVar } from './guard-read-whole-file-base.mts';
import { DIFF_SUMMARY, GIT_GLOBAL_VALUE, GIT_MAX_BYTES, GIT_TIMEOUT_MS } from './guard-read-whole-file-constants.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
const require = createRequire(import.meta.url);

// ---- a git read that prints a file whole (audit 2026-10-30 HK-19) ---------------------------------------------------
// `git show HEAD:src/big.ts` (or `:src/big.ts`, the index) prints the blob, and a diff of a file the diff ADDS prints all
// of it: each passed while `cat` of the same file was blocked. The blob is read where git runs (cwd, `-C`) with
// `cat-file`, which runs no filter, and sized like the file; a diff naming paths lists the ones it adds
// (`--name-only --diff-filter=A`, no external diff or textconv) and each is sized from the work tree. A diff naming no
// path is the review route and stays unjudged, and so does a summary form (`--stat`, `--name-only`, `-s`).
function gitOut(argv: string[], dir: string): Buffer | null {
  const opts: ExecFileSyncOptionsWithBufferEncoding = { cwd: dir, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BYTES, stdio: ['ignore', 'pipe', 'ignore'] };
  let spawn: [string, string[], ExecFileSyncOptionsWithBufferEncoding];
  try { spawn = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(argv, opts); } catch { spawn = ['git', ['-c', 'core.fsmonitor=false', ...argv], { ...opts, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }]; }
  try { return execFileSync(...spawn); }
  catch (e) { return e instanceof Error && 'code' in e && e.code === 'ENOBUFS' && 'stdout' in e && Buffer.isBuffer(e.stdout) ? e.stdout : null; }
}
function blobToken(spec: string, dir: string): string | null {
  if (!guardReadWholeFileState.VIRTUAL.has(spec)) {
    const out = gitOut(['cat-file', 'blob', spec], dir);
    if (!out) return null;
    const text = out.toString('utf8');
    guardReadWholeFileState.VIRTUAL.set(spec, { lc: text ? text.replace(/\n$/, '').split('\n').length : 0, bytes: out.length });
  }
  return spec;
}
export function gitPrinted(words: string[]): string[] {
  let dir = guardReadWholeFileState.here || guardReadWholeFileState.payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let i = 0;
  for (; i < words.length; i++) {
    const w = (words[i] as string);
    if (w === '-C') { dir = pathMod.resolve(dir, guardReadWholeFileState.nativePath(words[++i] || '')); continue; }
    if (GIT_GLOBAL_VALUE.has(w)) { i++; continue; }
    if (!w.startsWith('-')) break;
  }
  const sub = words[i];
  const rest = words.slice(i + 1);
  if (rest.some(isVar)) return [];
  // `<rev>:<path>`, `:<path>`, `:<stage>:<path>`, `<rev>:./<path>` - never `:/<text>`, a search of commit messages
  if (sub === 'show') return rest.filter((w) => !w.startsWith('-') && /^[^:\s]*:[^\s/][^\r\n]*$/.test(w)).map((w) => blobToken(w, dir)).filter((x): x is string => Boolean(x));
  if (sub !== 'diff') return [];
  let cached = false; let noIndex = false; let dashdash = false;
  const revs: string[] = [];
  const paths: string[] = [];
  for (const w of rest) {
    if (dashdash) { paths.push(w); continue; }
    if (w === '--') { dashdash = true; continue; }
    if (DIFF_SUMMARY.test(w)) return [];
    if (w === '--cached' || w === '--staged') { cached = true; continue; }
    if (w === '--no-index') { noIndex = true; continue; }
    if (w.startsWith('-')) continue;
    (fs.existsSync(pathMod.resolve(dir, guardReadWholeFileState.nativePath(w))) ? paths : revs).push(w);
  }
  if (noIndex) { const ops = [...revs, ...paths]; return ops.length === 2 && ops.includes('/dev/null') ? ops.filter((o) => o !== '/dev/null') : []; }
  if (!paths.length || revs.some((r) => !/^[\w./~^@{}+:-]+$/.test(r))) return [];
  const listed = gitOut(['diff', '--no-ext-diff', '--no-textconv', '-z', '--name-only', '--diff-filter=A', ...(cached ? ['--cached'] : []), ...revs, '--', ...paths], dir);
  const top = listed && listed.length ? gitOut(['rev-parse', '--show-toplevel'], dir) : null;
  if (!top) return [];
  return (listed as Buffer).toString('utf8').split('\0').filter(Boolean).map((p) => pathMod.join(top.toString('utf8').trim(), p));
}
// The file's state in the working tree: 'new' (untracked or added), 'changed', or '' (clean, or no repo).
export const treeState = (abs: string): string => {
  try {
    // gitSafe sets windowsHide: true on every call.
    const args = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['status', '--porcelain', '--', pathMod.basename(abs)],
      { cwd: pathMod.dirname(abs), timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
    const out = execFileSync(...args).toString();
    const code = out.slice(0, 2);
    return !out ? '' : code === '??' || code[0] === 'A' ? 'new' : 'changed';
  } catch { return ''; }
};
