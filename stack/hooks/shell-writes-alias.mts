// shell-writes-alias.mts - git aliases: the alias table, its expansion pass and the git builtins (aliasTable, aliasPass, expandGitAliases).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AliasPass, AliasTable, AssignEvent, Run, ScanOpts } from './shell-writes-constants.mts';
import { blankComments, blankHeredocs, isVar, joinContinuations } from './shell-writes-quote.mts';
import { normCmd, parseShell, type Tok } from './shell-writes-walk.mts';
import { anchorer } from './shell-writes-words.mts';
import { gitCalls } from './shell-writes-rules.mts';
import { exists, newRun, normPath } from './shell-writes-carried.mts';

// ---- git aliases: the ONE home (2.1.6 review T20, re-verify N2, re-verify 2 R2-m1, re-verify 3 R3-m5) ------------
// A git ALIAS runs another git command - or, with `!`, a shell command, from the repository's top level - and git
// resolves it before it runs. Each git call whose subcommand is no builtin (git never lets an alias shadow one) is
// looked up where it runs and expanded in place: a plain alias becomes its words, a `!` alias the shell command it runs
// (with the call's own arguments, in a subshell at the top level when that is not where the call runs); the text is
// walked again for an alias of an alias, 5 passes at most. A call is looked up with what git reads: the directory (the
// cwd moved by every cd before the call, then its `-C`), its `-c` flags and `--config-env` (the named variable read from
// the command, then the environment), its `--git-dir` / `--work-tree`, the `GIT_CONFIG*`, `HOME`, `XDG_CONFIG_HOME`,
// `GIT_DIR` and `GIT_WORK_TREE` values assigned before it, and an alias the same command defines first (`git config
// alias.x commit && git x`). The aliases of one place are read ONCE, as a table (`git config -z --get-regexp ^alias\.`),
// and kept for the run: one git spawn per call made 800 calls cost 4s (R3-m5). At most 32 tables are read and 64KB of
// text expanded; past either, the calls left are UNREAD. Any lookup git cannot answer, an alias still standing after
// the last pass, or a subcommand an xargs input supplies (`xargs -I% git %`, `... | xargs git`) leaves the call unread:
// `unreadAt` is the first such call's position in the returned text (-1 for none), for a caller that must fail closed.
const GIT_BUILTINS = new Set(('add am annotate apply archive bisect blame branch bugreport bundle cat-file check-attr check-ignore '
  + 'check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph '
  + 'commit-tree config count-objects credential describe diagnose diff diff-files diff-index diff-tree difftool fast-export '
  + 'fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc '
  + 'get-tar-commit-id grep gui hash-object help hook index-pack init instaweb interpret-trailers log ls-files ls-remote '
  + 'ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mergetool mktag mktree '
  + 'multi-pack-index mv name-rev notes pack-objects pack-refs patch-id prune prune-packed pull push range-diff read-tree '
  + 'rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm scalar send-email '
  + 'send-pack shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule '
  + 'switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit '
  + 'verify-pack verify-tag version whatchanged worktree write-tree').split(' '));
