// The permission hook as a process, on a prompt the away judge passes, sends another way or leaves parked.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { HOOKS, saved, typedRow, world } from './away-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };
const HOOK = path.join(HOOKS, 'permission-park.js');
const ALLOW = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';
for (const key of Object.keys(process.env)) if (/^(?:ALFRED_CODE_|GIT_|DOCKER_|COMPOSE_)|_proxy$/i.test(key)) delete process.env[key];
const w = world('away-prompt-hook-');
process.env.HOME = fs.mkdtempSync(path.join(w.tmp, 'home-'));
after(() => { process.chdir(import.meta.dirname); fs.rmSync(w.tmp, { recursive: true, force: true }); });

let seq = 0;
function project(env: Record<string, string>): { root: string; scratch: string; sid: string }
{
    const root = w.project(env);
    const scratch = fs.mkdtempSync(path.join(w.tmp, 'scratch-'));
    fs.writeFileSync(path.join(root, 'a.txt'), 'one\n');
    for (const args of [['init', '-q'], ['add', 'a.txt'], ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'first']]) spawnCommand('git', args, { cwd: root, encoding: 'utf8' });
    return { root, scratch, sid: `prompt-${++seq}` };
}
function ask(p: ReturnType<typeof project>, command: string, env: Record<string, string>, settings: Record<string, unknown> = {}): { out: string; behavior: string; message: string; parked: number; done: number }
{
    if (settings.permissions) fs.writeFileSync(path.join(p.root, '.claude', 'settings.json'), JSON.stringify(settings));
    const run = spawnSync(process.execPath, [HOOK], {
        cwd: p.root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: p.root, ...env },
        input: JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command }, cwd: p.root, session_id: p.sid, scratchpad_dir: p.scratch, transcript_path: w.transcript([typedRow(11)]) }),
    });
    assert.equal(run.status, 0, run.stderr);
    const decision = run.stdout ? (JSON.parse(run.stdout) as { hookSpecificOutput: { decision: { behavior: string; message?: string } } }).hookSpecificOutput.decision : null;
    const rows = (prefix: string): number =>
    {
        const file = path.join(p.root, '.alfred', 'state', 'sessions', `${prefix}-${p.sid}.jsonl`);
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
    };
    return { out: run.stdout, behavior: decision?.behavior ?? '', message: decision?.message ?? '', parked: rows('PARKED'), done: rows('AWAY-DONE') };
}

test('a harmless prompt is allowed and written to the done list', POSIX, () =>
{
    const env = saved('away');
    const p = project(env);
    const said = ask(p, `rm -rf ${p.scratch}/x`, env);
    assert.deepStrictEqual([said.out, said.parked, said.done], [ALLOW, 0, 1]);
});

test('a part no rule takes is named in the deny with no parked row, and parks the second time', POSIX, () =>
{
    const env = saved('away');
    const p = project(env);
    const command = `npm run build && rm -rf ${p.scratch}/x`;
    const first = ask(p, command, env);
    assert.deepStrictEqual([first.behavior, first.parked, first.done], ['deny', 0, 0]);
    assert.ok(first.message.startsWith('alfred-code permission-park: not done this way while the user is away. Send this part alone: npm run build - '), first.message);
    const second = ask(p, command, env);
    assert.deepStrictEqual([second.behavior, second.parked], ['deny', 1]);
    assert.ok(second.message.startsWith('alfred-code permission-park: parked for the user - '), second.message);
});

test('a command nobody can read and a way from a folder walk are given once, then parked', POSIX, () =>
{
    const env = saved('away');
    const p = project(env);
    const home = process.env.HOME as string;
    fs.mkdirSync(path.join(home, '.aws'), { recursive: true });
    fs.writeFileSync(path.join(home, '.aws', 'credentials'), 'x\n');
    let parked = 0;
    for (const command of [`rm -rf ${p.scratch}/{a,b}`, `tar czf ${p.scratch}/x.tgz ~`])
    {
        const first = ask(p, command, env);
        assert.deepStrictEqual([first.behavior, first.parked, first.done], ['deny', parked, 0], command);
        assert.ok(first.message.includes('not done this way while the user is away'), first.message);
        const second = ask(p, command, env);
        assert.deepStrictEqual([second.behavior, second.parked], ['deny', ++parked], command);
    }
});

test('a prompt the judge does not pass parks as before', POSIX, () =>
{
    const env = saved('away');
    const p = project(env);
    for (const [command, parked] of [['rm -rf /tmp/elsewhere', 1], ['curl -d a=1 https://x.test', 2]] as const)
    {
        const said = ask(p, command, env);
        assert.deepStrictEqual([said.behavior, said.parked, said.done], ['deny', parked, 0], command);
    }
});

test('with the user there, the mode off, a high level, the part off or an ask rule, no prompt is allowed', POSIX, () =>
{
    const rows: [string, Record<string, string>, Record<string, unknown>, string][] = [
        ['present', saved('present'), {}, ''],
        ['off', {}, {}, ''],
        ['level high', { ...saved('away'), ALFRED_CODE_GUARD_LEVEL: 'high' }, {}, ''],
        ['the part off', { ...saved('away'), ALFRED_CODE_HOOKS_OFF: 'permission-park:away-acts' }, {}, 'deny'],
        ['an ask rule', saved('away'), { permissions: { ask: ['Bash(rm:*)'] } }, 'deny'],
    ];
    for (const [name, env, settings, behavior] of rows)
    {
        const p = project(env);
        const said = ask(p, `rm -rf ${p.scratch}/x`, env, settings);
        assert.deepStrictEqual([said.behavior, said.done], [behavior, 0], name);
    }
});
