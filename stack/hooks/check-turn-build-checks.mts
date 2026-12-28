// check-turn-build-checks.mts - what the turn's build check runs and reads: the turn's changed files from git, the root each one builds under, and one compiler run per root.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BUDGET_MS, CS_ERROR_LINE, CS_FILE, GIT_TIMEOUT_MS, MAX_BUFFER_BYTES, MAX_LINES, NOT_BUILT_LINE, NOT_RESTORED_LINE, NO_OWN_FILES, OWN_INCLUDE, OWN_REFERENCES, REFERENCE_FILE, TIMESTAMP_FIELD, TRANSCRIPT_HEAD_BYTES, TS_ERROR_LINE, TS_FILE, WIN } from './check-turn-build-constants.mts';
import type { Outcome, Root, Spawn } from './check-turn-build-types.mts';

const inside = (file: string, root: string): boolean => { const rel = path.relative(root, file); return !!rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };

// The nearest directory at or above `dir`, and not above `root`, that `has` a match.
function nearestUp<T>(dir: string, root: string, has: (dir: string) => T | null): T | null
{
  for (let folder = dir; ; folder = path.dirname(folder))
  {
    const hit = has(folder);
    if (hit) return hit;
    if (folder === root || path.dirname(folder) === folder || !inside(folder, root)) return null;
  }
}
const tsconfigIn = (d: string): string | null => { const f = path.join(d, 'tsconfig.json'); return fs.existsSync(f) ? f : null; };
const csprojIn = (d: string): string | null => { try { const n = fs.readdirSync(d).filter((x) => /\.csproj$/i.test(x)).sort()[0]; return n ? path.join(d, n) : null; } catch { return null; } };
const tscIn = (d: string): string | null => { const f = path.join(d, 'node_modules', '.bin', WIN ? 'tsc.cmd' : 'tsc'); return fs.existsSync(f) ? f : null; };
// A solution tsconfig - `"files": []` and references, as the Angular CLI and Vite write it - compiles nothing itself, so
// the configs beside it are checked in its place. A reference to a folder needs no row: that folder's own tsconfig.json is
// the nearest one to its files. A config that references another itself is left out: the compiler reads that project from its
// last build, and a missing or an old one gives errors on correct code. Read by pattern, since the file may hold comments; unreadable or any other shape is itself.
const standsAlone = (config: string): boolean => { try { return !OWN_REFERENCES.test(fs.readFileSync(config, 'utf8')); } catch { return false; } };
function configsOf(config: string): string[]
{
  let text = '';
  try { text = fs.readFileSync(config, 'utf8'); } catch { return [config]; }
  if (!NO_OWN_FILES.test(text) || OWN_INCLUDE.test(text)) return [config];
  const beside = [...text.matchAll(REFERENCE_FILE)].map((m) => path.join(path.dirname(config), m[1] as string)).filter(standsAlone);
  return beside.length ? [...new Set(beside)] : [config];
}

// The written source files, grouped by the root each one builds under: one entry per tsconfig or csproj.
export function groupRoots(files: string[], root: string): Root[]
{
  const roots = new Map<string, Root>();
  for (const file of files)
  {
    if (!inside(file, root)) continue;
    const dir = path.dirname(file);
    if (TS_FILE.test(file))
    {
      const config = nearestUp(dir, root, tsconfigIn);
      if (!config) continue;
      const cwd = path.dirname(config);
      for (const own of configsOf(config))
        if (!roots.has(own)) roots.set(own, { kind: 'ts', config: own, cwd, bin: nearestUp(cwd, root, tscIn) });
    }
    else if (CS_FILE.test(file))
    {
      const config = nearestUp(dir, root, csprojIn);
      if (!config || roots.has(config)) continue;
      roots.set(config, { kind: 'cs', config, cwd: path.dirname(config), bin: 'dotnet' });
    }
  }
  return [...roots.values()];
}

// The command line for one root. On Windows the tsc shim is a .cmd, which Node spawns only through the
// shell - and cmd.exe splits an unquoted path at its first space (C:\Users\First Last\...), so the
// shim's path is quoted there. Every other launch is a plain argv, no shell.
export function commandFor(target: Root, win = WIN): { cmd: string | null; args: string[]; shell: boolean }
{
  const shell = win && target.kind === 'ts';
  const args = target.kind === 'ts' ? ['--noEmit', '-p', path.basename(target.config)] : ['build', '--no-restore', '-v', 'q', target.config];
  return { cmd: shell ? `"${target.bin}"` : target.bin, args, shell };
}

