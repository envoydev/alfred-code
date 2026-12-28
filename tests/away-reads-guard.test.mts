// The guard of a read outside the workspace, run as its own process while the user is away: a plain read goes on with no output, a
// walk or a program gets one other way, and everything else is the ask or block it was.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { bash, git, read, run, withFixture, type Fixture } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };
const AWAY = { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' };

interface World { fx: Fixture; app: string; scratch: string; transcript: string }
const inWorld = (body: (w: World) => void) => withFixture((fx) =>
{
    for (const rel of ['a.txt', 'src/a.ts', 'data.json']) fx.put(`work/other-app/${rel}`);
    fx.put('work/env-app/a.txt');
    fx.put('work/env-app/.env', 'A=1\n');
    fx.put('.netrc');
    fx.put('work/proj/x.js');
    fx.put('work/proj/.claude/settings.local.json', JSON.stringify({ env: AWAY }));
    const app = fx.at('work', 'other-app');
    git(app, 'init', '-q');
    git(app, 'add', '-A');
    git(app, 'commit', '-qm', 'first');
    const scratch = path.join(fx.outer, 'scratch');
    fs.mkdirSync(scratch);
    // One typed row, long ago: the judge needs a transcript that shows the user gone.
    const transcript = path.join(fx.outer, 't.jsonl');
    fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - 11 * 60_000).toISOString(), message: { role: 'user', content: 'carry on' } })}\n`);
    body({ fx, app, scratch, transcript });
});

let session = 0;
function call(w: World, payload: Record<string, unknown>, env: Record<string, string> = {}, id = `away-${++session}`)
{
    const r = run(w.fx, { transcript_path: w.transcript, scratchpad_dir: w.scratch, ...payload }, { CLAUDE_CONFIG_DIR: w.fx.at('.claude'), ...AWAY, ...env }, id);
    const state = path.join(w.fx.proj, '.alfred', 'state', 'sessions');
    const file = path.join(state, `AWAY-DONE-${id}.jsonl`);
    return { r, done: fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').length : 0, parked: fs.existsSync(path.join(state, `PARKED-${id}.jsonl`)) };
}
const passed = (w: World, payload: Record<string, unknown>, why: string): void =>
{
    const { r, done, parked } = call(w, payload);
    assert.deepStrictEqual([r.status, r.stdout, done, parked], [0, '', 1, false], `${why}: ${r.stderr}`);
};
const blocked = (w: World, payload: Record<string, unknown>, why: string, env: Record<string, string> = {}): string =>
{
    const { r, done } = call(w, payload, env);
    assert.ok(r.status !== 0 || r.stdout !== '', `${why} passed`);
    assert.strictEqual(done, 0, why);
    return `${r.stdout}${r.stderr}`;
};

test('a plain read outside passes with one done row and no parked ask', POSIX, inWorld((w) =>
{
    for (const command of [`cat ${w.app}/a.txt`, `cd ${w.app} && git log --oneline -5`, `grep -rn x ${w.app}/src`]) passed(w, bash(command), command);
    passed(w, read(path.join(w.app, 'src', 'a.ts')), 'a Read');
    passed(w, { ...bash(`cat ${w.app}/a.txt`), agent_id: 'seat-1' }, 'a seat');
}));

test('a walk that would open a credential file gets the other way', POSIX, inWorld((w) =>
{
    assert.match(blocked(w, bash(`grep -rn x ${w.fx.at('work', 'env-app')}`), 'the walk'), /not done this way while the user is away.*\.env/s);
}));

test('a program on an outside file gets the other way once, then the ask', POSIX, inWorld((w) =>
{
    const command = bash(`node x.js ${w.app}/data.json`);
    const first = call(w, command, {}, 'twice');
    const again = call(w, command, {}, 'twice');
    assert.match(`${first.r.stdout}${first.r.stderr}`, /not done this way while the user is away.*scratchpad/s);
    assert.doesNotMatch(`${again.r.stdout}${again.r.stderr}`, /not done this way/);
    assert.ok(again.r.status !== 0 || again.r.stdout !== '');
}));

test('a long command, a thousand stars and a long script are judged in under a second', POSIX, (t) => inWorld((w) =>
{
    for (let i = 0; i < 60; i += 1) w.fx.put(`work/other-app/many/f${i}.txt`);
    w.fx.put(`work/other-app/long/${'a'.repeat(120)}`);
    const rows: Record<string, string> = {
        stars: `cd ${w.app}/many; cat ${'* '.repeat(1000)}`,
        braces: `echo ${'{,'.repeat(2000)}${'}'.repeat(2000)}`,
        matcher: `cd ${w.app}/long; cat ${'*a'.repeat(128)}*a*b`,
        script: `sed '1${' '.repeat(20_000)}z' ${w.app}/a.txt`,
    };
    // Each row is measured against itself with the mode off, so a machine that other work keeps busy slows both.
    const settings = path.join(w.fx.proj, '.claude', 'settings.local.json');
    const timed = (command: string, mode: Record<string, string>): { took: number; done: number } =>
    {
        fs.writeFileSync(settings, JSON.stringify({ env: mode }));
        const from = performance.now();
        const { done } = call(w, bash(command), mode);
        return { took: performance.now() - from, done };
    };
    // Each side takes the best of three tries, so one stall of a busy machine does not decide.
    const best = (command: string, mode: Record<string, string>): { took: number; done: number } =>
        [timed(command, mode), timed(command, mode), timed(command, mode)].reduce((one, other) => ({ took: Math.min(one.took, other.took), done: one.done + other.done }));
    for (const [name, command] of Object.entries(rows))
    {
        const off = best(command, { ALFRED_CODE_AUTO_RUN: '0' });
        const away = best(command, AWAY);
        t.diagnostic(`${name}: ${Math.round(away.took)} ms away, ${Math.round(off.took)} ms off`);
        assert.strictEqual(away.done, 0, name);
        // A stuck matcher takes minutes, so twice the time and half a second is room enough.
        assert.ok(away.took < off.took * 2 + 500, `${name}: ${Math.round(away.took)} ms away against ${Math.round(off.took)} ms off`);
    }
})());

test('a write or a credential beside the read is still asked about', POSIX, inWorld((w) =>
{
    for (const command of [`cat ${w.app}/a.txt; rm -rf ${w.app}/src`, `cat ${w.app}/a.txt > ~/b.txt`, `cat ${w.fx.at('work', 'env-app')}/.env`,`cat ${w.app}/a.txt | sh`])
        blocked(w, bash(command), command);
}));

test('auto-run off, a present user, level high and the part switched off leave the ask as it was', POSIX, inWorld((w) =>
{
    const command = bash(`cat ${w.app}/a.txt`);
    const settings = path.join(w.fx.proj, '.claude', 'settings.local.json');
    for (const env of [{ ALFRED_CODE_GUARD_LEVEL: 'high' }, { ALFRED_CODE_HOOKS_OFF: 'permission-park:away-acts' }]) blocked(w, command, JSON.stringify(env), env);
    for (const env of [{ ALFRED_CODE_AUTO_RUN: '0' }, { ...AWAY, ALFRED_CODE_AUTO_RUN_PRESENCE: 'present' }])
    {
        fs.writeFileSync(settings, JSON.stringify({ env }));
        blocked(w, command, JSON.stringify(env), env);
    }
}));
