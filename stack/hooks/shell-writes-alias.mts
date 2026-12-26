// shell-writes-alias.mts - git aliases: the expansion of every alias a command runs, in place (expandGitAliases).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import path from 'node:path';
import type { AliasPass, AliasTable, AssignEvent, GitCall, Parsed, ScanOpts, Run, Tok } from './shell-writes-types.mts';
import { ALIAS_PASSES, ALIAS_TEXT, GIT_BUILTINS, LOOKUP_ENV } from './shell-writes-constants.mts';
import { aliasTable, newRun, normPath, realOf, topOf } from './shell-writes-effects.mts';
import { blankComments, blankHeredocs, isVar, joinContinuations, singleQuote } from './shell-writes-quote.mts';
import { parseShell } from './shell-writes-walk.mts';
import { normCmd } from './shell-writes-tok.mts';
import { anchorer } from './shell-writes-anchor.mts';
import { gitCalls } from './shell-writes-rules.mts';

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
// The aliases the command itself defines (`git config alias.x commit`), as events beside its assignments.
function aliasDefinitions(calls: GitCall[]): AssignEvent[] {
  const events: AssignEvent[] = [];
  for (const call of calls) {
    if (call.sub !== 'config') continue;
    const w = call.argv;
    let k = 0;
    while (k < w.length && ((w[k] as string).startsWith('-') || w[k] === 'set')) k += /^(?:-f|--file|--blob)$/.test(w[k] as string) ? 2 : 1;
    const m = /^alias\.(.+)$/i.exec(w[k] || '');
    if (m && w[k + 1] !== undefined) events.push({ at: call.at, kind: 'alias', name: (m[1] as string).toLowerCase(), value: w.slice(k + 1).join(' ') });
  }
  return events;
}
// The places a git subcommand comes from an xargs input (`xargs -I% git %`, `... | xargs git`): no reader of the text knows it.
function inputSubcommands(P: Parsed): number[] {
  const at: number[] = [];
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
      if (!w[j] || (repl && (w[j] as string).includes(repl))) at.push(c.args[i] ? (c.args[i] as Tok).s : (cmd.words[c.at] as Tok).s);
    }
  }
  return at;
}
// The global options a lookup for `call` repeats: its `-c` flags, its `--config-env` values (`vars`, then the environment) and its folders.
function lookupArgs(call: GitCall, vars: Map<string, string>): string[] {
  const args: string[] = [];
  for (const cfg of call.config) args.push('-c', cfg);
  for (const ce of call.configEnv) {
    const m = /^([^=]+)=(.*)$/.exec(ce);
    if (!m) continue;
    const v = vars.has(m[2] as string) ? vars.get(m[2] as string) : process.env[m[2] as string];
    if (v !== undefined) args.push('-c', `${m[1]}=${v}`);
  }
  if (call.gitDir) args.push(`--git-dir=${call.gitDir}`);
  if (call.workTree) args.push(`--work-tree=${call.workTree}`);
  return args;
}
// One pass over the text: each alias call expanded once.
function aliasPass(text: string, base: string, depth: number, run: Run): AliasPass {
  const res: AliasPass = { text, reps: [], unread: -1 };
  if (!/git/i.test(text)) return res;
  if (run.budget.over()) { res.unread = 0; return res; }
  const command = joinContinuations(blankComments(blankHeredocs(text)));
  const P = parseShell(command);
  const anchor = anchorer(P.cds, base, normPath);
  const mark = (at: number): void => { if (res.unread < 0 || at < res.unread) res.unread = at; };
  // one pass for what a call reads from before it: assignments and same-command alias definitions, in order
  const calls = gitCalls(null, P);
  const events = [...P.assignEvents, ...aliasDefinitions(calls)];
  events.sort((a, b) => a.at - b.at);
  for (const at of inputSubcommands(P)) mark(at);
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
    for (const d of call.dirs) if (!isVar(d)) dir = path.resolve(dir, normPath(d));
    const args = lookupArgs(call, vars);
    let value: string | undefined = defs.get(name);
    let table: AliasTable | null = null;
    if (value === undefined) {
      table = aliasTable(run, dir, args, lookup, envKey);
      if (table.error !== undefined) { mark(call.at); continue; }
      if (!table.map.has(name)) continue; // no such alias: git says so itself
      value = table.map.get(name);
    }
    if (depth >= ALIAS_PASSES) { mark(call.at); continue; }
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
        const top = topOf(run, table);
        if (top === null) { mark(call.at); continue; }
        topDir = top;
      }
      if (topDir && realOf(run, topDir) !== realOf(run, dir)) {
        const end = call.args.length ? (call.args[call.args.length - 1] as Tok).e : call.subEnd;
        replacement = `(cd ${singleQuote(topDir)} && ${replacement}${text.slice(to, end)})`;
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
// A command with every git alias it runs expanded in place, and the first call left unread (-1: none).
export function expandGitAliases(command: unknown, opts: ScanOpts = {}): { text: string; unreadAt: number } {
  let text = String(command || '');
  let mark = -1;
  const base = opts.cwd || process.cwd();
  const run = opts.run || newRun(opts);
  for (let depth = 0; depth <= ALIAS_PASSES; depth++) {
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
