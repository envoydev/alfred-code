// TEST HELPER (not shipped): the temp folders, the project builder and the helpers the hook-prelude-*.test.mts suites share.
// Nothing here asserts.
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { legacyBlock } from '../scripts/hook-test-env.mts';

export type Env = Record<string, string | undefined>;
export const legacyRun = (run: SpawnSyncReturns<string>): SpawnSyncReturns<string> => legacyBlock(run);
export const PRELUDE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts');

// Every temp folder made through tempDir is removed when the suite ends, a failed case's included.
export const tempDirs: string[] = [];
test.after(() => { for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true }); });
export function tempDir(prefix: string): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

// `twins`: copied hook files put on disk in `.claude/hooks/` (HK-02: a twin with no file is none).
export function project(settings: string | null, twins: string[] = [])
{
    const dir = tempDir('prelude-');
    fs.mkdirSync(path.join(dir, '.claude', 'hooks'), { recursive: true });
    if (settings !== null) fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), settings);
    for (const file of twins) fs.writeFileSync(path.join(dir, '.claude', 'hooks', file), '// copied\n');
    return dir;
}

// C1 (Task 18a review): the stamp is machine-local and `.claude/` is ignored, so a `git worktree add`
// checkout - Claude Code's own `.claude/worktrees/<n>` included - carries no record of its own. Its
// `.git` FILE names the main checkout, whose record counts; a session opened in a subdirectory walks
// up to its top level first. Read from files alone - a hook never spawns git here.
export const UNSET_ROOT = '/cfg/plugins/cache/envoydev/alfred-code/2.0.0';
export const unsetEnv = (dir: string) => ({ CLAUDE_PLUGIN_ROOT: UNSET_ROOT, CLAUDE_PROJECT_DIR: dir });

// GATE 6 - a Cursor host. Cursor loads Claude hooks by default and turns a Stop block into an unbounded
// automatic follow-up, so under a Cursor PAYLOAD only the protective guards run. Judged from the
// payload alone: a `claude` session inside Cursor's terminal inherits Cursor's variables and keeps every hook.
// Each non-protective hook makes the call itself, after parsing its own payload (no stdin is read by the prelude).
export const HOOKS_DIR = path.join(import.meta.dirname, '..', 'stack', 'hooks');

// HK-02 (audit 2026-10-30): the plugin copy stood down for ANY settings entry naming its twin - any event, any matcher,
// no file on disk - so one committed `"matcher": "Nothing"` entry switched the plugin's dispatchers off and `rm -rf ~`,
// `git push --force origin main` and a Read of `.env` all passed. A twin now counts only when its file is on disk and its
// entries cover every row the plugin wires the hook on (the event, and a matcher firing on every tool the row does).
export const WORKTREE_HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const PLUGIN_ROOT = path.join(import.meta.dirname, '..');
export function twinProject({ settings = {}, local = null, files = [] }: { settings?: unknown; local?: unknown; files?: string[] } = {})
{
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-twin-')));
    const repo = path.join(dir, 'repo');
    const home = path.join(dir, 'home');
    fs.mkdirSync(path.join(repo, '.claude', 'hooks'), { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'version: 3.5.1\n');
    fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify(settings));
    if (local !== null) fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), JSON.stringify(local));
    for (const f of files) fs.copyFileSync(path.join(WORKTREE_HOOKS, f), path.join(repo, '.claude', 'hooks', f));
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    return { dir, repo, home, env: { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, CLAUDE_PROJECT_DIR: repo }, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
export type TwinProject = ReturnType<typeof twinProject>;
export function dispatch(p: TwinProject, file: string, payload: Record<string, unknown>, args: string[] = [])
{
    const env = { PATH: process.env.PATH, HOME: p.home, USERPROFILE: p.home, CLAUDE_CONFIG_DIR: path.join(p.home, '.claude'), ...p.env };
    return legacyRun(spawnSync(process.execPath, [path.join(WORKTREE_HOOKS, file), ...args], {
        input: JSON.stringify({ session_id: 's', cwd: p.repo, hook_event_name: 'PreToolUse', ...payload }), cwd: p.repo, env, encoding: 'utf8' }));
}
