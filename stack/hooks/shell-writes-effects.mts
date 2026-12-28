// shell-writes-effects.mts - what a scan reads from outside the command: script files, folders, Makefiles and git's aliases, each once per run.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import { spawnSync } from 'node:child_process';
import fs, { type Stats } from 'node:fs';
import { scanBudget } from './hook-prelude.mts';
import type { AliasOk, AliasTable, Run, RunOpts, ScriptRead } from './shell-writes-types.mts';
import { ALIAS_TABLES, GIT_LOOKUP_BUFFER, GIT_LOOKUP_MS, homeDir, NAMES_GIT, NAMES_GIT_BYTES, nativePath, SCRIPT_CHUNK, SCRIPT_HEAD, SHELLS } from './shell-writes-constants.mts';
import { unquote } from './shell-writes-quote.mts';

// A path as the command spells it, for this system: `~` expanded, its quotes off, a Git Bash mount path made native.
export const normPath = (t: unknown): string => {
  const s = String(t);
  const c = s[0];
  if (c !== '~' && c !== '"' && c !== "'" && s[s.length - 1] !== '"' && s[s.length - 1] !== "'" && process.platform !== 'win32') return s;
  return nativePath(unquote(s).replace(/^~(?=\/|$)/, homeDir()));
};
// Does a `#!` line run a shell? Its interpreter word, or the word `env` runs past its own flags, names one.
function shebangShell(line: string): boolean {
  const words = line.slice(2).trim().split(/[ \t]+/);
  let k = 0;
  const base = (w: string | undefined): string => (w || '').slice((w || '').lastIndexOf('/') + 1);
  if (base(words[k]) === 'env') { k++; while (k < words.length && (words[k] as string).startsWith('-')) k++; }
  return SHELLS.has(base(words[k]));
}
// One scan RUN: the budget, the unread list, and the caches every nested scan and alias pass shares.
export function newRun(opts: RunOpts = {}): Run {
  return {
    budget: opts.budget || scanBudget(),
    unread: [],
    listing: new Map(),
    stats: new Map(),
    files: new Map(),
    aliasTables: new Map(),
    spawns: 0,
    packages: new Map(),
    makefiles: new Map(),
    real: new Map(),
    aliasAdded: 0,
  };
}
export const listDir = (run: Run, dir: string): Set<string> | null => {
  if (run.listing.has(dir)) return run.listing.get(dir) as Set<string> | null;
  let names: Set<string> | null = null;
  try { names = new Set(fs.readdirSync(dir)); } catch { names = null; }
  run.listing.set(dir, names);
  return names;
};
// A path's stat, once per run (null when it is not there) - a stat that does not throw, since a script naming
// thousands of paths that do not exist made each miss an exception, and listing a directory to answer it read the
// whole OS temp directory once per scan.
export const statOf = (run: Run, p: string): Stats | null => {
  if (run.stats.has(p)) return run.stats.get(p) as Stats | null;
  let st: Stats | null = null;
  try { st = fs.statSync(p, { throwIfNoEntry: false }) || null; } catch { st = null; }
  run.stats.set(p, st);
  return st;
};
export const exists = (run: Run, p: string): boolean => !!statOf(run, p);
export const isDir = (run: Run, p: string): boolean => { const st = statOf(run, p); return !!st && st.isDirectory(); };
// A file a shell would run: a regular text file, read whole under the scan budget. Run by its path, only one whose
// first line names a shell, or no interpreter at all (the calling shell runs it then). Returns { text }, { unread, path,
// why } or null (not a script: missing, a directory, a binary, another interpreter).
export function readScript(run: Run, abs: string, direct?: boolean): ScriptRead | null {
  const key = `${direct ? 'x' : 'r'}${abs}`;
  if (run.files.has(key)) return run.files.get(key) as ScriptRead | null;
  let res: ScriptRead | null = null;
  let fd: number | undefined;
  try {
    const st = statOf(run, abs);
    if (st) {
      if (st.isFile()) {
        fd = fs.openSync(abs, 'r');
        const head = Buffer.alloc(Math.min(st.size, SCRIPT_HEAD));
        fs.readSync(fd, head, 0, head.length, 0);
        const nl = head.indexOf(10);
        const firstLine = head.subarray(0, nl < 0 ? head.length : nl);
        if (!firstLine.includes(0)) {
          const first = firstLine.toString('utf8');
          if (!(direct && first.startsWith('#!') && !shebangShell(first))) {
            // Read to the first NUL byte and charge what was read, once: a self-extracting installer is a shell head and
            // a binary payload, and the payload is no script text (2.1.6 re-verify 4 R4-m2).
            const chunks: Buffer[] = [];
            let over = false;
            for (let pos = 0; ; pos += SCRIPT_CHUNK) {
              const b = Buffer.alloc(SCRIPT_CHUNK);
              const n = fs.readSync(fd, b, 0, SCRIPT_CHUNK, pos);
              if (n <= 0) break;
              const nul = b.subarray(0, n).indexOf(0);
              const used = nul < 0 ? n : nul;
              if (!run.budget.take(used)) { over = true; break; }
              chunks.push(b.subarray(0, used));
              if (nul >= 0) break;
            }
            res = over ? { unread: true, path: abs, why: run.budget.why } : { text: Buffer.concat(chunks).toString('utf8') };
          }
        }
      }
    }
  } catch { res = null; } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already closed */ }
  }
  run.files.set(key, res);
  return res;
}
// A Makefile's text, read under the scan budget: null where there is no such file, unread past the budget.
export function makefileText(run: Run, file: string): ScriptRead | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    if (!run.budget.take(st.size)) return { unread: true, path: file, why: run.budget.why };
    return { text: fs.readFileSync(file, 'utf8') };
  } catch { return null; }
}
// A folder's real path, once per run; the spelling itself where it has none.
export const realOf = (run: Run, p: string): string => {
  if (run.real.has(p)) return run.real.get(p) as string;
  let r = p;
  try { r = fs.realpathSync(p); } catch { /* keep the spelling */ }
  run.real.set(p, r);
  return r;
};
// The aliases git holds for a call in `dir` with these global options, as a table read once per run; an error where git could not answer.
// `lookup` holds the GIT_CONFIG* / HOME / XDG_CONFIG_HOME / GIT_DIR / GIT_WORK_TREE values assigned before the call;
// the environment git gets is built only when the table is not read yet.
export function aliasTable(run: Run, dir: string, args: string[], lookup: Map<string, string>, envKey: string | null): AliasTable {
  const key = JSON.stringify([dir, args, envKey]);
  if (run.aliasTables.has(key)) return run.aliasTables.get(key) as AliasTable;
  let res: AliasTable;
  if (run.spawns >= ALIAS_TABLES || run.budget.over()) res = { error: `past ${ALIAS_TABLES} alias tables` };
  else {
    run.spawns++;
    const env = Object.assign({}, process.env, Object.fromEntries(lookup), { GIT_OPTIONAL_LOCKS: '0' });
    const cwd = dir && exists(run, dir) ? dir : undefined;
    const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args, 'config', '-z', '--get-regexp', '^alias\\.'], { cwd, env, timeout: GIT_LOOKUP_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_LOOKUP_BUFFER, windowsHide: true });
    if (r.error || (r.status !== 0 && r.status !== 1)) res = { error: 'a lookup git could not answer' };
    else {
      const map = new Map<string, string>();
      for (const rec of String(r.stdout || '').split('\0')) {
        if (!rec.startsWith('alias.')) continue;
        const nl = rec.indexOf('\n');
        map.set((nl < 0 ? rec.slice(6) : rec.slice(6, nl)).toLowerCase(), nl < 0 ? '' : rec.slice(nl + 1));
      }
      res = { map, run: (argv: string[]) => spawnSync('git', ['-c', 'core.fsmonitor=false', ...args, ...argv], { cwd, env, timeout: GIT_LOOKUP_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }) };
    }
  }
  run.aliasTables.set(key, res);
  return res;
}
// The top folder of the checkout a table was read in, once per table: '' where there is none, null past the spawns a run may make.
export function topOf(run: Run, table: AliasOk): string | null {
  if (table.top === undefined) {
    if (run.spawns >= ALIAS_TABLES) table.top = null;
    else { run.spawns++; const top = table.run(['rev-parse', '--show-toplevel']); table.top = !top.error && top.status === 0 ? String(top.stdout || '').trim() : ''; }
  }
  return table.top;
}
// Does a file name git anywhere? One too large to read, or that cannot be read, counts as naming it.
export const namesGit = (file: string): boolean => {
  try { return fs.statSync(file).size > NAMES_GIT_BYTES || NAMES_GIT.test(fs.readFileSync(file, 'latin1')); } catch { return true; }
};