// Runs each root's check inside one shared budget; returns the first MAX_LINES distinct error lines and
// one outcome per root. `spawn` is spawnSync's shape, injected so the budget and timeouts are testable.
export function runChecks(roots: Root[], { budgetMs = BUDGET_MS, spawn = spawnSync, now = Date.now }: { budgetMs?: number; spawn?: Spawn; now?: () => number } = {}): { errors: string[]; outcomes: Outcome[] }
{
  const started = now();
  const errors: string[] = [];
  const outcomes: Outcome[] = [];
  for (const target of roots)
  {
    const left = budgetMs - (now() - started);
    if (!target.bin || left <= 0) { outcomes.push({ root: target.config, outcome: target.bin ? 'no-budget' : 'missing' }); continue; }
    const { cmd, args, shell } = commandFor(target);
    const result = spawn(cmd as string, args, { cwd: target.cwd, encoding: 'utf8', timeout: left, shell, windowsHide: true, maxBuffer: MAX_BUFFER_BYTES }) || {};
    if (result.error && result.error.code === 'ENOENT') { outcomes.push({ root: target.config, outcome: 'missing' }); continue; }
    if (result.status === null) { outcomes.push({ root: target.config, outcome: 'timeout' }); continue; }
    const pattern = target.kind === 'ts' ? TS_ERROR_LINE : CS_ERROR_LINE;
    const lines = `${result.stdout || ''}\n${result.stderr || ''}`.split(/\r?\n/).filter((l) => pattern.test(l));
    // TS6305: a project this config references was never built, so its types are unknown and every line after may come from that.
    if (target.kind === 'ts' && lines.some((l) => NOT_BUILT_LINE.test(l))) { outcomes.push({ root: target.config, outcome: 'not-built' }); continue; }
    // A project never restored fails `--no-restore` with NETSDK1004 (no assets file) on every line - not this turn's
    // error, and the check never restores, as its header says. A pass, said in the outcome (audit 2026-10-08 row 45).
    if (target.kind === 'cs' && result.status !== 0 && lines.length && lines.every((l) => NOT_RESTORED_LINE.test(l)))
    { outcomes.push({ root: target.config, outcome: 'not-restored' }); continue; }
    outcomes.push({ root: target.config, outcome: result.status === 0 ? 'clean' : 'errors', errors: lines.length });
    for (const l of lines) if (errors.length < MAX_LINES && !errors.includes(l.trim())) errors.push(l.trim());
  }
  return { errors, outcomes };
}

// This turn's changed files, absolute: every path `git status` lists under the repo - tracked changes and untracked
// files, a rename by its new name - whose mtime is past `since`. A deleted file has no mtime and is skipped: the
// edits that removed its uses are listed. Not a git work tree, or git failing: none. Git prints the repo top's REAL
// path (macOS: /private/var/... for a /var/... project dir), so the files are spelled from `root` as the caller
// spells it - groupRoots holds every file to that root.
export function changedSince(root: string, since: number, { spawn = spawnSync }: { spawn?: Spawn } = {}): string[]
{
  const git = (args: string[]) => spawn('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: MAX_BUFFER_BYTES, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }) || {};
  const top = git(['rev-parse', '--show-toplevel']);
  const status = top.status === 0 ? git(['status', '--porcelain=v1', '-z', '--untracked-files=all']) : null;
  if (!status || status.status !== 0) return [];
  let realRoot = root;
  try { realRoot = fs.realpathSync.native(root); } catch { /* a root that cannot be resolved keeps its spelling */ }
  const base = path.resolve(root, path.relative(realRoot, String(top.stdout).trim()));
  const entries = String(status.stdout || '').split('\0');
  const files: string[] = [];
  for (let i = 0; i < entries.length; i++)
  {
    const entry = entries[i] as string;
    if (entry.length < 4) continue;
    if (/^[RC]/.test(entry)) i++; // the rename's or copy's old path follows its new one
    const file = path.resolve(base, entry.slice(3));
    try { if (fs.statSync(file).mtimeMs > since) files.push(file); } catch { /* deleted: no mtime */ }
  }
  return files;
}

// When this session began: the transcript's first timestamp, else the file's birth time, else 0 (unknown).
export function sessionStartMs(transcript: string): number
{
  if (!transcript) return 0;
  try
  {
    const fd = fs.openSync(transcript, 'r');
    const head = Buffer.alloc(TRANSCRIPT_HEAD_BYTES);
    let read = 0;
    try { read = fs.readSync(fd, head, 0, head.length, 0); }
    finally { fs.closeSync(fd); }
    const stamp = TIMESTAMP_FIELD.exec(head.toString('utf8', 0, read));
    const at = Date.parse(stamp?.[1] ?? '');
    if (at > 0) return at;
    const born = fs.statSync(transcript).birthtimeMs;
    return born > 0 ? born : 0;
  }
  catch { return 0; }
}
