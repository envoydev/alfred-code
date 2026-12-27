// The delete guard as its own process while the user is away: a discard in a scratch clone or worktree goes on, and everything
// else is the ask or block it was.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };
const AWAY = { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' };
const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-catastrophic-rm.js');

const outer = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'away-discard-')));
const P = path.join(outer, 'proj');
const S = path.join(outer, 'scratch');
const COPY = path.join(S, 'copy');
const TREE = path.join(S, 'tree');
const put = (file: string, text = 'x\n'): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const git = (cwd: string, ...args: string[]): void => { spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }); };

fs.mkdirSync(S, { recursive: true });
put(path.join(P, 'a.txt'), 'one\n');
put(path.join(P, '.claude/alfred-code.stamp'), 'installed');
put(path.join(P, '.claude/settings.local.json'), JSON.stringify({ env: AWAY }));
git(P, 'init', '-q');
git(P, 'add', 'a.txt');
git(P, 'commit', '-qm', 'first');
git(S, 'clone', '-q', P, COPY);
git(P, 'worktree', 'add', '-q', '-b', 'tree-side', TREE);
for (const dir of [P, COPY, TREE]) { put(path.join(dir, 'a.txt'), 'changed\n'); put(path.join(dir, 'new.txt')); }
const transcript = path.join(outer, 't.jsonl');
fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - 11 * 60_000).toISOString(), message: { role: 'user', content: 'carry on' } })}\n`);
after(() => fs.rmSync(outer, { recursive: true, force: true }));

let session = 0;
function call(command: string, env: Record<string, string> = AWAY)
{
    const id = `discard-${++session}`;
    // A runner may set git's own settings by the environment, and a preset one stops a discard: the hook gets only a row's own.
    const base: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: P };
    for (const name of Object.keys(base)) if (name.startsWith('GIT_')) delete base[name];
    delete base.CLAUDE_CODE_ENTRYPOINT;
    Object.assign(base, env);
    const r = spawnSync(process.execPath, [HOOK], { cwd: P, env: base, encoding: 'utf8',
        input: JSON.stringify({ session_id: id, cwd: P, transcript_path: transcript, scratchpad_dir: S, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: `u${session}` }) });
    const done = path.join(P, '.alfred', 'state', 'sessions', `AWAY-DONE-${id}.jsonl`);
    return { status: r.status, out: `${r.stdout}${r.stderr}`, done: fs.existsSync(done) };
}
const fill = (text: string): string => text.replace(/\{(P|S|COPY|TREE)\}/g, (_all, name: string) => ({ P, S, COPY, TREE })[name] as string);

test('a discard in the scratchpad goes on with one done row', POSIX, () =>
{
    for (const command of ['git -C {COPY} checkout -- a.txt', 'git -C {COPY} restore a.txt', 'git -C {COPY} reset --hard', 'git -C {COPY} clean -fdx', 'cd {TREE} && git clean -fd',
        'git -C {TREE} reset --hard HEAD', 'for f in a b; do echo $f; done; git -C {COPY} checkout -- a.txt'])
    {
        const got = call(fill(command));
        assert.deepStrictEqual([got.status, got.out, got.done], [0, '', true], command);
    }
});

test('a discard of the project, or one not read in full, is refused as before', POSIX, () =>
{
    for (const command of ['git checkout -- a.txt', 'git -C {COPY} clean -fd; git clean -fd', 'git -C {TREE} reset --hard HEAD~1; git reset --hard',
        "git -C {COPY} clean -fd; bash -c 'git clean -fd'", 'for d in {COPY}; do git -C $d clean -fd; done', 'git -C {COPY} clean -ffdx', 'GIT_DIR=.git git -C {COPY} reset --hard'])
    {
        const got = call(fill(command));
        assert.ok((got.status !== 0 || got.out) && !got.done, `${command}: ${got.out}`);
    }
});

test('a preset git setting in the hook\'s environment leaves the block', POSIX, () =>
{
    const got = call(fill('git -C {COPY} checkout -- a.txt'), { ...AWAY, GIT_CONFIG_COUNT: '0' });
    assert.ok((got.status !== 0 || got.out) && !got.done, got.out);
});

test('a present user gets today\'s ask', POSIX, () =>
{
    const settings = path.join(P, '.claude', 'settings.local.json');
    const env = { ...AWAY, ALFRED_CODE_AUTO_RUN_PRESENCE: 'present' };
    fs.writeFileSync(settings, JSON.stringify({ env }));
    const got = call(fill('git -C {COPY} checkout -- a.txt'), env);
    assert.ok(got.out && !got.done, got.out);
    fs.writeFileSync(settings, JSON.stringify({ env: AWAY }));
});
