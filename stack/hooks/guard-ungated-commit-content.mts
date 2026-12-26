// guard-ungated-commit-content.mts - the scan of what a commit takes in for a line that must not land: a conflict marker, a credential shape, a hidden character, a debugger
// statement, a focused test. What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { Finding } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { SCAN_LIMIT, TEST_FILE } from './guard-ungated-commit-constants.mts';
import {
  BINARY_PROBE, COMMENT_LINE, CONFLICT_MARKER, CSHARP_BREAK, CSHARP_ENDING, DEBUGGER_STATEMENT, FOCUSED_TEST, GIT_OUTPUT_MAX, HUNK_HEADER, PLAIN_PATHS, PROSE_ENDING, SCRIPT_ENDING, WHOLE_TREE,
} from './guard-ungated-commit-gate-constants.mts';
import { numstatRows } from './guard-ungated-commit-git-text.mts';
import { headerName } from './guard-ungated-commit-git-words.mts';
import { readGitText } from './guard-ungated-commit-git.mts';
import { barBase, commitScope } from './guard-ungated-commit-take-in.mts';

// What makes a line the commit takes in a finding, '' for a line that may land.
function lineFinding(ctx: UngatedCommitContext, file: string, text: string, lineNo: number): string {
  if (CONFLICT_MARKER.test(text)) return 'a conflict marker';
  if (ctx.SECRET_SHAPE.test(text) || ctx.PEM_PRIVATE.test(text)) return 'a credential-shaped literal';
  const hidden = ctx.hiddenChars ? ctx.hiddenChars.hiddenInLine(text, lineNo, file, () => true) : [];
  if (hidden.length) return `a hidden character U+${hidden[0]} - write it as an escape`;
  if (PROSE_ENDING.test(file)) return '';
  // A comment-only line spells a pattern without running it; each shape below is a STATEMENT, not a call or a string.
  if (COMMENT_LINE.test(text)) return '';
  if (SCRIPT_ENDING.test(file) && DEBUGGER_STATEMENT.test(text)) return 'a debugger statement';
  if (CSHARP_ENDING.test(file) && CSHARP_BREAK.test(text)) return 'Debugger.Break / Launch';
  if (TEST_FILE.test(file) && FOCUSED_TEST.test(text)) return 'a focused test';
  return '';
}

