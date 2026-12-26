// shell-writes-scripts.mts - package scripts (packageAt, packageRun), the files a command writes a script into (writtenScripts) and the sensitive runner's line (runnerLine).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import fs from 'node:fs';
import path from 'node:path';
import type { Cmd, Heredoc, PackageInfo, PackageRead, Parsed, Run, RunnerLine, ScriptCwd, UnreadFile } from './shell-writes-constants.mts';
import { bodyOf, dequote, isVar } from './shell-writes-quote.mts';
import type { Tok } from './shell-writes-walk.mts';
import type { Cand } from './shell-writes-words.mts';
import { heredocOwners, wordsAfter } from './shell-writes-interp.mts';
import { echoOut, GLOB_CHARS, globMatch, isDir, listDir, normPath, printfOut, readScript, statOf } from './shell-writes-carried.mts';

// ---- package scripts ----------------------------------------------------------------------------------------------
const PKG_RUN: Record<string, Set<string>> = { npm: new Set(['run', 'run-script', 'rum', 'urn']), pnpm: new Set(['run', 'run-script']), yarn: new Set(['run']), bun: new Set(['run']) };
const PKG_LIFECYCLE = new Set(['test', 't', 'tst', 'start', 'stop', 'restart']);
const PKG_BUILTIN = new Set(['install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade', 'exec', 'dlx', 'x', 'create',
  'init', 'link', 'unlink', 'publish', 'pack', 'version', 'view', 'info', 'ls', 'list', 'outdated', 'why', 'audit', 'config', 'set', 'get',
  'cache', 'login', 'logout', 'whoami', 'help', 'bin', 'root', 'prefix', 'dedupe', 'prune', 'rebuild', 'store', 'workspace', 'workspaces',
  'import', 'patch', 'patch-commit', 'env', 'fetch', 'node', 'global', 'tag', 'dist-tag', 'owner', 'team', 'token', 'profile', 'search',
  'doctor', 'explain', 'fund', 'query', 'repo', 'docs', 'bugs', 'edit', 'explore', 'shrinkwrap', 'star', 'unstar', 'stars', 'deprecate',
  'access', 'hook', 'org', 'ping', 'completion', 'plugin', 'constraints', 'npm', 'set-script', 'pkg', 'sbom', 'diff', 'test']);