const LOOKUP_ENV = /^(?:GIT_CONFIG\w*|HOME|XDG_CONFIG_HOME|GIT_DIR|GIT_WORK_TREE)$/;
const ALIAS_TABLES = 32;
const ALIAS_TEXT = 64 * 1024;
const shq = (s: unknown): string => `'${String(s).replace(/'/g, "'\\''")}'`;
const realOf = (run: Run, p: string): string => {
  if (run.real.has(p)) return run.real.get(p) as string;
  let r = p;
  try { r = fs.realpathSync(p); } catch { /* keep the spelling */ }
  run.real.set(p, r);
  return r;
};
// `lookup` holds the GIT_CONFIG* / HOME / XDG_CONFIG_HOME / GIT_DIR / GIT_WORK_TREE values assigned before the call;
// the environment git gets is built only when the table is not read yet.
function aliasTable(run: Run, dir: string, args: string[], lookup: Map<string, string>, envKey: string | null): AliasTable {
  const key = JSON.stringify([dir, args, envKey]);
  if (run.aliasTables.has(key)) return run.aliasTables.get(key) as AliasTable;
  let res: AliasTable;
  if (run.spawns >= ALIAS_TABLES || run.budget.over()) res = { error: `past ${ALIAS_TABLES} alias tables` };
  else {
    run.spawns++;
    const env = Object.assign({}, process.env, Object.fromEntries(lookup), { GIT_OPTIONAL_LOCKS: '0' });
    const cwd = dir && exists(run, dir) ? dir : undefined;
    const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args, 'config', '-z', '--get-regexp', '^alias\\.'], { cwd, env, timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024, windowsHide: true });
    if (r.error || (r.status !== 0 && r.status !== 1)) res = { error: 'a lookup git could not answer' };
    else {
      const map = new Map<string, string>();
      for (const rec of String(r.stdout || '').split('\0')) {
        if (!rec.startsWith('alias.')) continue;
        const nl = rec.indexOf('\n');
        map.set((nl < 0 ? rec.slice(6) : rec.slice(6, nl)).toLowerCase(), nl < 0 ? '' : rec.slice(nl + 1));
      }
      res = { map, run: (argv: string[]) => spawnSync('git', ['-c', 'core.fsmonitor=false', ...args, ...argv], { cwd, env, timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }) };
    }
  }
  run.aliasTables.set(key, res);
  return res;
}
function aliasPass(text: string, base: string, depth: number, run: Run): AliasPass {
  const res: AliasPass = { text, reps: [], unread: -1 };
  if (!/git/i.test(text)) return res;
  if (run.budget.over()) { res.unread = 0; return res; }
  const command = joinContinuations(blankComments(blankHeredocs(text)));
  const P = parseShell(command);
  const anchor = anchorer(P.cds, base, normPath);
  const mark = (at: number): void => { if (res.unread < 0 || at < res.unread) res.unread = at; };
  // one pass for what a call reads from before it: assignments and same-command alias definitions, in order
  const events = P.assignEvents.slice();
  const calls = gitCalls(null, P);
  for (const call of calls) {
    if (call.sub !== 'config') continue;
    const w = call.argv;
    let k = 0;
    while (k < w.length && ((w[k] as string).startsWith('-') || w[k] === 'set')) k += /^(?:-f|--file|--blob)$/.test(w[k] as string) ? 2 : 1;
    const m = /^alias\.(.+)$/i.exec(w[k] || '');
    if (m && w[k + 1] !== undefined) events.push({ at: call.at, kind: 'alias', name: (m[1] as string).toLowerCase(), value: w.slice(k + 1).join(' ') });
  }
  events.sort((a, b) => a.at - b.at);
  // an xargs whose git subcommand comes from its input
  for (const cmd of P.cmds) {
    for (const c of cmd.cands) {
      if (c.name !== 'xargs') continue;
      const w = c.argv;
      let i = 0;
      let repl: string | null | undefined = null;
      while (i < w.length && (w[i] as string).startsWith('-')) {
        const f = w[i] as string;
        if (f === '--') { i++; break; }
        if (f === '-I') { repl = w[i + 1]; i += 2; continue; }
        if (/^-I./.test(f)) { repl = f.slice(2); i++; continue; }
        if (/^(?:-i|--replace)(?:=|$)/.test(f)) { repl = f.replace(/^(?:-i|--replace)=?/, '') || '{}'; i++; continue; }
        i += /^-[LnPsdEa]$/.test(f) || /^--(?:max-lines|max-args|max-procs|max-chars|delimiter|eof|arg-file)$/.test(f) ? 2 : 1;
      }
      if (normCmd(w[i] || '', P.assigns) !== 'git') continue;
      let j = i + 1;
      while (j < w.length && (w[j] as string).startsWith('-')) j += /^-[cC]$/.test(w[j] as string) || /^--(?:git-dir|work-tree|namespace)$/.test(w[j] as string) ? 2 : 1;
      if (!w[j] || (repl && (w[j] as string).includes(repl))) mark(c.args[i] ? (c.args[i] as Tok).s : (cmd.words[c.at] as Tok).s);
    }
  }
  let next = '';
  let last = 0;
  let ev = 0;
  const vars = new Map<string, string>();
  const defs = new Map<string, string>();
  const lookup = new Map<string, string>(); // the assignments git reads its configuration by
  let envKey: string | null = '';
  for (const call of calls) {
    for (; ev < events.length && (events[ev] as AssignEvent).at < call.at; ev++) {
      const e = events[ev] as AssignEvent;
      if (e.kind !== 'set') { defs.set(e.name, e.value); continue; }
      vars.set(e.name, e.value);
      if (LOOKUP_ENV.test(e.name)) { lookup.set(e.name, e.value); envKey = null; }
    }
    if (call.xargs) continue; // read above: its subcommand is the input's
    if (!call.sub || call.opaque || GIT_BUILTINS.has(call.sub)) continue;
    const name = call.sub.toLowerCase();
    let dir = anchor(call.at) || base;
    if (envKey === null) envKey = [...lookup].map(([k, v]) => `${k}=${v}`).join('\n');
    const args: string[] = [];
    for (const d of call.dirs) if (!isVar(d)) dir = path.resolve(dir, normPath(d));
    for (const cfg of call.config) args.push('-c', cfg);
    for (const ce of call.configEnv) {
      const m = /^([^=]+)=(.*)$/.exec(ce);
      if (!m) continue;
      const v = vars.has(m[2] as string) ? vars.get(m[2] as string) : process.env[m[2] as string];
      if (v !== undefined) args.push('-c', `${m[1]}=${v}`);
    }
    if (call.gitDir) args.push(`--git-dir=${call.gitDir}`);
    if (call.workTree) args.push(`--work-tree=${call.workTree}`);
    let value: string | undefined = defs.get(name);
    let table: AliasTable | null = null;
    if (value === undefined) {
      table = aliasTable(run, dir, args, lookup, envKey);
      if (table.error !== undefined) { mark(call.at); continue; }
      if (!table.map.has(name)) continue; // no such alias: git says so itself
      value = table.map.get(name);
    }
    if (depth >= 5) { mark(call.at); continue; }
    value = String(value).trim();
    if (!value || value.split(/\s+/)[0] === name) continue; // empty, or git's 'recursive alias' error: runs nothing
    let from = call.subAt;
    let to = call.subEnd;
    let replacement = value;
    if (value.startsWith('!')) {
      from = call.at;
      replacement = value.slice(1);
      if (!table) table = aliasTable(run, dir, args, lookup, envKey);
      let topDir = '';
      if (table.error === undefined) {
        if (table.top === undefined) {
          if (run.spawns >= ALIAS_TABLES) table.top = null;
          else { run.spawns++; const top = table.run(['rev-parse', '--show-toplevel']); table.top = !top.error && top.status === 0 ? String(top.stdout || '').trim() : ''; }
        }
        if (table.top === null) { mark(call.at); continue; }
        topDir = table.top;
      }
      if (topDir && realOf(run, topDir) !== realOf(run, dir)) {
        const end = call.args.length ? (call.args[call.args.length - 1] as Tok).e : call.subEnd;
        replacement = `(cd ${shq(topDir)} && ${replacement}${text.slice(to, end)})`;
        to = end;
      }
    }
    // the cap counts what the expansion ADDS, over every pass: a large script that merely uses an alias is read
    run.aliasAdded += Math.max(0, replacement.length - (to - from));
    if (run.aliasAdded > ALIAS_TEXT) { mark(call.at); break; }
    next += text.slice(last, from) + replacement;
    res.reps.push([from, to - from, replacement.length]);
    last = to;
  }
  if (res.reps.length) res.text = next + text.slice(last);
  return res;
}
export function expandGitAliases(command: unknown, opts: ScanOpts = {}): { text: string; unreadAt: number } {
  let text = String(command || '');
  let mark = -1;
  const base = opts.cwd || process.cwd();
  const run = opts.run || newRun(opts);
  for (let depth = 0; depth <= 5; depth++) {
    const r = aliasPass(text, base, depth, run);
    if (mark >= 0) {
      let d = 0;
      for (const [at, oldLen, newLen] of r.reps) if (at + oldLen <= mark) d += newLen - oldLen;
      mark += d;
    }
    if (r.unread >= 0 && (mark < 0 || r.unread < mark)) mark = r.unread;
    text = r.text;
    if (!r.reps.length) break;
  }
  return { text, unreadAt: mark };
}
