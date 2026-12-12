// The shared fixture of the history-session suites (history-session-*.test.mts): the hook path, a clean env, a throwaway git project and the hook runner.

import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { statusAccount, isolateHookSuite } from '../scripts/hook-test-env.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();

export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const HOOK = path.join(HOOKS, 'history-session.js');

export type Env = NodeJS.ProcessEnv;
export type Payload = Record<string, unknown> | string;

export const tmpDir = (prefix: string): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
export const rmDir = (dir: string): void => fs.rmSync(dir, { recursive: true, force: true });

// An empty global git config OUTSIDE every project: os.devNull is `\\.\nul` on Windows, which git for
// Windows cannot open ('unable to access'), and a file inside the project would show as dirty.
const gitConfigDir = tmpDir('history-session-gitconfig-');
const EMPTY_GIT_CONFIG = path.join(gitConfigDir, 'config');
fs.writeFileSync(EMPTY_GIT_CONFIG, '');
test.after(() => rmDir(gitConfigDir));

// A clean env: nothing the developer's own shell carries (a docs root, an off switch) leaks into a case.
export function env(root: string, extra: Env = {}): Env {
  return { PATH: process.env.PATH, HOME: root, CLAUDE_PROJECT_DIR: root, CLAUDE_CONFIG_DIR: statusAccount(), GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG, GIT_CONFIG_NOSYSTEM: '1', ...extra };
}
export function project(): string {
  const root = tmpDir('history-session-');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: root, env: env(root), stdio: 'pipe' });
  g('init', '-q', '-b', 'feat/x');
  g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-q', '--allow-empty', '-m', 'start');
  return root;
}
export function transcript(root: string, name: string, answers: [string, string][]): string {
  const p = path.join(root, `${name}.jsonl`);
  fs.writeFileSync(p, answers.map(([q, a]) => JSON.stringify({ type: 'user', timestamp: '2026-09-23T10:00:00Z', toolUseResult: { answers: { [q]: a } } })).join('\n') + '\n');
  return p;
}
export function run(root: string, payload: Payload, extra?: Env, hook: string = HOOK) {
  const input = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return spawnSync(process.execPath, [hook], { input, encoding: 'utf8', env: env(root, extra), cwd: root });
}
// 2.8.0 layout: one record per session in <data root>/state/history/; the pre-2.8.0 <docs-path>/history/ is still read
export const entryFile = (root: string, session: string): string => path.join(root, '.alfred', 'state', 'history', `${session}.json`);
export const legacyEntryFile = (root: string, session: string): string => path.join(root, '.alfred', 'docs', 'history', `${session}.json`);
