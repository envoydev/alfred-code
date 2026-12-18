// guard-ungated-commit-steps-5.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-ungated-commit-command.mts, whose `main` it was lifted out of (Rule L). It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { CommitMatch, Finding } from './guard-ungated-commit-types.mts';
import { SCAN_LIMIT, headerName, prelude } from './guard-ungated-commit-receipts.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { git } from './guard-ungated-commit-steps-1.mts';
import { sessionStart, ledgerRows, pinUnbornStart } from './guard-ungated-commit-steps-4.mts';
import { lineFinding, commitScope, measure, commitSet, barBase, commitSetOn } from './guard-ungated-commit-steps-3.mts';
const require = createRequire(import.meta.url);

// Whether this session's block ledger already holds this guard's row with the same first line (card item 6). Unreadable: no.
export function sameBlockSeen(ctx: UngatedCommitContext, head: string) {
  try {
    const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
    const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, ctx.docsRootEnv(), 'hook-blocks'); } })();
    const file = path.join(dir, `${String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
    const want = head.slice(0, 200);
    return fs.readFileSync(file, 'utf8').split('\n').some((l) => { try { const o = JSON.parse(l); return o.hook === path.basename(ctx.ENTRY_FILE) && o.reason === want; } catch { return false; } });
  } catch { return false; }
}

export function barSet(ctx: UngatedCommitContext) {
  if (ctx.barSetCache) return ctx.barSetCache;
  const base0 = barBase(ctx);
  if (base0 !== 'HEAD') {
    // No commit yet: nothing earlier in the session to count, so the commit's own set against the empty tree is the bar.
    // The empty tree stays the row's base and the session's pinned start, so the slices that follow count from it.
    const first = commitSetOn(ctx, base0);
    ctx.barSetCache = { top: first.top, tracked: new Map(first.tracked), untracked: first.untracked, own: first, head: '', base: base0, amendOf: null };
    pinUnbornStart(ctx, base0);
    return ctx.barSetCache;
  }
  const since = sessionStart(ctx);
  if (!since) {
    ctx.barSetCache = { ...measure(ctx, null), own: null };
    return ctx.barSetCache;
  }
  const own = commitSet(ctx);
  const head = git(ctx, 'rev-parse HEAD');
  let base = head;
  let amendOf = null;
  if (!(ctx.commitMatch as CommitMatch).opaque && commitScope(ctx).amend) {
    try { base = git(ctx, 'rev-parse --verify -q HEAD~1'); amendOf = head; } catch { /* a root commit has no parent to record on */ }
  }
  // Each file's earlier rows count at most its net change since the start (re-verify 3 R3-m8): a squash done in two calls
  // - `git reset --soft <start>`, then one commit of the same lines - left both small commits' rows beside its own.
  const prior = new Map();
  for (const row of ledgerRows(ctx, head, since)) {
    for (const [p, churn] of Object.entries(row.files)) prior.set(p, (prior.get(p) || 0) + (Number(churn) || 0));
  }
  const net = new Map();
  if (prior.size) {
    try {
      const f = execFileSync(...ctx.gitSafe(['-c', 'core.quotePath=false', 'diff', '--numstat', '-z', '--no-renames', since, 'HEAD'], {
        cwd: ctx.root, timeout: ctx.gitTimeout(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      })).toString('utf8').split('\0');
      for (const rec of f) {
        const m = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(rec);
        if (m) net.set((m[3] as string), (parseInt((m[1] as string), 10) || 0) + (parseInt((m[2] as string), 10) || 0));
      }
    } catch { /* unreadable: the rows stand as written */ }
  }
  const tracked = new Map(own.tracked);
  for (const [p, churn] of prior) tracked.set(p, (tracked.get(p) || 0) + (net.has(p) || net.size ? Math.min(churn, net.get(p) || 0) : churn));
  ctx.barSetCache = { top: own.top, tracked, untracked: own.untracked, own, head, base, amendOf };
  return ctx.barSetCache;
}

export function stagedFindings(ctx: UngatedCommitContext) {
  const scope = commitScope(ctx);
  if (scope.dryRun || scope.messageOnly) return [];
  const out: Finding[] = [];
  let budget = SCAN_LIMIT;
  const top = ctx.gitTop || ctx.root;
  const q = ['-c', 'core.quotePath=false'];
  // git's text, cut at what the budget has left: an overflow keeps what was read, never throws it away.
  const readText = (args: string[]) => {
    if (budget <= 0) return '';
    const r = spawnSync(...ctx.gitSafe([...q, ...args], { cwd: ctx.root, timeout: ctx.gitTimeout(), maxBuffer: budget, stdio: ['ignore', 'pipe', 'ignore'] }));
    if (r.error && (r.error as NodeJS.ErrnoException).code !== 'ENOBUFS') throw r.error;
    if (!r.error && r.status !== 0) throw new Error(`git ${args[0]} exited ${r.status}`);
    const text = (r.stdout || Buffer.alloc(0)).subarray(0, budget).toString('utf8');
    budget -= Buffer.byteLength(text);
    return text;
  };
  const list = (args: string[]) => execFileSync(...ctx.gitSafe([...q, (args[0] as string), '-z', ...args.slice(1)], { cwd: ctx.root, timeout: ctx.gitTimeout(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }))
    .toString('utf8').split('\0').filter(Boolean);
  // The files a diff would carry that are binary (numstat `-`) or past the cap on their own, sized from
  // the index for a staged diff and from the disk otherwise - left out, so none eats the budget.
  const bulky = (base: string[], paths: string[], fromIndex: boolean) => {
    const rows: Array<{ binary: boolean, path: string }> = [];
    const f = list([...base, '--numstat', ...(paths.length ? ['--', ...paths] : [])]);
    for (let i = 0; i < f.length; i++) {
      const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec((f[i] as string));
      if (!m) continue;
      rows.push({ binary: m[1] === '-', path: ((m[3] || f[i += 2]) as string) });   // a rename: its old path, then the new one
    }
    let sizes = new Map();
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
    const spec = skip.length ? [...(paths.length ? paths : [':/']), ...skip.map((p) => `:(top,literal,exclude)${p}`)] : paths;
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
      const hunk = row.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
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
        if (buf.subarray(0, 8192).includes(0)) continue;
        budget -= buf.length;
        buf.toString('utf8').split('\n').forEach((row, i) => { const hit = lineFinding(ctx, f, row, i + 1); if (hit) out.push({ file: f, line: i + 1, hit }); });
      } catch { /* unreadable - skipped */ } finally { if (fd !== undefined) fs.closeSync(fd); }
    }
  };
  const others = (paths: string[]) => list(['ls-files', '--others', '--exclude-standard', ...(paths.length ? ['--', ...paths] : [])]);
  try {
    if (scope.mode === 'only') {
      // HEAD, or the empty tree while the repository holds no commit yet: `git diff HEAD` throws there and the scan would keep no hit
      out.push(...scanDiff(['diff', barBase(ctx)], scope.commitPaths, false));
      // a chained add stages an untracked path first, and the commit then takes it in
      if (scope.untracked || scope.paths.length) scanLoose(others(scope.commitPaths));
      return out;
    }
    const staged = scanDiff(['diff', '--cached'], [], true);
    if (scope.mode === 'include') {
      const base = barBase(ctx);
      const named = new Set(list(['diff', base, '--name-only', '--', ...scope.commitPaths]));
      out.push(...staged.filter((f) => !named.has(f.file)), ...scanDiff(['diff', base], scope.commitPaths, false));
    } else out.push(...staged);
    if (scope.tracked) out.push(...scanDiff(['diff'], [], false));
    else if (scope.paths.length) out.push(...scanDiff(['diff'], scope.paths, false));
    if (scope.untracked) scanLoose(others([]));
    else if (scope.paths.length) scanLoose(others(scope.paths));
  } catch { /* no repo or git unavailable - the hits already found still stand */ }
  return out;
}

// The wip pass (stack-auto-run plan, task 4): while the user is away under auto-run, a commit of a failed step's work onto a wip
// branch this session's `plan-status.js fail --wip-branch` recorded passes with no receipt. The staged scan above already ran.
// Every fact is read from the command, the repo, the stamp and the transcript as they are; one that cannot be read - git, a
// record file, the transcript, a sibling module - is no pass and the gate goes on as before. The MCP commit tool never passes.
export function wipPassBranch(ctx: UngatedCommitContext): string | null {
  const call = ctx.commitCall;
  const sid = String(ctx.payload.session_id || '');
  const transcript = ctx.payload.transcript_path;
  if (!call || ctx.isMcpCall || !ctx.layout || !ctx.gitTop || !sid || typeof transcript !== 'string' || ctx.gitRead.unreadAt >= 0) return null;
  if (ctx.payload.tool_name !== 'Bash' && ctx.payload.tool_name !== 'PowerShell') return null;
  if (!fs.statSync(transcript).isFile()) return null;
  const wip = require('./guard-ungated-commit-wip.mts') as typeof import('./guard-ungated-commit-wip.mts');
  const p = prelude();
  const branch = execFileSync(...ctx.gitSafe(['symbolic-ref', '-q', '--short', 'HEAD'], { cwd: ctx.gitTop, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'] })).toString().trim();
  // The engine roots its record where the Bash tool's cwd finds the install (the main checkout, for a session in a linked worktree,
  // where the Bash env carries no CLAUDE_PROJECT_DIR) and this hook's own project dir may be the worktree: read both files.
  const rootsOfRecord = [...new Set([ctx.projectDir || ctx.root, ctx.layout.projectRootOf(String(ctx.payload.cwd || ctx.root)).project])];
  const recorded = rootsOfRecord.flatMap((at) => {
    let text = '';
    try { text = fs.readFileSync(ctx.layout!.wipBranchesFile(at, sid), 'utf8'); } catch { return []; }
    return text.split('\n').flatMap((line) => {
      try { const row = JSON.parse(line); return row && [row.branch, row.plan, row.task, row.at].every((v) => typeof v === 'string' && v) ? [row.branch as string] : []; } catch { return []; }
    });
  });
  const words = ctx.sw.commandWords(ctx.command, ctx.parsed).map((w) => (w.via === null ? w.name : `${w.via}:${w.name}`));
  const rawCommand = String((ctx.payload.tool_input || {}).command || '');
  const facts = {
    autoRun: p.autoRunFor(ctx.payload), away: p.userAway(ctx.payload), branch, recorded, argv: call.argv,
    othersOnlyAdd: wip.onlyAddsBesideCommit(ctx.calls, call, words, ctx.parsed?.assignEvents?.length ?? 1, { raw: rawCommand, expanded: ctx.command }),
  };
  return wip.wipPass(facts) ? branch : null;
}

// One `mode: probe` row in the block ledger: the branch, never the message.
export function wipPassRow(ctx: UngatedCommitContext, branch: string) {
  try {
    const consts = require('./guard-ungated-commit-wip-constants.mts') as typeof import('./guard-ungated-commit-wip-constants.mts');
    const dir = (ctx.layout as typeof import('./layout.mts')).statsPath(process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd(), ['hook-blocks']);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ctx.ENTRY_FILE), event: ctx.payload.hook_event_name || ctx.payload.tool_name || '', tool: ctx.payload.tool_name || '',
      agent: ctx.payload.agent_id || null, mode: 'probe', kind: consts.WIP_PASS_KIND, reason: consts.WIP_PASS_REASON, detail: { branch },
    }) + '\n');
  } catch { /* a lost row is a lost measurement */ }
}
