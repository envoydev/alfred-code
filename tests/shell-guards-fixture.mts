// The shell-guard dispatcher (R11): one node process judges a Bash / PowerShell call for every shell guard,
// in-process, and answers as Claude Code would merge the same guards run as separate hooks. Each guard
// keeps its own file, entry and tests (they spawn the files standalone); these cases pin the COMBINATION -
// every guard's block reaching the one answer, the ledger row per blocking guard, the gates applied per
// guard, a throwing guard failing open alone - and the wiring both routes generate.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { askText, blockText, isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';

export const require = createRequire(import.meta.url);
isolateHookSuite({ ownTmp: true }); // RU04: the background note's once-per-actor marker sits in the hook temp dir
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint (sdk-cli under claude -p) never decides a case - hook-prelude.mts unattended()
export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const DISPATCH = path.join(HOOKS, 'shell-guards.js');
// A top-level await import, after isolateHookSuite and the env lines above: a static import would hoist it before them.
export const shell = await import('../stack/hooks/shell-guards-command.mts');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-guards-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
export const BIG = path.join(import.meta.dirname, 'guard-hooks.test.mts');
export const ROUTE_LEAD = 'Not asked - take this route instead: ';
export const prelude = await import('../stack/hooks/hook-prelude.mts');
// The containment every guard suite applies: an empty account dir, no ambient stack settings from the
// session this suite may run inside (an installed checkout exports ALFRED_CODE_* into every tool call).
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
for (const k of Object.keys(process.env))
  if (/^ALFRED_CODE_/.test(k) || k === 'CLAUDE_PLUGIN_ROOT' || k === 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE' || k === 'CLAUDE_CODE_SHELL') delete process.env[k];
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
process.env.CLAUDE_PROJECT_DIR = fs.mkdtempSync(path.join(TMP, 'root-'));
// Imported here, not at the top: a static import runs before isolateHookSuite, and these load hook-prelude.mts,
// which applies the stack's variables when it loads.
export const build = await import('../scripts/build-marketplace.mts');
export const settings = await import('../scripts/install/settings.mts');
export const fg = await import('../stack/hooks/file-guards-command.mts');
export const git = (dir: string, ...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
export const forty = () => Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
// A set-up project (its stamp is the install record GATE 4 looks for) holding a non-trivial dirty diff,
// so an unreceipted `git commit -am` is the commit gate's block.
export function project(prefix = 'proj-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(TMP, prefix)));
  git(dir, 'init', '-q', '-b', 'feature');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'seed');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), forty());
  git(dir, 'add', '-A');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
  return dir;
}
// A plugin root the prelude reads as the 2.x core's cache entry, never the 1.x alias.
export const PLUGIN_ROOT = path.join(TMP, 'cache', 'envoydev', 'alfred-code', '2.0.0');
export interface WiredHook { command: string; timeout?: number }
export interface WiredGroup { matcher?: string; hooks: WiredHook[] }
export interface RunOptions { cwd?: string; env?: Record<string, string>; args?: string[] }
export interface HookSpecific { updatedInput?: { command?: string }; additionalContext?: string }
export interface LedgerRow {
  mode?: string; hook?: string; kind?: string; tool?: string; decision?: string; tool_use_id?: string;
  detail?: { branch?: string; count?: number; total_ms?: number; guards?: Record<string, number>; startup_ms?: number; own_ms?: number; permissionMode?: string };
}
// A hook that never ends is ended here and fails its own row; one stood idle for 20 minutes in a loaded run and named nothing.
const HOOK_LIMIT_MS = 120_000;
export function run(file: string, payload: object, { cwd, env = {}, args = [] }: RunOptions = {}) {
  const r = spawnSync(process.execPath, [file, ...args], {
    input: JSON.stringify(payload), encoding: 'utf8', cwd: cwd || process.env.CLAUDE_PROJECT_DIR,
    env: { ...process.env, ...env }, timeout: HOOK_LIMIT_MS,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
export type RunResult = ReturnType<typeof run>;
// The process globals the dispatcher's block code sets and clears; the cases below read them.
// typed where the dispatcher declares them (shell-guards-runner.mts), so no cast here
export const { globals } = await import('../stack/hooks/shell-guards-runner.mts');
export const bashPayload = (command: string, cwd: string, tool = 'Bash') => ({ session_id: 'sg', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd });
export const ledgerRows = (dir: string, session = 'sg'): LedgerRow[] => {
  const f = path.join(dir, '.alfred', 'statistics', 'hook-blocks', `${session}.jsonl`);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
export const hooksOf = (rows: LedgerRow[]) => rows.filter((r) => !r.mode).map((r) => r.hook).sort();
// ---- the combination rule, as a pure function ---------------------------------------------------
// Claude Code merges the hooks matching one PreToolUse call (code.claude.com/docs/en/hooks, PreToolUse
// decision control): a deny from any hook blocks, updatedInput objects merge, additionalContext and
// systemMessage concatenate. Measured on CLI 2.1.283 with separate probe hooks: two blocks show the model
// ONE reason, picked non-deterministically; context still arrives beside a block.
export const r = (guard: string, code: number, stdout = '', stderr = '') => ({ guard, code, stdout, stderr });
export const deny = (reason: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
export const ctx = (text: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } });
// ---------------------------------------------------------------------------------------------
// audit 2026-10-10 (C14, C25, T5 cross-track): the dispatcher's own checks - zsh quoting, the foreground poll loop,
// an unaddressed sed -i over several lines
// ---------------------------------------------------------------------------------------------
export const own = (dir: string, command: string, { env = {}, extra = {}, mode }: { env?: Record<string, string>; extra?: object; mode?: string } = {}) => {
  const r = run(DISPATCH, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, ...extra }, session_id: 'own', cwd: dir, ...(mode ? { permission_mode: mode } : {}) }, { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir, ...env } });
  let h: HookSpecific = {};
  try { h = JSON.parse(r.stdout).hookSpecificOutput || {}; } catch { h = {}; }
  return { status: r.status, stderr: r.stderr, verdict: verdictOf(r), text: blockText(r), asked: askText(r), command: h.updatedInput ? h.updatedInput.command : null, context: h.additionalContext || '' };
};
export const ZSH = { env: { SHELL: '/bin/zsh' } };
export const DECLINED = 'If the user declined: ';