const BUN_BUILTIN = 'build'; // bun's own bundler; pnpm and yarn run the script of that name
// The nearest package.json at or above `dir`: { dir, file, scripts, name, workspaces }, { dir, file, unread, why } past the scan
// budget, or null.
function packageAt(run: Run, dir: string): PackageInfo | null {
  const visited = []; // every directory walked through answers the same, cached for the next call
  let res: PackageInfo | null = null;
  for (let d = dir, i = 0; i < 64; i++) {
    if (run.packages.has(d)) { res = run.packages.get(d) as PackageInfo | null; break; }
    visited.push(d);
    const file = path.join(d, 'package.json');
    const st = statOf(run, file);
    if (st && st.isFile()) {
      try {
        if (run.budget.take(st.size)) {
          const j = JSON.parse(fs.readFileSync(file, 'utf8'));
          res = { dir: d, file, scripts: j && typeof j.scripts === 'object' && j.scripts ? j.scripts : {}, name: j && j.name, workspaces: j && j.workspaces };
        } else res = { dir: d, file, unread: true, why: run.budget.why };
      } catch { res = { dir: d, file, scripts: {} }; }
      break;
    }
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  for (const v of visited) run.packages.set(v, res);
  return res;
}
// The workspace directories of a package: its `workspaces` (an array or { packages }) or a pnpm-workspace.yaml `packages:`
// list, each pattern a directory, `dir/*` or `dir/**` (one level, then one more). Past 256 directories: null (unread).
function workspaceDirs(run: Run, pkg: PackageRead): string[] | null {
  let pats: string[] | null = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : null);
  if (!pats) {
    try {
      const y = fs.readFileSync(path.join(pkg.dir, 'pnpm-workspace.yaml'), 'utf8');
      const lines = y.split(/\r?\n/);
      const at = lines.findIndex((l) => /^packages:[ \t]*$/.test(l));
      if (at >= 0) {
        pats = [];
        for (let i = at + 1; i < lines.length && /^[ \t]*-/.test(lines[i] as string); i++) pats.push((lines[i] as string).replace(/^[ \t]*-[ \t]*/, '').replace(/^['"]|['"]$/g, '').trim());
        pats = pats.filter(Boolean);
      }
    } catch { /* no pnpm workspace file */ }
  }
  if (!pats) return [];
  const out = [];
  for (const pat of pats) {
    if (pat.startsWith('!')) continue;
    const parts = pat.replace(/\/+$/, '').split('/');
    let dirs = [pkg.dir];
    for (const part of parts) {
      const next = [];
      for (const d of dirs) {
        if (part === '**') { next.push(d); for (const e of listDir(run, d) || []) next.push(path.join(d, e)); continue; }
        if (!GLOB_CHARS.test(part)) { next.push(path.join(d, part)); continue; }
        for (const e of listDir(run, d) || []) if (globMatch(part, e)) next.push(path.join(d, e));
      }
      dirs = next;
      if (dirs.length > 256) return null;
    }
    for (const d of dirs) { const names = listDir(run, d); if (names && names.has('package.json')) out.push(d); }
    if (out.length > 256) return null;
  }
  return out;
}
// The shell text a package-manager call runs, as [{ text, cwd }] - or { unread, path, why } when the call names
// scripts the reader cannot place (a workspace it cannot resolve).
export function packageRun(run: Run, name: string, argv: string[], cwd: string): ScriptCwd[] | UnreadFile {
  let dir = cwd;
  let k = 0;
  const ws: string[] = []; // each workspace the call names
  let script: string | undefined;
  let allWs = false as boolean;
  const takeDir = (v: string | undefined): void => { if (v && !isVar(v)) dir = path.resolve(dir, normPath(v)); };
  const takeWs = (v: string | undefined): void => { if (v) ws.push(v); };
  const strange = new Set<number>(); // where an option stands that npm does not know, so it runs the script as if it were not there
  // Read before the command word, between `run` and the script's name, and after an npm script's name.
  const options = (): void => {
    for (; k < argv.length && (argv[k] as string).startsWith('-') && argv[k] !== '--'; k++) {
      const a = argv[k] as string;
      const eq = a.indexOf('=');
      const key = eq < 0 ? a : a.slice(0, eq);
      const val = () => (eq < 0 ? argv[++k] : a.slice(eq + 1));
      if (name === 'npm' && (/^(?:--dir|--cwd|--filter|-F|-r|--recursive)$/.test(key) || (script === undefined && /^(?:-ws|--workspaces)=false$/.test(a)))) {
        if (script !== undefined) continue;
        strange.add(k);
      }
      if (key === '--prefix' || key === '-C' || key === '--dir' || key === '--cwd') takeDir(val());
      else if (key === '-w' || key === '--workspace' || key === '--filter' || key === '-F') takeWs(val());
      else if (key === '-ws' || key === '--workspaces' || key === '-r' || key === '--recursive') allWs = true;
      else if (eq < 0 && /^--(?:loglevel|registry|userconfig|cache|reporter)$/.test(a)) k++;
    }
  };
  options();
  while (argv[k] === '--') { k += 1; options(); }
  let sub = argv[k];
  if (name === 'yarn' && sub === 'workspace') { takeWs(argv[k + 1]); k += 2; sub = argv[k]; }
  if (!sub) return [];
  let led = false; // spelled in a way no script was read from before: an option between `run` and the name, or a bare `build`
  if (PKG_RUN[name] && PKG_RUN[name].has(sub)) { k += 1; const from = k; options(); if (argv[k] === '--') k += 1; led = k > from; script = argv[k]; k += 1; } else if (PKG_LIFECYCLE.has(sub) && name !== 'bun') { script = sub === 't' || sub === 'tst' ? 'test' : sub; k += 1; } else if (name !== 'npm' && !PKG_BUILTIN.has(sub) && !(name === 'bun' && sub === BUN_BUILTIN)) { script = sub; led = sub === 'build'; k += 1; } else return [];
  if (!script || script.startsWith('-')) return [];
  // what follows the script name - after `--`, or directly (pnpm, yarn, bun) - is handed to it
  let rest: string[];
  const start = dir;
  let late = false; // an option after the script's name names another package: what the call runs without it is judged too
  const at = k;
  if (name === 'npm') {
    // npm reads its own options after the script's name too (`npm run build -w web`), up to a `--`
    const words: string[] = [];
    const named = ws.length;
    const every = allWs;
    while (k < argv.length && argv[k] !== '--') { if ((argv[k] as string).startsWith('-')) options(); else words.push(argv[k++] as string); }
    rest = [...words, ...argv.slice(k + 1)];
    late = dir !== start || ws.length > named || allWs !== every;
  } else {
    rest = argv.slice(k);
    if (rest[0] === '--') rest = rest.slice(1);
  }
  const extra = rest.length ? ` ${rest.map((r) => `'${r.replace(/'/g, "'\\''")}'`).join(' ')}` : '';
  const stood = strange.size ? packageRun(run, name, argv.filter((_, i) => !strange.has(i)), cwd) : late ? packageRun(run, name, [...argv.slice(0, at), '--', ...rest], cwd) : [];
  if (!Array.isArray(stood)) return stood;
  const root = packageAt(run, dir);
  if (!root) return stood;
  if (root.unread) return { unread: true, path: root.file, why: root.why };
  let pkgs: PackageInfo[] = [root];
  if (ws.length || allWs) {
    const dirs = workspaceDirs(run, root);
    if (dirs === null) return { unread: true, path: root.file, why: 'a workspace list past 256 packages' };
    const all = dirs.map((d) => packageAt(run, d)).filter((p): p is PackageInfo => Boolean(p));
    if (allWs) pkgs = all;
    else {
      const named = (w: string): PackageInfo[] => all.filter((p) => p.dir === path.resolve(dir, normPath(w)) || p.name === w);
      const lost = ws.find((w) => !named(w).length);
      // `pnpm --filter 'web...' build` names a set, and a call from inside a package one this reader does not place. In a
      // spelling no script was read from before, every package there is gets judged; any other call stays unread, and asks.
      if (lost !== undefined && !(led || late)) return { unread: true, path: root.file, why: `the workspace '${lost}' it could not resolve` };
      pkgs = [...new Set(lost === undefined ? ws.flatMap(named) : [root, ...all])];
    }
  }
  const out: ScriptCwd[] = [...stood];
  for (const p of pkgs) {
    if (p.unread) return { unread: true, path: p.file, why: p.why };
    for (const s of [`pre${script}`, script, `post${script}`]) {
      const body = p.scripts[s];
      const text = `${body}${s === script ? extra : ''}`;
      if (typeof body === 'string' && body.trim() && !stood.some((t) => t.cwd === p.dir && t.text === text)) out.push({ text, cwd: p.dir });
    }
  }
  return out;
}

// The files this command writes a script into, keyed by absolute path, each with where it is written, so only a run
// after the write reads it: a heredoc into a redirect or a `tee` on its own line or at the end of its pipe; an `echo`,
// `printf` or `cat` redirected to it; a `tee` fed by such a stage; a `cp` / `mv` / `install` of another script (a
// directory destination takes the source's name). `>>` / `tee -a` add to what the file already holds.
export function writtenScripts(P: Parsed, raw: string, heredocs: Heredoc[], anchor: (at: number) => string | null, run: Run): Map<string, { at: number; text: string }> {
  const out = new Map<string, { at: number; text: string }>();
  const owners = heredocOwners(P, heredocs);
  const docOf = new Map();
  for (const h of heredocs) { const cmd = owners.get(h.index); if (cmd && !docOf.has(cmd)) docOf.set(cmd, h); }
  const absOf = (word: string, at: number): string | null => {
    const base = anchor(at);
    const p = normPath(word);
    if (isVar(p) || (!path.isAbsolute(p) && base === null)) return null;
    return path.resolve(base || '/', p);
  };
  const current = (abs: string): string => (out.has(abs) ? (out.get(abs) as { at: number; text: string }).text : (((readScript(run, abs) || {}) as { text?: string }).text || ''));
  const put = (word: string, at: number, text: string, append?: boolean): void => {
    const abs = absOf(word, at);
    if (!abs || typeof text !== 'string') return;
    out.set(abs, { at, text: (append ? current(abs) : '') + text });
  };
  const readOf = (word: string, at: number): string | null => { const abs = absOf(word, at); return abs ? current(abs) : null; };
  // what one simple command prints to its stdout, when the text alone says: echo, printf, cat of files or a heredoc
  const printed = (cmd: Cmd): string | null => {
    const c = cmd.cands[0];
    if (!c) return null;
    const at = (cmd.words[c.at] as Tok).s;
    if (c.name === 'echo') return echoOut(wordsAfter(raw, cmd, c));
    if (c.name === 'printf') return printfOut(wordsAfter(raw, cmd, c));
    if (c.name === 'cat') {
      const files = c.argv.filter((a) => a && !a.startsWith('-'));
      const h = docOf.get(cmd);
      if (!files.length) return h ? bodyOf(raw, h) : null;
      let text = '';
      for (const f of files) { const t = readOf(f, at); if (t === null) return null; text += t; }
      return text;
    }
    return null;
  };
  for (const el of P.elems) {
    const stages = el.cmds;
    for (let i = 0; i < stages.length; i++) {
      const cmd = stages[i] as Cmd;
      const c = cmd.cands[0];
      const at = c ? (cmd.words[c.at] as Tok).s : (cmd.redirs[0] ? cmd.redirs[0].at : el.from);
      const h = docOf.get(cmd);
      // a redirect of this stage's own output into a file
      for (const r of cmd.redirs) {
        if (!(r.op === '>' || r.op === '>>' || r.op === '>|') || !r.target) continue;
        const text = h && (!c || c.name === 'cat' || !['echo', 'printf'].includes(c.name)) && !(c && c.name === 'cat' && c.argv.some((a) => !a.startsWith('-')))
          ? bodyOf(raw, h) : printed(cmd);
        if (text !== null && text !== undefined) put(dequote(r.target.raw), r.at, text, r.op === '>>');
      }
      if (c && c.name === 'tee') {
        let feed = h ? bodyOf(raw, h) : null;
        for (let j = i - 1; feed === null && j >= 0 && i - j <= 16; j--) {
          const prev = (stages[j] as Cmd).cands[0];
          if (prev && (prev.name === 'tee' || (prev.name === 'cat' && !prev.argv.some((a) => !a.startsWith('-')) && !docOf.get(stages[j])))) continue;
          feed = printed(stages[j] as Cmd);
          if (feed === null && docOf.get(stages[j])) feed = bodyOf(raw, docOf.get(stages[j]));
          break;
        }
        const append = c.argv.some((a) => a === '-a' || a === '--append');
        if (feed !== null) for (const a of c.argv) if (a && !a.startsWith('-')) put(a, at, feed, append);
      }
      if (c && (c.name === 'cp' || c.name === 'mv' || c.name === 'install')) {
        const args = c.argv.filter((a) => a && !a.startsWith('-'));
        if (args.length >= 2) {
          const dest = args[args.length - 1] as string;
          const destAbs = absOf(dest, at);
          let toDir;
          for (const src of args.slice(0, -1)) {
            const text = destAbs ? readOf(src, at) : null;
            if (!text || !destAbs) continue; // only a script copied somewhere can run from there
            if (toDir === undefined) toDir = dest.endsWith('/') || isDir(run, destAbs);
            const target = toDir ? path.join(destAbs, path.basename(normPath(src))) : destAbs;
            out.set(target, { at, text });
          }
        }
      }
    }
  }
  return out;
}

// THE SENSITIVE RUNNER (audit 2026-10-30 HK-01, the BLOCKER): `node <path>/guard-secret-value.js --with-sensitive --
// "<command line>"` - the route alfred-security.md mandates and every session's `Sensitive data:` line prints - runs its line
// through a shell (`spawn(line, { shell: true })`: sh, cmd.exe on Windows) with the store's values in its environment, and
// no guard read that line: `rm -rf ~`, a force push to main, `cat .env`, a write outside the project and an ungated commit
// all ran through it. It is a carried script here, like `sh -c`, so every guard reading this module judges the line: one
// word after `--` (or after the flag) is the line itself, several words are one command line, each quoted for the shell -
// the runner's own rule. The runner masks only the store's exact values in what the line prints; it never made the line
// safe. Returns { text, at, end, mapped } for the call `c`, or null.
export const runnerQuote = (w: string): string => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);
// A word whose quoted text IS what the carried shell runs, so a position in it maps back to the command: a single-quoted
// word, or a double-quoted one holding none of bash's double-quote escapes. Bash undoes `\"`, `\$`, `\\`, a backslashed
// backtick and a backslashed newline before the word is handed on, so such a word's line is its DEQUOTED text, mapped
// nowhere (final review 2026-10-30, FB: `-- "bash -c \"rm -rf ~\""`, `-- "cat \".env\""` and `bash -c "rm -rf
// \"\$HOME\""` were judged as the raw text, every escape kept, and passed).
const DQ_ESCAPE = /\\[$`"\\\n]/;
export const verbatimWord = (t: Tok | null | undefined, P: Parsed): boolean => !!t && (t.raw[0] === "'" || (t.raw[0] === '"' && !DQ_ESCAPE.test(t.raw)))
  && P.spans.some((s) => s[0] === t.s && s[1] === t.e);
// The script word is the one right before `--with-sensitive`, whatever its spelling: node's own options may take a
// separate value (`--disable-warning X`, `--report-dir X`, `--openssl-config X` - no table of them stays complete), and
// the script may be a variable or a substitution (`node "$G"`, `node "$(ls ... | tail -1)"`) - each passed unjudged
// behind a basename test (final review 2026-10-30, FB). Another script given `--with-sensitive` is judged too: a line
// judged that never ran through a shell costs a block, a runner missed ran its line unread.
export function runnerLine(c: Cand, P: Parsed, bound: (t: Tok | undefined) => string | null = () => null): RunnerLine | null {
  if (c.name !== 'node' && c.name !== 'nodejs') return null;
  const argv = c.argv;
  let k = -1;
  for (let j = 0; j + 1 < argv.length; j++) {
    if (/^-(?:e|p|pe|-eval|-print)$|^--(?:eval|print)=/.test(argv[j] as string)) return null; // an inline script is the runtime reader's
    if (argv[j + 1] === '--with-sensitive' && !/^-./.test(argv[j] as string)) { k = j; break; }
  }
  if (k < 0) return null;
  let from = k + 2;
  if (argv[from] === '--') from++;
  const words = argv.slice(from);
  if (!words.length) return null;
  // an unquoted word is passed as the outer shell expands it (`~`, `$HOME`), which the line's own shell expands alike;
  // a quoted one reaches the runner as text and is quoted again for its shell
  if (words.length > 1) return { text: c.args.slice(from).map((t: Tok, i: number) => (/^[^'"\\]*$/.test(t.raw) ? t.raw : runnerQuote(words[i] as string))).join(' '), mapped: false };
  const t = c.args[from] as Tok;
  const named = bound(t);
  if (named !== null) return { text: named, mapped: false, bound: true };
  return verbatimWord(t, P) ? { text: t.raw.slice(1, -1), at: t.s + 1, end: t.e - 1, mapped: true } : { text: words[0] as string, mapped: false };
}