// Every finding in what the commit takes in, read from the index, the tree or both as the commit's scope says, within SCAN_LIMIT bytes in all.
export function stagedFindings(ctx: UngatedCommitContext): Finding[] {
  const scope = commitScope(ctx);
  if (scope.dryRun || scope.messageOnly) return [];
  const out: Finding[] = [];
  let budget = SCAN_LIMIT;
  const top = ctx.gitTop || ctx.root;
  // git's text, cut at what the budget has left: an overflow keeps what was read, never throws it away.
  const readText = (args: string[]) => {
    if (budget <= 0) return '';
    const r = spawnSync(...ctx.gitSafe([...PLAIN_PATHS, ...args], { cwd: ctx.root, timeout: ctx.gitTimeout(), maxBuffer: budget, stdio: ['ignore', 'pipe', 'ignore'] }));
    if (r.error && (r.error as NodeJS.ErrnoException).code !== 'ENOBUFS') throw r.error;
    if (!r.error && r.status !== 0) throw new Error(`git ${args[0]} exited ${r.status}`);
    const text = (r.stdout || Buffer.alloc(0)).subarray(0, budget).toString('utf8');
    budget -= Buffer.byteLength(text);
    return text;
  };
  const listText = ([sub = '', ...rest]: string[]) => readGitText(ctx, [...PLAIN_PATHS, sub, '-z', ...rest], { maxBuffer: GIT_OUTPUT_MAX.names });
  const list = (args: string[]) => listText(args).split('\0').filter(Boolean);
  // The files a diff would carry that are binary (numstat `-`) or past the cap on their own, sized from
  // the index for a staged diff and from the disk otherwise - left out, so none eats the budget.
  const bulky = (base: string[], paths: string[], fromIndex: boolean) => {
    const rows = numstatRows(listText([...base, '--numstat', ...(paths.length ? ['--', ...paths] : [])]));
    let sizes = new Map<string, number>();
    if (fromIndex && rows.length) {
      const r = spawnSync(...ctx.gitSafe(['cat-file', '--batch-check=%(objectsize)'], { cwd: top, input: rows.map((x) => `:${x.path}`).join('\n') + '\n', timeout: ctx.gitTimeout(), stdio: ['pipe', 'pipe', 'ignore'] }));
      const n = String(r.stdout || '').split('\n');
      sizes = new Map(rows.map((x, k) => [x.path, Number(n[k]) || 0]));
    }
    const sizeOf = (p: string) => { if (fromIndex) return sizes.get(p) || 0; try { return fs.statSync(path.join(top, p)).size; } catch { return 0; } };
    return rows.filter((x) => x.binary || sizeOf(x.path) > SCAN_LIMIT).map((x) => x.path);
  };
  // One pass over a -U0 diff. A hunk header says how many rows follow it, so a content row that
  // happens to start with `+++ ` is never read as the next file's header.
  const scanDiff = (base: string[], paths: string[], fromIndex: boolean) => {
    const skip = bulky(base, paths, fromIndex);
    const spec = skip.length ? [...(paths.length ? paths : [WHOLE_TREE]), ...skip.map((p) => `:(top,literal,exclude)${p}`)] : paths;
    const found: Finding[] = [];
    let file = '', line = 0, left = 0;
    for (const row of readText([...base, '-U0', '--no-color', ...(spec.length ? ['--', ...spec] : [])]).split('\n')) {
      if (left > 0) {
        if (row.startsWith('\\')) continue; // "\ No newline at end of file"
        left -= 1;
        if (!row.startsWith('+')) continue;
        const hit = lineFinding(ctx, file, row.slice(1), line);
        if (hit) found.push({ file, line, hit });
        line += 1;
        continue;
      }
      if (row.startsWith('+++ ')) { file = headerName(row.slice(4)); continue; }
      const hunk = HUNK_HEADER.exec(row);
      if (hunk) { line = Number(hunk[2]); left = (hunk[1] === undefined ? 1 : Number(hunk[1])) + (hunk[3] === undefined ? 1 : Number(hunk[3])); }
    }
    return found;
  };
  // An untracked file the act takes in, read from the disk: a file past the cap is skipped, a NUL in
  // its first 8KB marks it binary (git would not diff it as text either), and past the total budget
  // the read stops adding text.
  const scanLoose = (files: string[]) => {
    for (const f of files) {
      if (budget <= 0) return;
      let fd;
      try {
        const full = path.join(ctx.root, f);
        const st = fs.statSync(full);
        if (!st.isFile() || st.size > SCAN_LIMIT) continue;
        const buf = Buffer.alloc(Math.min(st.size, budget));
        fd = fs.openSync(full, 'r');
        fs.readSync(fd, buf, 0, buf.length, 0);
        if (buf.subarray(0, BINARY_PROBE).includes(0)) continue;
        budget -= buf.length;
        buf.toString('utf8').split('\n').forEach((row, i) => { const hit = lineFinding(ctx, f, row, i + 1); if (hit) out.push({ file: f, line: i + 1, hit }); });
      } catch { /* unreadable - skipped */ } finally { if (fd !== undefined) fs.closeSync(fd); }
    }
  };
  const others = (paths: string[]) => list(['ls-files', '--others', '--exclude-standard', ...(paths.length ? ['--', ...paths] : [])]);
  try {
    if (scope.mode === 'only') {
      // HEAD, or the empty tree while the repository holds no commit yet: `git diff HEAD` throws there and the scan would keep no hit
      for (const item of scanDiff(['diff', barBase(ctx)], scope.commitPaths, false)) out.push(item);
      // a chained add stages an untracked path first, and the commit then takes it in
      if (scope.untracked || scope.paths.length) scanLoose(others(scope.commitPaths));
      return out;
    }
    const staged = scanDiff(['diff', '--cached'], [], true);
    if (scope.mode === 'include') {
      const base = barBase(ctx);
      const named = new Set(list(['diff', base, '--name-only', '--', ...scope.commitPaths]));
      for (const item of [...staged.filter((f) => !named.has(f.file)), ...scanDiff(['diff', base], scope.commitPaths, false)]) out.push(item);
    } else for (const item of staged) out.push(item);
    if (scope.tracked) for (const item of scanDiff(['diff'], [], false)) out.push(item);
    else if (scope.paths.length) for (const item of scanDiff(['diff'], scope.paths, false)) out.push(item);
    if (scope.untracked) scanLoose(others([]));
    else if (scope.paths.length) scanLoose(others(scope.paths));
  } catch { /* no repo or git unavailable - the hits already found still stand */ }
  return out;
}
