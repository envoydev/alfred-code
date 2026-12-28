// shell-writes-packages.mts - the shell text a package-manager call runs (packageRun).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import path from 'node:path';
import type { PackageInfo, Run, ScriptCwd, UnreadFile } from './shell-writes-types.mts';
import { isVar, singleQuote } from './shell-writes-quote.mts';
import { normPath } from './shell-writes-effects.mts';
import { packageAt, workspaceDirs } from './shell-writes-scripts-effects.mts';
import { BUN_BUILTIN, MAX_WORKSPACE_DIRS, NPM_NO_WORKSPACES, NPM_STRANGE, PKG_BUILTIN, PKG_LIFECYCLE, PKG_RUN, PKG_VALUE_OPTION, WS_PATTERN } from './shell-writes-scripts-constants.mts';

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
      if (name === 'npm' && (NPM_STRANGE.test(key) || (script === undefined && NPM_NO_WORKSPACES.test(a)))) {
        if (script !== undefined) continue;
        strange.add(k);
      }
      if (key === '--prefix' || key === '-C' || key === '--dir' || key === '--cwd') takeDir(val());
      else if (key === '-w' || key === '--workspace' || key === '--filter' || key === '-F') takeWs(val());
      else if (key === '-ws' || key === '--workspaces' || key === '-r' || key === '--recursive') allWs = true;
      else if (eq < 0 && PKG_VALUE_OPTION.test(a)) k++;
    }
  };
  options();
  while (argv[k] === '--') { k += 1; options(); }
  let sub = argv[k];
  if (name === 'yarn' && sub === 'workspace') { takeWs(argv[k + 1]); k += 2; sub = argv[k]; }
  if (!sub) return [];
  // `pnpm -r exec <command>` runs that command in every package: it is judged as typed
  if (name === 'pnpm' && sub === 'exec' && (allWs || ws.length || argv[k + 1] === '-r' || argv[k + 1] === '--recursive')) {
    let isShell = false;
    for (k += 1; argv[k]?.startsWith('-') && argv[k] !== '--'; k++) isShell ||= argv[k] === '-c' || argv[k] === '--shell-mode';
    const words = argv.slice(argv[k] === '--' ? k + 1 : k);
    return words.length ? [{ text: isShell ? words.join(' ') : words.map((w) => singleQuote(w)).join(' '), cwd: dir }] : [];
  }
  let led = false; // spelled in a way no script was read from before: an option between `run` and the name, or a bare `build`
  if (PKG_RUN[name]?.has(sub)) {
    k += 1;
    const from = k;
    options();
    if (argv[k] === '--') k += 1;
    led = k > from;
    script = argv[k];
    k += 1;
  } else if (PKG_LIFECYCLE.has(sub) && name !== 'bun') {
    script = sub === 't' || sub === 'tst' ? 'test' : sub;
    k += 1;
  } else if (name !== 'npm' && !PKG_BUILTIN.has(sub) && !(name === 'bun' && sub === BUN_BUILTIN)) {
    script = sub;
    led = sub === 'build';
    k += 1;
  } else return [];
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
  const extra = rest.length ? ` ${rest.map((r) => singleQuote(r)).join(' ')}` : '';
  const stood = strange.size ? packageRun(run, name, argv.filter((_, i) => !strange.has(i)), cwd) : late ? packageRun(run, name, [...argv.slice(0, at), '--', ...rest], cwd) : [];
  if (!Array.isArray(stood)) return stood;
  const root = packageAt(run, dir);
  if (!root) return stood;
  if (root.unread) return { unread: true, path: root.file, why: root.why };
  // A pattern filter in a spelling scripts were read from before stayed unread and asked: it stays so unless the whole
  // list is read. Every other call keeps the released reading, so it is never denied for a list read in part.
  const whole = !allWs && !led && !late && WS_PATTERN.test(ws[ws.length - 1] ?? '');
  // pnpm reads a script name that opens with `/` as a pattern of names
  if (whole && name === 'pnpm' && script.startsWith('/')) return { unread: true, path: root.file, why: `the script pattern '${script}'` };
  let pkgs: PackageInfo[] = [root];
  if (ws.length || allWs) {
    const how = { pnpm: whole && name === 'pnpm', whole, every: allWs && name === 'pnpm' };
    let dirs = workspaceDirs(run, root, how);
    // a call from inside a package names the workspaces of the root above it
    for (let top: PackageInfo = root; dirs !== null && !dirs.length;) {
      const up = packageAt(run, path.dirname(top.dir));
      if (!up || up.unread || up.dir === top.dir) break;
      top = up;
      dirs = workspaceDirs(run, up, how);
    }
    if (dirs === null) return { unread: true, path: root.file, why: `a workspace list read only in part, or past ${MAX_WORKSPACE_DIRS} packages` };
    const members = dirs.map((d) => packageAt(run, d)).filter((p): p is PackageInfo => Boolean(p));
    // the root is a package a call can name; a pattern (`web...`, `./packages/*`) picks among them all, so each one's script is read
    const all = allWs ? members : [root, ...members];
    if (allWs || (members.length && ws.some((w) => WS_PATTERN.test(w)))) pkgs = all;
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
