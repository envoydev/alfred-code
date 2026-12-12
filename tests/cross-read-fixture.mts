// TEST HELPER (not shipped): the fixture the guard-cross-read suites share - a fake home holding the project (work/proj)
// and the folders the zone rules tell apart, the guard run as its own process under it, and the verdict helpers. Each
// suite calls isolateHookSuite({ ownTmp: true }) itself, before its first case.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { scrubbed, verdictOf } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';  // every external command but node through the one Windows-safe spawn

export const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-cross-project-write.js');
export const PLUGIN_ROOT = path.join(import.meta.dirname, '..');
const STRIPPED = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PROJECT_DIR_NAME', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
export interface Fixture
{
  outer: string;
  home: string;
  at: (...parts: string[]) => string;
  put: (rel: string, text?: string) => string;
  proj: string;
  other: string;
  own: string;
  foreign: string;
  tmp: string;
  rm: () => void;
}
type Payload = Record<string, unknown>;
type EnvExtra = Record<string, string>;
type Run = SpawnSyncReturns<string>;
interface BlockRow { detail: { branch?: string; names?: string[] } }
export const git = (cwd: string, ...args: string[]) => spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' });
export const keyOf = (dir: string): string => fs.realpathSync.native(dir).normalize('NFC').replace(/[^A-Za-z0-9]/g, '-');

// A fake home holding the project (work/proj) and the folders the zone rules tell apart.
function fixture(): Fixture {
  const outer = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'xread-')));
  const home = path.join(outer, 'home');
  const at = (...parts: string[]) => path.join(home, ...parts);
  const put = (rel: string, text = 'x\n'): string => { const file = at(...rel.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  const proj = at('work', 'proj');
  fs.mkdirSync(proj, { recursive: true });
  git(proj, 'init', '-q');
  put('work/proj/x');
  const other = put('other-proj/notes.md');
  for (const rel of ['.nvm/x', 'go/pkg/mod/x', 'go/src/other/x', 'miniconda3/lib/x', 'Android/Sdk/x', 'tmp-area/t.txt']) put(rel);
  const own = put(`.claude/projects/${keyOf(proj)}/memory/MEMORY.md`);
  const foreign = put('.claude/projects/-elsewhere-other-key/memory/MEMORY.md');
  return { outer, home, at, put, proj, other, own, foreign, tmp: at('tmp-area'), rm: () => fs.rmSync(outer, { recursive: true, force: true }) };
}
export function envOf(fx: Fixture, extra: EnvExtra = {}): NodeJS.ProcessEnv {
  const env = scrubbed();
  for (const k of STRIPPED) delete env[k];
  // Windows names are case-free, and a child handed two spellings of one name ('PROGRAMFILES', 'ProgramFiles') keeps the
  // first in sort order - the runner's own value, not the test's (CI Windows leg, 2026-11-28)
  // Windows also sets a 64-bit child's ProgramFiles from ProgramW6432 as it starts it (measured on a Windows 11 VM, x64
  // node 26), so a test value for ProgramFiles reaches the hook only beside the same ProgramW6432
  const programFiles = Object.keys(extra).find((x) => x.toLowerCase() === 'programfiles');
  if (process.platform === 'win32' && programFiles) extra = { ProgramW6432: extra[programFiles] as string, ...extra };
  if (process.platform === 'win32') for (const k of Object.keys(env)) if (Object.keys(extra).some((x) => x.toLowerCase() === k.toLowerCase())) delete env[k];
  return { ...env, HOME: fx.home, USERPROFILE: fx.home, TMPDIR: fx.tmp, TEMP: fx.tmp, TMP: fx.tmp, CLAUDE_PROJECT_DIR: fx.proj, ...extra };
}
export function run(fx: Fixture, payload: Payload, env: EnvExtra = {}, session = 'xr'): Run {
  return spawnSync(process.execPath, [GUARD], {
    cwd: fx.proj, encoding: 'utf8', env: envOf(fx, env),
    input: JSON.stringify({ cwd: fx.proj, session_id: session, hook_event_name: 'PreToolUse', ...payload }),
  });
}
export const read = (file: string, more: Payload = {}) => ({ tool_name: 'Read', tool_input: { file_path: file }, ...more });
export const grep = (dir?: string, more: Payload = {}) => ({ tool_name: 'Grep', tool_input: { pattern: 'x', ...(dir ? { path: dir } : {}) }, ...more });
export const glob = (pattern: string, dir?: string, more: Payload = {}) => ({ tool_name: 'Glob', tool_input: { pattern, ...(dir ? { path: dir } : {}) }, ...more });
export const blockRows = (fx: Fixture, session: string): BlockRow[] => {
  const file = path.join(fx.proj, '.alfred', 'statistics', 'hook-blocks', `${session}.jsonl`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as BlockRow) : [];
};
export function passes(fx: Fixture, payload: Payload, env: EnvExtra, why: string): void {
  const r = run(fx, payload, env);
  assert.strictEqual(r.status, 0, `${why}: ${r.stderr}`);
  assert.strictEqual(r.stdout, '', `${why}: ${r.stdout}`);
}
export function asks(fx: Fixture, payload: Payload, env: EnvExtra, why: string): Run {
  const r = run(fx, payload, env);
  assert.strictEqual(verdictOf(r), 'ask', `${why}: ${r.stdout}${r.stderr}`);
  return r;
}
// Guard prompt classes (2026-12-03): a seat is never asked, and an unreadable script is a route block - both deny at the default level.
// Guard level 'high' keeps today's ask, which the cases that read the prompt's text run under.
export const HIGH = { ALFRED_CODE_GUARD_LEVEL: 'high' };
export function denies(fx: Fixture, payload: Payload, env: EnvExtra, why: string): Run {
  const r = run(fx, payload, env);
  assert.strictEqual(verdictOf(r), 'deny', `${why}: ${r.stdout}${r.stderr}`);
  return r;
}
// Runs `body` with a fresh fixture and removes it after.
export const withFixture = (body: (fx: Fixture) => void) => (): void => { const fx = fixture(); try { body(fx); } finally { fx.rm(); } };
// The shell route's payload and the parts of a verdict its cases read.
export const bash = (command: string, more: Payload = {}) => ({ tool_name: 'Bash', tool_input: { command }, ...more });
export const reasonOf = (r: Run) => JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
export const contextOf = (r: Run) => JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
export const count = (text: string, part: string) => text.split(part).length - 1;
