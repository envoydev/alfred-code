// quality-run.test.mts - quality-run.js: the units of a run, its state file, live runs and the hand-off, over temp workspaces.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { openParts } from '../stack/hooks/quality-run-store.mts';
import { splitAsk, unitIds } from '../stack/hooks/quality-run-units.mts';
import { realLong } from '../scripts/test-paths.mts';
import { dataIgnoreText } from '../stack/mcp/data-root.mts';
import { seedRun } from '../scripts/seed-sandbox.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'quality-run.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'quality-run-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ALFRED_CODE_|^CLAUDE_|^GIT_/.test(k)));
let seq = 0;
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const install = (dir: string, record: object | null): void =>
{
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    put(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 3.29.0\n');
    if (record) put(path.join(dir, '.alfred', 'workspace.json'), JSON.stringify(record));
};
// A root with `names` joined; `included` are the ones it includes.
function workspace(names: string[], included = names): { root: string; at: (name: string) => string }
{
    const root = path.join(TMP, `w-${seq++}`);
    install(root, { children: names, includedChildren: included });
    for (const name of names) install(path.join(root, name), { parent: path.posix.relative(name, '.') || '..' });
    return { root, at: (name) => path.join(root, ...name.split('/')) };
}
const account = (): string => path.join(TMP, `acct-${seq++}`);
const session = (acct: string, sid: string, minutesAgo = 0): void =>
{
    const file = path.join(acct, 'projects', 'p', `${sid}.jsonl`);
    put(file, '{}\n');
    const at = new Date(Date.now() - minutesAgo * 60000);
    fs.utimesSync(file, at, at);
};
// A loop unit is done only with a verdict, so `run` records one before each `done`; `exact` is the call alone. A verdict the engine
// refuses changes nothing, and the `done` behind it says why.
const run = (cwd: string, acct: string, sid: string, ...args: string[]) =>
{
    const [command, id, n, state] = args;
    if (command === 'set' && state === 'done')
    {
        const verdict = () => exact(cwd, acct, sid, 'set', String(id), String(n), '--verdict', 'SATISFIED');
        if (/has not started/.test(verdict().err)) { exact(cwd, acct, sid, 'set', String(id), String(n), '--round', '1'); verdict(); }
    }
    return exact(cwd, acct, sid, ...args);
};
const exact = (cwd: string, acct: string, sid: string, ...args: string[]) =>
{
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: sid } });
    return { code: r.status, out: r.stdout.trim().split('\n'), err: r.stderr.trim() };
};
const idOf = (out: string[]): string => String(out.find((l) => l.startsWith('run: '))).slice(5);
const loop = (raw: string): string[] => ['plan', '--skill', 'loop', '--', raw];

// An install lays a seat as a folder, `agents/<name>/<name>.md`, and a shared one as a link to it.
test('a seat the root does not hold marks the unit inline, on an installed layout', () =>
{
    const { root, at } = workspace(['app']);
    const acct = account();
    const seats = (dir: string): string => path.join(dir, '.claude', 'agents');
    seedRun('install', 'agent code-quality-analyzer\n', { inspect: (repo) => fs.cpSync(seats(repo), seats(at('app')), { recursive: true }) });
    put(path.join(at('app'), '.alfred', 'stack', 'agents', 'linked-seat', 'linked-seat.md'), 'seat\n');
    fs.symlinkSync(path.join(at('app'), '.alfred', 'stack', 'agents', 'linked-seat'), path.join(seats(at('app')), 'linked-seat'), 'junction');
    const line = (): string => String(run(root, acct, 's1', 'unit', 'code', 'app').out.at(-1));
    assert.match(line(), /\| seats: inline \((?=[^)]*code-quality-analyzer)(?=[^)]*linked-seat)[^)]*not at the root\)/);
    fs.cpSync(seats(at('app')), seats(root), { recursive: true, dereference: true });
    assert.doesNotMatch(line(), /seats: inline/, 'the root holds them');
});

test('a second plan of one session names its open run and still starts the new one', () =>
{
    const { root } = workspace(['app']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const first = run(root, acct, 's1', ...loop('code app'));
    assert.doesNotMatch(first.out.join('\n'), /is still open/);
    run(root, acct, 's1', 'set', idOf(first.out), '1', '--round', '1');
    const second = run(root, acct, 's1', ...loop('tests app'));
    const notes = second.out.filter((l) => l.includes('is still open'));
    assert.strictEqual(notes.length, 1, second.out.join('\n'));
    assert.match(String(notes[0]), new RegExp(`^note: this session's run ${idOf(first.out)} is still open: .*next ${idOf(first.out)}.*release ${idOf(first.out)}`));
    // Review T4-T6 N2: `release` hands a run off, so a new session's `resume` takes it up again.
    assert.match(String(notes[0]), /hands it to a new session and does not end it/);
    assert.doesNotMatch(String(notes[0]), /end it by 'release/);
    assert.notStrictEqual(idOf(second.out), idOf(first.out));
    // two live runs of one session on a project are one note to another session
    const other = run(root, acct, 's2', ...loop('code .'));
    assert.strictEqual(other.out.filter((l) => l.startsWith('note: app has a live run')).length, 1, other.out.join('\n'));
});

test('a call from a folder that does not hold the run is printed whole, and runs as printed', () =>
{
    const { root, at } = workspace(['app']);
    const acct = account();
    session(acct, 's1');
    const id = idOf(run(root, acct, 's1', ...loop('code app')).out);
    const env = { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: 's1' };
    const call = (err: string): string => /call it from there - (cd .*)$/.exec(err)?.[1] ?? '';
    const refused = run(at('app'), acct, 's1', 'set', id, '1', 'skipped', '--note', `the person's "pick" $HOME`);
    assert.strictEqual(refused.code, 2);
    assert.ok(call(refused.err), refused.err);
    const ran = spawnSync('bash', ['-c', call(refused.err)], { cwd: TMP, encoding: 'utf8', env });
    assert.strictEqual(ran.status, 0, `${call(refused.err)}\n${ran.stderr}`);
    assert.strictEqual(stored(root, id).units[0].note, `the person's "pick" $HOME`);
    // a word on two lines cannot stand in a printed line
    const two = run(at('app'), acct, 's1', 'set', id, '1', 'skipped', '--note', 'one\ntwo');
    assert.strictEqual(two.code, 2);
    assert.match(two.err, /make the same call again from .*/);
    assert.strictEqual(two.err.split('\n').length, 1, two.err);
});

// Review T7-T8 I4 and M9: what a unit still holds open goes over a hand-off on its own line, its verdict beside it.
test('an open unit keeps a note and its verdict on the line resume and next print', () =>
{
    const { root } = workspace(['app']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const id = idOf(run(root, acct, 's1', ...loop('code app')).out);
    const set = (...args: string[]) => exact(root, acct, 's1', 'set', id, ...args);
    const lineOf = (out: string[]): string => String(out.find((l) => l.startsWith('unit: ')));
    const open = 'open: src/a.ts:12 long method | deferred: src/b.ts:40 split the store';
    assert.deepStrictEqual(set('1', '--note', `${open}\n  and more`).out, ['unit 1: noted']);
    assert.ok(lineOf(exact(root, acct, 's1', 'next', id).out).endsWith(` | note ${open} and more`), 'next');
    assert.doesNotMatch(lineOf(exact(root, acct, 's1', 'next', id).out), /verdict/);
    set('1', '--round', '1');
    set('1', '--verdict', 'PLATEAU');
    const bound = 2000;
    const long = set('1', '--note', 'x'.repeat(bound + 1));
    assert.deepStrictEqual([long.code, long.err], [2, `--note takes ${bound} characters at most, this one has ${bound + 1}: say it shorter`]);
    assert.strictEqual(set('1', 'done', '--note', 'x'.repeat(bound + 1)).code, 2);
    assert.strictEqual(set('1', '--note', 'x'.repeat(bound)).code, 0);
    set('1', '--note', open);
    exact(root, acct, 's1', 'release', id);
    const resumed = exact(root, acct, 's2', 'resume', '--skill', 'loop', '--', 'resume');
    assert.ok(lineOf(resumed.out).endsWith(` | verdict PLATEAU | note ${open}`), resumed.out.join('\n'));
    exact(root, acct, 's2', 'set', id, '1', 'done', '--note', 'two open');
    const over = exact(root, acct, 's2', 'set', id, '1', '--note', 'late');
    assert.deepStrictEqual([over.code, stored(root, id).units[0].note], [2, 'two open']);
    assert.match(over.err, /unit 1 is done/);
});

test('a value joined to its flag reads as one behind it', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1');
    const id = idOf(exact(w.root, acct, 's1', 'plan', '--skill=loop', '--', 'code app').out);
    assert.strictEqual(exact(w.root, acct, 's1', 'set', id, '--mode=INLINE', '--said=in this session', '--opened').code, 0);
    assert.strictEqual(exact(w.root, acct, 's1', 'set', id, '1', '--baseline=abcdef1').out[0], 'baseline abcdef1');
    assert.strictEqual(exact(w.root, acct, 's1', 'set', id, '1', '--round=1').out[0], 'round 1');
    assert.strictEqual(exact(w.root, acct, 's1', 'set', id, '1', '--note', '--round=2 was not needed').out[0], 'unit 1: noted', 'the word behind a flag is its value');
    assert.strictEqual(exact(w.root, acct, 's1', 'set', id, '1', 'skipped', '--note=left for later').code, 0);
    assert.match(exact(w.root, acct, 's1', 'next', id).out.join('\n'), /left for later/, 'the note is kept');
});

test('no question of the project ask holds one option', () =>
{
    assert.deepStrictEqual([2, 5, 9, 13, 16].map(splitAsk), [[2], [3, 2], [3, 3, 3], [4, 3, 3, 3], [4, 4, 4, 4]]);
    for (let n = 2; n <= 16; n++) assert.ok(splitAsk(n).every((k) => k >= 2 && k <= 4) && splitAsk(n).length <= 4, String(n));
});
test('the project ask at 0, 1, 2, 16 and 17 included projects', () =>
{
    const acct = account();
    const names = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
    const none = run(workspace(names(2), []).root, acct, 's1', ...loop(''));
    assert.deepStrictEqual([none.code, none.err], [2, 'no project of this workspace is included: include one with /alfred-code:configure']);
    const one = run(workspace(names(2), ['p2']).root, acct, 's1', ...loop('code'));
    assert.ok(one.out.includes('note: one included project, p2: it runs there'), one.out.join('\n'));
    const two = run(workspace(names(2)).root, acct, 's1', ...loop('code'));
    assert.deepStrictEqual(two.out, ['ask: projects', 'question: 1 of 1 | p1 | p2']);
    assert.strictEqual(run(workspace(names(16)).root, acct, 's1', ...loop('')).out.length, 5);
    const many = run(workspace(names(17)).root, acct, 's1', ...loop('code commit'));
    assert.strictEqual(many.code, 2);
    assert.match(many.err, /^17 projects are included, more than one ask holds: p1, .*p17\ntype: \/loop-quality code <projects, joined by commas> commit$/);
});
test('the picked projects, the order of the units and their ids', () =>
{
    const w = workspace(['app', 'web/admin']);
    const r = run(w.root, account(), 's1', 'plan', '--skill', 'loop', '--projects', 'app,web/admin', '--', 'tests, architecture');
    const units = r.out.filter((l) => l.startsWith('unit: ')).map((l) => l.split(' | '));
    assert.deepStrictEqual(units.map((u) => [u[0], u[1], u[2], u[3], u[5]]), [
        ['unit: 1', 'app', w.at('app'), 'architecture', 'id loop-quality-architecture-app'], ['unit: 2', 'app', w.at('app'), 'tests', 'id loop-quality-tests-app'],
        ['unit: 3', 'web/admin', w.at('web/admin'), 'architecture', 'id loop-quality-architecture-web-admin'], ['unit: 4', 'web/admin', w.at('web/admin'), 'tests', 'id loop-quality-tests-web-admin']]);
    assert.strictEqual(units[0]?.[4], 'absent', 'the doc state stands on the line');
    assert.ok(r.out.includes('commit: ask'));
    const files = fs.readdirSync(path.join(w.root, '.alfred', 'state', 'quality-runs'));
    assert.deepStrictEqual(files, [`${idOf(r.out)}.json`]);
});
test('two projects that slug alike get two ids, and each is a plan id', async () =>
{
    const { PLAN_ID } = await import('../stack/hooks/layout.mts');
    const ids = unitIds(['web/admin', 'web-admin', 'my app'], 'code');
    assert.strictEqual(new Set(ids).size, 3);
    for (const id of ids) assert.match(id, PLAN_ID);
    assert.deepStrictEqual(unitIds([''], 'code'), ['loop-quality-code']);
});
test('the map is due before code, and never twice for the loop\'s architecture part', () =>
{
    const w = workspace(['app']);
    assert.match(String(run(w.root, account(), 's1', ...loop('code app')).out.at(-1)), /\| map due \(/);
    assert.doesNotMatch(run(w.root, account(), 's1', ...loop('architecture,code app')).out.join('\n'), /map due/);
    assert.match(run(w.root, account(), 's1', 'plan', '--skill', 'capture', '--', 'architecture app').out.join('\n'), /\| map due \(/);
});
test('an architecture unit that was skipped or blocked leaves the map to the next part that reads it', () =>
{
    for (const skill of ['loop', 'capture'])
        for (const state of ['skipped', 'blocked', 'done'])
        {
            const w = workspace(['app']);
            const acct = account();
            const planned = run(w.root, acct, 's1', 'plan', '--skill', skill, '--', 'architecture,code,tests app').out;
            assert.deepStrictEqual(planned.filter((l) => l.startsWith('unit: ')).map((l) => l.includes('| map due (')), [skill === 'capture', false, false], skill);
            run(w.root, acct, 's1', 'set', idOf(planned), '1', state, '--note', 'x');
            assert.strictEqual(/^unit: 2 .*\| map due \(/.test(String(run(w.root, acct, 's1', 'next', idOf(planned)).out[0])), state !== 'done', `${skill} ${state}`);
        }
});
test('next, set, baseline and rounds; a fourth round is refused', () =>
{
    const w = workspace(['app']);
    const acct = account();
    const id = idOf(run(w.root, acct, 's1', ...loop('code,tests app')).out);
    assert.deepStrictEqual(run(w.root, acct, 's1', 'set', id, '1', '--baseline', 'abcdef1').out, ['baseline abcdef1']);
    assert.deepStrictEqual(run(w.root, acct, 's1', 'set', id, '1', '--round', '2').out, ['round 2']);
    assert.match(String(run(w.root, acct, 's1', 'next', id).out[0]), /^unit: 1 .*\| baseline abcdef1 \| round 2/);
    assert.deepStrictEqual([run(w.root, acct, 's1', 'set', id, '1', '--round', '4').code, run(w.root, acct, 's1', 'set', id, '9', 'done', '--note', 'x').code], [2, 2]);
    run(w.root, acct, 's1', 'set', id, '1', 'blocked', '--note', 'red baseline');
    assert.deepStrictEqual(run(w.root, acct, 's1', 'next', id).out.slice(1), ['left: 1', 'blocked: 1 | app | code | red baseline']);
    fs.rmSync(w.at('app'), { recursive: true });
    assert.deepStrictEqual(run(w.root, acct, 's1', 'next', id).out, ['done', 'left: 0', 'blocked: 1 | app | code | red baseline', 'blocked: 2 | app | tests | the project folder is gone']);
});
test('a live run holds its project at 119 minutes and not at 120 or 121; an unreadable transcript counts as live', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    session(acct, 's1', 119);
    session(acct, 's2');
    run(w.root, acct, 's1', ...loop('code app'));
    const held = run(w.root, acct, 's2', ...loop('code app'));
    assert.strictEqual(held.code, 2);
    assert.match(held.err, /^app is held by another session \(s1\), last write 119 minutes ago/);
    const beside = run(w.root, acct, 's2', ...loop('code backend'));
    assert.strictEqual(beside.code, 0, beside.err);
    assert.ok(beside.out.some((l) => /^note: app has a live run in another session/.test(l)));
    for (const minutes of [120, 121])
    {
        const free = workspace(['app']);
        run(free.root, acct, 's1', ...loop('code app'));
        session(acct, 's1', minutes);
        const taken = run(free.root, acct, 's2', ...loop('code app'));
        assert.strictEqual(taken.code, 0, `${minutes}: ${taken.err}`);
    }
    const lost = workspace(['app']);
    run(lost.root, account(), 'gone', ...loop('code app'));
    assert.match(run(lost.root, acct, 's2', ...loop('code app')).err, /its transcript cannot be read/);
});
test('a run started in a child holds the project for the root, and the root\'s for the child', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    run(w.at('app'), acct, 's1', ...loop('code'));
    assert.strictEqual(run(w.root, acct, 's2', ...loop('code app')).code, 2);
    const other = workspace(['app']);
    run(other.root, acct, 's1', ...loop('code app'));
    assert.strictEqual(run(other.at('app'), acct, 's2', ...loop('code')).code, 2);
});
// One workspace with `app`, three working sessions, and the calls of a hand-off.
function handOff(raw: string)
{
    const w = workspace(['app']);
    const acct = account();
    for (const s of ['s1', 's2', 's3']) session(acct, s);
    const id = idOf(run(w.root, acct, 's1', ...loop(raw)).out);
    const call = (sid: string, ...args: string[]) => run(w.root, acct, sid, ...args);
    return { acct, id, call, resume: (sid: string, words = 'resume') => call(sid, 'resume', '--skill', 'loop', '--', words), release: (sid: string) => call(sid, 'release', id).out[0] };
}
const TYPE = '/loop-quality resume';
test('resume: same session, a live run refused, anyway, a released run once, a dead run', () =>
{
    const { acct, id, call, resume, release } = handOff('code app commit after each type');
    call('s1', 'set', id, '--mode', 'DELEGATED', '--said', 'Dispatch the stack seats');
    assert.deepStrictEqual(resume('s1').out.slice(0, 3), [`run: ${id}`, 'mode: DELEGATED - "Dispatch the stack seats"', 'commit: typed yes'], 'the same session keeps what was typed in it');
    assert.match(resume('s2').err, /is held by another session \(s1\), last write 0 minutes ago/);
    release('s1');
    assert.strictEqual(resume('s2', 'resume commit after each type').out[2], 'commit: typed yes');
    assert.strictEqual(resume('s3').code, 2, 'the hand-off is taken once');
    assert.strictEqual(resume('s3', 'resume anyway').code, 0);
    session(acct, 's3', 121);
    assert.strictEqual(resume('s2').code, 0, 'a dead run is taken over');
});
test('resume takes the session\'s own run, then the newest handed off, then the newest dead one, and a live one last', () =>
{
    const w = workspace(['app', 'backend', 'web']);
    const acct = account();
    for (const s of ['s1', 's2', 's3', 's4']) session(acct, s);
    const start = (sid: string, raw: string) => idOf(run(w.root, acct, sid, ...loop(raw)).out);
    const resume = (sid: string, words = 'resume') => run(w.root, acct, sid, 'resume', '--skill', 'loop', '--', words);
    // The hooks read the types of the same run, before the script takes it.
    const both = (sid: string) => { const parts = openParts(w.root, 'loop', sid); return [parts, idOf(resume(sid).out)]; };
    const older = start('s1', 'code app');
    const newer = start('s2', 'tests backend');
    const held = resume('s3');
    assert.deepStrictEqual([held.code, openParts(w.root, 'loop', 's3')], [2, ['test-coverage-quality']]);
    assert.match(held.err, new RegExp(`^run ${newer} is held by another session \\(s2\\), .*'/loop-quality resume anyway'`), 'none handed off: the newest live one is named');
    run(w.root, acct, 's1', 'release', older);
    assert.deepStrictEqual(both('s2'), [['test-coverage-quality'], newer], 'its own goes first');
    assert.deepStrictEqual(both('s3'), [['code-quality'], older], 'the older one was handed off, and the newer one is live');
    const third = start('s1', 'architecture web');
    session(acct, 's1', 121);
    assert.deepStrictEqual(both('s4'), [['architecture-quality'], third], 'the dead one');
    session(acct, 's5');
    assert.strictEqual(idOf(resume('s5', 'resume anyway').out), third, 'each is live: the newest');
});
test('the typed commit words stay in the hand-off line until newer ones are typed, and open nothing in a new session', () =>
{
    const { id, call, resume, release } = handOff('code app commit after each type');
    assert.strictEqual(release('s1'), `${TYPE} commit after each type`);
    assert.strictEqual(resume('s2').out[1], 'commit: ask', 'a stored yes is no answer of this session');
    assert.strictEqual(release('s2'), `${TYPE} commit after each type`, 'a plain resume keeps the words');
    assert.strictEqual(resume('s3', 'resume do not commit').out[1], 'commit: typed no');
    assert.strictEqual(release('s3'), `${TYPE} do not commit`);
    assert.strictEqual(resume('s1', 'resume commit').out[1], 'commit: typed yes');
    assert.strictEqual(release('s1'), `${TYPE} commit`);
    resume('s2');
    assert.deepStrictEqual(call('s2', 'set', id, '--commit', 'no').out, ['commit: asked no']);
    assert.strictEqual(release('s2'), TYPE, 'an answer of no is not handed on as a yes');
    const plain = handOff('code app');
    assert.strictEqual(plain.release('s1'), TYPE);
    assert.strictEqual(plain.resume('s2').out[1], 'commit: none');
});
test('a picked project goes by its exact path, one named like a type word included', () =>
{
    const w = workspace(['code', 'app', 'tests', 'extra'], ['code', 'app', 'tests']);
    const acct = account();
    session(acct, 's1');
    const picked = (list: string) => run(w.root, acct, 's1', 'plan', '--skill', 'loop', '--projects', list, '--', 'code');
    const projects = (list: string) => picked(list).out.filter((l) => l.startsWith('unit: ')).map((l) => l.split(' | ')[1]);
    for (const [list, want] of [['code', ['code']], ['code,app', ['code', 'app']], ['"tests", code', ['tests', 'code']], ['app,app', ['app']]] as const) assert.deepStrictEqual(projects(list), want, list);
    assert.match(picked('coverage').err, /^'coverage' is no joined project: the joined ones are code, app, tests, extra$/);
    assert.match(picked('extra').err, /^extra is joined but not included/);
    const unit = (cwd: string, ...args: string[]) => run(cwd, acct, 's1', 'unit', ...args);
    assert.match(String(unit(w.root, 'code', 'code').out[0]), /^unit: - \| code \| .* \| code \| absent \| id loop-quality-code-code$/);
    assert.match(String(unit(w.root, 'tests', 'tests').out[0]), /\| id loop-quality-tests-tests$/);
    for (const at of ['.', 'code']) assert.match(String(unit(w.at('code'), 'code', at).out[0]), /^unit: - \| \. \| .* \| id loop-quality-code$/);
    assert.deepStrictEqual([unit(w.at('code'), 'code', 'app').code, unit(w.root, 'code').code], [2, 2]);
});
test('the answers of the opening ask reach a second and a third session, and a typed mode is no sign that the ask was put', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    for (const s of ['s1', 's2', 's3']) session(acct, s);
    const call = (sid: string, ...args: string[]) => run(w.root, acct, sid, ...args);
    const resume = (sid: string) => call(sid, 'resume', '--skill', 'capture', '--', 'resume').out;
    const id = idOf(call('s1', 'plan', '--skill', 'capture', '--', 'code,tests INLINE app, backend').out);
    const lines = (out: string[]) => out.filter((l) => l.startsWith('unit: '));
    call('s1', 'release', id);
    const due = resume('s2');
    assert.deepStrictEqual([due[1], due[2], lines(due).length], ['mode: INLINE - "typed with the command"', 'opening: due', 4], 'stopped before the ask: each open unit is shown');
    assert.deepStrictEqual(call('s2', 'set', id, '2', '--answer', 'report').out, ['unit 2: answers report']);
    assert.deepStrictEqual(call('s2', 'set', id, '4', '--answer', 'bar', '80').out, ['unit 4: answers bar 80% line']);
    assert.ok(resume('s2').includes('opening: due'), 'a stored answer alone does not end the ask');
    assert.deepStrictEqual(call('s2', 'set', id, '--opened').out, ['opening: done']);
    call('s2', 'set', id, '1', 'skipped', '--note', 'the person skipped it');
    call('s2', 'release', id);
    const next = resume('s3');
    assert.deepStrictEqual([next[1], next[2], lines(next).length], ['mode: INLINE - "typed with the command"', 'opening: done', 1]);
    assert.match(String(next[3]), /^unit: 2 \| app \| .* \| tests \| absent \| .* \| answers report$/);
    call('s3', 'set', id, '2', 'done', '--note', 'reported');
    call('s3', 'set', id, '3', 'done', '--note', '2 findings');
    assert.match(String(call('s3', 'next', id).out[0]), /^unit: 4 \| backend \| .* \| answers bar 80% line$/);
    call('s3', 'set', id, '4', 'done', '--note', 'below the bar');
    assert.deepStrictEqual(call('s3', 'next', id).out, ['done', 'left: 0', 'ended: 1 | app | code | skipped | the person skipped it', 'ended: 2 | app | tests | done | reported', 'ended: 3 | backend | code | done | 2 findings', 'ended: 4 | backend | tests | done | below the bar']);
});
test('an answer its unit does not take is refused, and nothing is stored', () =>
{
    const w = workspace(['app']);
    const acct = account();
    const of = (skill: string) => idOf(run(w.root, acct, 's1', 'plan', '--skill', skill, '--', 'architecture,code,tests app').out);
    const [capture, loop1] = [of('capture'), of('loop')];
    const set = (id: string, ...args: string[]) => run(w.root, acct, 's1', 'set', id, ...args);
    for (const [id, args, why] of [
        [capture, ['1', '--answer', 'bar', '80'], /^'bar' is no answer for this unit: architecture in capture-quality takes full$/], [capture, ['2', '--answer', 'report'], /code in capture-quality takes full$/],
        [capture, ['1', '--answer', 'reuse'], /takes full$/], [loop1, ['1', '--answer', 'full'], /architecture in loop-quality takes reuse, recompute$/], [loop1, ['2', '--answer', 'recompute'], /code in loop-quality takes none$/],
        [loop1, ['3', '--answer', 'report'], /tests in loop-quality takes bar, suite$/], [loop1, ['3', '--answer'], /^'' is no answer/],
        ...['0', '101', '80.5', '80%', '-1', '', '80 lines', '080'].map((bar) => [loop1, ['3', '--answer', 'bar', bar], /^--answer bar takes a whole number from 1 to 100/] as const),
        [loop1, ['3', '--answer', 'suite', 'skip'], /^--answer suite takes run or unmeasured$/], [capture, ['1', '--answer', 'full', 'please'], /^--answer full takes no word behind it$/],
        [loop1, ['--opened'], /^the run has no mode yet/]] as const)
    {
        const r = set(id, ...args);
        assert.strictEqual(r.code, 2, args.join(' '));
        assert.match(r.err, why);
    }
    for (const id of [capture, loop1]) assert.doesNotMatch(fs.readFileSync(path.join(w.root, '.alfred', 'state', 'quality-runs', `${id}.json`), 'utf8'), /"answers"|"opened": true/);
    for (const bar of ['1', '100', '80 branch']) assert.strictEqual(set(loop1, '3', '--answer', 'bar', bar).code, 0, bar);
    assert.deepStrictEqual(set(loop1, '3', '--answer', 'suite', 'unmeasured').out, ['unit 3: answers bar 80% branch, suite unmeasured'], 'a newer bar replaces the older one, a suite stands beside it');
    assert.deepStrictEqual([set(capture, '3', '--answer', 'report').out, set(capture, '3', '--answer', 'full').out], [['unit 3: answers report'], ['unit 3: answers full']]);
    assert.deepStrictEqual(set(loop1, '--mode', 'DELEGATED', '--said', 'Dispatch the stack seats', '--opened').out, ['mode: DELEGATED', 'opening: done'], 'one call where the mode is the last answer');
});
test('a capture that a loop calls reads the bar of the loop\'s unit and a recompute as a full run, and no answer of another session', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1');
    const id = idOf(run(w.root, acct, 's1', ...loop('architecture,tests app')).out);
    run(w.root, acct, 's1', 'set', id, '1', '--answer', 'reuse');
    run(w.root, acct, 's1', 'set', id, '2', '--answer', 'bar', '80');
    const unit = (sid: string, type: string) => String(run(w.root, acct, sid, 'unit', type, 'app').out[0]);
    assert.match(unit('s1', 'tests'), /\| answers bar 80% line$/);
    assert.doesNotMatch(unit('s1', 'architecture') + unit('s1', 'code') + unit('s2', 'tests'), /answers/, 'a reuse is the loop\'s own');
    run(w.root, acct, 's1', 'set', id, '1', '--answer', 'recompute');
    assert.match(unit('s1', 'architecture'), /\| answers full$/);
    // The form without a run is for one project: a typed command that reached it would drop the others with no word.
    for (const words of [['app, backend'], ['app,', 'backend']])
    {
        const r = run(w.root, acct, 's1', 'unit', 'tests', ...words);
        assert.deepStrictEqual([r.code, r.err], [2, 'unit takes one project, not app, backend: a command the person typed goes through plan']);
    }
});
test('a project with no test runner: its tests unit comes first until the runner stands, then the order goes on', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    session(acct, 's1');
    const call = (...args: string[]) => run(w.root, acct, 's1', ...args);
    const id = idOf(call(...loop('architecture,code,tests app, backend')).out);
    const next = () => String(call('next', id).out[0]);
    assert.match(next(), /^unit: 1 \| app \| .* \| architecture /);
    assert.deepStrictEqual(call('set', id, '3', '--first').out, ['unit 3: first, for the test runner']);
    call('set', id, '3', '--baseline', 'abcdef1');
    assert.match(next(), /^unit: 3 \| app \| .* \| tests \| .* \| id loop-quality-tests-app \| baseline abcdef1 \| runner first$/);
    assert.match(String(call('resume', '--skill', 'loop', '--own').out.find((l) => l.startsWith('unit: '))), /^unit: 3 .* \| baseline abcdef1 \| runner first$/, 'a compaction in the middle of it');
    assert.deepStrictEqual(call('set', id, '3', '--first', 'done').out, ['unit 3: open, in its own turn']);
    call('set', id, '1', '--baseline', 'abcdef2');
    assert.match(next(), /^unit: 1 .* \| baseline abcdef2$/);
    for (const n of ['1', '2']) call('set', id, n, 'done', '--note', 'SATISFIED');
    assert.match(next(), /^unit: 3 \| app \| .* \| id loop-quality-tests-app$/, 'its own turn starts with no baseline, so the work between is not in its sweep');
    const capture = idOf(call('plan', '--skill', 'capture', '--', 'tests app').out);
    for (const args of [[id, '2', '--first'], [id, '3', '--first', 'later'], [capture, '1', '--first']]) assert.match(call('set', ...args).err, /^--first takes the tests unit of a loop, and 'done' behind it once the runner stands$/, args.join(' '));
});
test('a staged run is handed off with the command release prints, and goes on as staged in the new session', () =>
{
    const { id, call, resume, release } = handOff('code staged app commit after each type');
    call('s1', 'set', id, '1', '--baseline', 'abcdef1');
    call('s1', 'set', id, '--mode', 'INLINE', '--said', 'In this session', '--opened');
    const again = (words: string) => call('s2', 'plan', '--skill', 'loop', '--', words);
    assert.match(again('code staged app').err, /^app is held by another session/, 'the typed command starts a second run, which the first one refuses');
    const typed = String(release('s1'));
    assert.strictEqual(typed, '/loop-quality resume commit after each type');
    assert.match(again('code staged app RUN-STATE.md, stage 3').err, /'RUN-STATE\.md' is no quality type/, 'words for the reader of the block are no arguments');
    const next = resume('s2', typed.slice('/loop-quality '.length)).out;
    assert.deepStrictEqual(next.slice(0, 3), [`run: ${id}`, 'mode: INLINE - "In this session"', 'commit: typed yes']);
    assert.strictEqual(next[3], 'opening: done');
    assert.match(String(next[4]), /^unit: 1 \| app \| .* \| staged \| baseline abcdef1 /);
});
test('a root\'s own code runs as \'.\', beside its projects and outside them', () =>
{
    const w = workspace(['app', 'web', 'web/admin']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const own = (r: { out: string[] }) => r.out.filter((l) => l.startsWith('own: '));
    assert.deepStrictEqual(own(run(w.root, acct, 's1', ...loop('code'))), [], 'no git: nothing is named');
    const git = (...args: string[]) => assert.strictEqual(spawnSync('git', args, { cwd: w.root, env: BASE_ENV }).status, 0, args.join(' '));
    put(path.join(w.at('app'), 'src', 'a.ts'), '');
    fs.rmSync(path.join(w.at('app'), '.git'), { recursive: true });
    git('init', '-q'); git('add', 'app');
    assert.deepStrictEqual(own(run(w.root, acct, 's1', ...loop('code'))), [], 'each tracked file is a project\'s');
    put(path.join(w.root, 'src', 'b.ts'), '');
    git('add', 'src');
    assert.deepStrictEqual(run(w.root, acct, 's1', ...loop('code')).out, ['ask: projects', 'own: type \'.\' for this folder\'s own files', 'question: 1 of 1 | app | web | web/admin']);
    const typed = run(w.root, acct, 's1', ...loop('code ., app'));
    const units = typed.out.filter((l) => l.startsWith('unit: ')).map((l) => l.split(' | '));
    assert.deepStrictEqual(units.map((u) => [u[1], u[2], u[5]]), [['.', w.root, 'id loop-quality-code'], ['app', w.at('app'), 'id loop-quality-code-app']]);
    assert.ok(units[0]?.includes('leave out app, web'), typed.out.join('\n'));
    assert.ok(!units[1]?.some((f) => f.startsWith('leave out')));
    assert.match(run(w.root, acct, 's2', ...loop('code .')).err, / is held by another session \(s1\)/);
    assert.ok(run(w.root, acct, 's2', ...loop('code web')).out.some((l) => /^note: app has a live run/.test(l)), 'the root\'s run holds no other project');
    const picked = run(w.root, acct, 's1', 'plan', '--skill', 'capture', '--projects', '.', '--', 'tests');
    assert.match(String(picked.out.at(-1)), /^unit: 1 \| \. \| .* \| tests \| absent \| id loop-quality-tests \| leave out app, web$/);
    assert.match(String(run(w.root, acct, 's1', 'unit', 'code', '.').out[0]), /^unit: - \| \. \| .* \| id loop-quality-code \| leave out app, web/);
    for (const word of ['app/src', './app/src/a.ts', 'src/../app/src', 'app/*/*.ts']) assert.match(run(w.root, acct, 's1', ...loop(`code . ${word}`)).err, /lies in a joined project: name that project in place of '\.'$/, word);
    assert.match(run(w.root, acct, 's1', ...loop('code . src/*.ts')).out.join('\n'), /\| leave out app, web \| target src\/\*\.ts/);
});
test('a capture prints no commit line, and a mode typed with the command is printed', () =>
{
    const w = workspace(['app']);
    const acct = account();
    assert.doesNotMatch(run(w.root, acct, 's1', 'plan', '--skill', 'capture', '--', 'app').out.join('\n'), /^commit:/m);
    assert.strictEqual(run(w.root, acct, 's1', ...loop('code INLINE app')).out[1], 'mode: INLINE - "typed with the command"');
});
test('a run of a root in the middle holds its project for the root above it, and the other way round', () =>
{
    const w = workspace(['web', 'web/admin']);
    put(path.join(w.root, '.alfred', 'workspace.json'), JSON.stringify({ children: ['web'], includedChildren: ['web'] }));
    put(path.join(w.at('web'), '.alfred', 'workspace.json'), JSON.stringify({ parent: '..', children: ['admin'], includedChildren: ['admin'] }));
    put(path.join(w.at('web/admin'), '.alfred', 'workspace.json'), JSON.stringify({ parent: '..' }));
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const low = idOf(run(w.at('web'), acct, 's1', ...loop('code admin')).out);
    assert.match(run(w.root, acct, 's2', ...loop('code web/admin')).err, /^web\/admin is held by another session/);
    run(w.at('web'), acct, 's1', 'set', low, '1', 'done', '--note', 'x');
    assert.strictEqual(run(w.root, acct, 's2', ...loop('code web/admin')).code, 0);
    assert.strictEqual(run(w.at('web'), acct, 's1', ...loop('code admin')).code, 2);
    assert.strictEqual(run(w.at('web'), acct, 's1', ...loop('code .')).code, 0);
    assert.match(run(w.root, acct, 's2', ...loop('code web')).err, /^web is held by another session \(s1\)/, 'its own code is that project from above');
});
test('a session with no id is held off by its own open run, and by another\'s', () =>
{
    const w = workspace(['app']);
    const acct = account();
    assert.strictEqual(run(w.root, acct, '', ...loop('code app')).code, 0);
    assert.match(run(w.root, acct, '', ...loop('code app')).err, /^app is held by another session \(no id\), its transcript cannot be read/);
    assert.strictEqual(run(w.root, acct, '', 'resume', '--skill', 'loop', '--', 'resume anyway').code, 0);
});
test('two calls at the same moment: never both run on one project, and a call that stepped back leaves nothing', async () =>
{
    const w = workspace(['app']);
    const acct = account();
    const at = (sid: string, ...args: string[]) => new Promise<number>((done) =>
    {
        spawn(process.execPath, [SCRIPT, ...args], { cwd: w.root, stdio: 'ignore', env: { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: sid } }).on('close', (code) => done(code ?? 1));
    });
    const dir = path.join(w.root, '.alfred', 'state', 'quality-runs');
    for (let i = 0; i < 8; i++)
    {
        const sids = ['a', 'b', 'c'].map((s) => `${s}${i}`);
        for (const s of sids) session(acct, s);
        const codes = await Promise.all(sids.map((s) => at(s, ...loop('code app'))));
        const won = codes.filter((c) => c === 0).length;
        assert.ok(won <= 1, `${won} of three plans ran`);
        assert.strictEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.json')).length, won, 'only the run that holds the project has a file');
        fs.rmSync(dir, { recursive: true });
    }
});
test('a call that finds another run after its own write takes its file back, or gives a resumed run back as it was', () =>
{
    // A stand-in for the other session: a preload that writes its run file the moment this process has written its own.
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const dir = path.join(w.root, '.alfred', 'state', 'quality-runs');
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const other = { ...JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')), id: '20260101-000000-beef' };
    const racer = path.join(TMP, 'racer.cjs');
    put(racer, `const fs = require('node:fs'); const rename = fs.renameSync; let done = false;
fs.renameSync = (a, b) => { rename(a, b); if (!done) { done = true; fs.writeFileSync(${JSON.stringify(path.join(dir, '20260101-000000-beef.json'))}, ${JSON.stringify(JSON.stringify(other))}); } };
require('node:module').syncBuiltinESMExports();`);
    const raced = (...args: string[]) => spawnSync(process.execPath, ['--require', racer, SCRIPT, ...args], { cwd: w.root, encoding: 'utf8', env: { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: 's2' } });
    run(w.root, acct, 's1', 'release', id);
    const released = fs.readFileSync(path.join(dir, `${id}.json`), 'utf8');
    const resumed = raced('resume', '--skill', 'loop', '--', 'resume');
    assert.deepStrictEqual([resumed.status, resumed.stdout], [2, '']);
    assert.match(resumed.stderr, /^another session took a project of this run at the same moment, and this call stepped back: type the command again/);
    assert.strictEqual(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'), released);
    fs.rmSync(dir, { recursive: true });
    assert.strictEqual(raced(...loop('code app')).status, 2);
    assert.deepStrictEqual(fs.readdirSync(dir), ['20260101-000000-beef.json']);
});
test('a session that lost its run writes nothing to it, and a release is cleared by the same session\'s next step', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    run(w.root, acct, 's1', 'release', id);
    run(w.root, acct, 's1', 'next', id);
    assert.strictEqual(run(w.root, acct, 's2', 'resume', '--skill', 'loop', '--', 'resume').code, 2, 'the mark was cleared');
    run(w.root, acct, 's2', 'resume', '--skill', 'loop', '--', 'resume anyway');
    const late = run(w.root, acct, 's1', 'set', id, '1', 'done', '--note', 'x');
    assert.deepStrictEqual([late.code, /belongs to another session now/.test(late.err)], [2, true]);
    assert.match(String(run(w.root, acct, 's2', 'next', id).out[0]), /^unit: 1 /);
});
test('a broken run file is named and passed over; none at all is said', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1');
    const bad = path.join(w.root, '.alfred', 'state', 'quality-runs', '20260101-000000-abcd.json');
    put(bad, '{"id":');
    fs.utimesSync(bad, new Date(Date.now() - 121 * 60000), new Date(Date.now() - 121 * 60000));
    const none = run(w.root, acct, 's1', 'resume', '--skill', 'loop', '--', 'resume');
    assert.strictEqual(none.code, 2);
    assert.match(none.err, /^no unfinished loop-quality run is here: type the command again \(20260101-000000-abcd\.json cannot be read\)$/);
    assert.strictEqual(run(w.root, acct, 's1', ...loop('code app')).code, 0);
});
test('after a compaction `resume --own` takes the run this session took last, finished or not, and no other session\'s', () =>
{
    const w = workspace(['app', 'backend', 'web']);
    const acct = account();
    for (const s of ['s1', 's2']) session(acct, s);
    session(acct, 'dead', 121);
    const call = (sid: string, ...args: string[]) => run(w.root, acct, sid, ...args);
    const own = (sid: string) => call(sid, 'resume', '--skill', 'loop', '--own');
    const text = (id: string) => fs.readFileSync(path.join(w.root, '.alfred', 'state', 'quality-runs', `${id}.json`), 'utf8');
    const dead = idOf(call('dead', ...loop('architecture web')).out);
    const before = text(dead);
    const none = own('s1');
    assert.deepStrictEqual([none.code, text(dead)], [2, before], 'no run of this session: another\'s dead one is not taken');
    assert.match(none.err, /^this session has no loop-quality run here, and no other was taken: /);
    const id = idOf(call('s1', ...loop('code,tests app')).out);
    call('s1', 'set', id, '1', '--baseline', 'abcdef1');
    assert.deepStrictEqual(own('s1').out.slice(0, 3), [`run: ${id}`, 'commit: ask', 'opening: due'], 'its own open run');
    assert.match(own('s1').out.join('\n'), /\nunit: 1 \| app .* \| baseline abcdef1\b/);
    call('s1', 'set', id, '1', 'done', '--note', 'SATISFIED, abc1234');
    call('s1', 'set', id, '2', 'blocked', '--note', 'red');
    const ended = text(id);
    const closing = own('s1');
    assert.deepStrictEqual(closing.out.slice(-4), ['done', 'left: 0', 'ended: 1 | app | code | done | SATISFIED, abc1234', 'blocked: 2 | app | tests | red'], 'finished: the close goes on');
    assert.deepStrictEqual([idOf(closing.out), text(id), text(dead)], [id, ended, before], 'nothing is claimed or written');
    // The hooks read the types of the run a typed resume goes on with, as before.
    assert.deepStrictEqual(openParts(w.root, 'loop', 's1'), ['architecture-quality']);
    assert.strictEqual(idOf(call('s1', 'resume', '--skill', 'loop', '--', 'resume').out), dead, 'the person\'s resume still takes the dead one');
    assert.strictEqual(idOf(own('s1').out), dead, 'taken later than the finished one, though planned before it');
    // A run that went to another session is not replaced by an older one of this session.
    call('s2', 'resume', '--skill', 'loop', '--', 'resume anyway');
    assert.match(own('s1').err, new RegExp(`^run ${dead} belongs to another session now`));
    call('s2', 'release', dead);
    assert.match(own('s2').err, new RegExp(`^run ${dead} was handed off: .*/loop-quality resume$`), 'a hand-off is not taken back');
    assert.strictEqual(own('').code, 2, 'a session with no id has no run of its own');
});
test('a typed resume with no open run says how the last one ended, and a plan typed again takes the place of its untouched one', () =>
{
    const { id, call, resume } = handOff('code app');
    call('s1', 'set', id, '1', 'done', '--note', 'SATISFIED, uncommitted');
    assert.match(resume('s2').err, new RegExp(`^no unfinished loop-quality run is here: type the command again - the last one, ${id}, ended: app code done \\(SATISFIED, uncommitted\\)$`));
    const again = [1, 2].map(() => idOf(call('s1', ...loop('tests app')).out));
    assert.strictEqual(call('s1', 'next', String(again[0])).out.some((l) => l.startsWith('unit:')), false, 'the first of two was never worked on');
    call('s1', 'set', String(again[1]), '1', '--round', '1');
    const third = idOf(call('s1', ...loop('tests app')).out);
    assert.match(String(call('s1', 'next', String(again[1])).out[0]), /\| round 1$/, 'a run that was worked on stays');
    assert.strictEqual(idOf(call('s1', 'resume', '--skill', 'loop', '--own').out), third);
});
test('an apostrophe reaches the reader, a link out of the project is refused, a broken record stops the run', () =>
{
    const w = workspace(['app']);
    put(path.join(w.at('app'), 'it\'s here', 'a.ts'), '');
    fs.mkdirSync(path.join(TMP, 'outside'), { recursive: true });
    fs.symlinkSync(path.join(TMP, 'outside'), path.join(w.at('app'), 'link'), 'junction');
    const acct = account();
    const ok = run(w.root, acct, 's1', ...loop('code app "it\'s here" don\'t commit'));
    assert.match(ok.out.join('\n'), /commit: typed no[\s\S]*\| target "it's here"/);
    assert.match(run(w.root, acct, 's1', ...loop('code app link')).err, /is outside the project/);
    put(path.join(w.root, '.alfred', 'workspace.json'), '{');
    assert.match(run(w.root, acct, 's1', ...loop('code app')).err, /^the workspace file cannot be read: /);
});
// A session acts on a unit only while no other live session holds that project, and each call checks it (review of 0937028b7).
const runsAt = (root: string): string => path.join(root, '.alfred', 'state', 'quality-runs');
const fileOf = (root: string, id: string): string => path.join(runsAt(root), `${id}.json`);
const stored = (root: string, id: string) => JSON.parse(fs.readFileSync(fileOf(root, id), 'utf8'));
const age = (file: string, minutes: number): void => { const at = new Date(Date.now() - minutes * 60000); fs.utimesSync(file, at, at); };
const resumeAs = (cwd: string, acct: string, sid: string, words = 'resume', skill = 'loop') => run(cwd, acct, sid, 'resume', '--skill', skill, '--', words);

test('a woken session is refused while a later one works, and the later one is not refused by the older', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1', 200); session(acct, 's2');
    const first = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const second = idOf(run(w.root, acct, 's2', ...loop('code app')).out);
    session(acct, 's1');
    const before = fs.readFileSync(fileOf(w.root, first), 'utf8');
    for (const args of [['next', first], ['set', first, '1', 'done', '--note', 'x'], ['release', first], ['resume', '--skill', 'loop', '--own']])
    {
        const r = run(w.root, acct, 's1', ...args);
        assert.deepStrictEqual([r.code, r.out], [2, ['']], args.join(' '));
        assert.match(r.err, /^app is held by another session \(s2\), /, args.join(' '));
    }
    assert.strictEqual(fs.readFileSync(fileOf(w.root, first), 'utf8'), before);
    assert.strictEqual(run(w.root, acct, 's2', 'next', second).code, 0);
});
test('a released run is not taken up again while another session holds its project, and stays released', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const first = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    run(w.root, acct, 's1', 'release', first);
    assert.strictEqual(run(w.root, acct, 's2', ...loop('code app')).code, 0);
    for (const args of [['next', first], ['set', first, '1', '--baseline', 'abcdef1'], ['release', first]]) assert.strictEqual(run(w.root, acct, 's1', ...args).code, 2, args.join(' '));
    assert.ok(stored(w.root, first).released);
});
test('a project holds what lies in it, and \'.\' holds only what its units may touch', () =>
{
    const w = workspace(['web', 'web/admin']);
    const acct = account();
    for (const s of ['s1', 's2']) session(acct, s);
    const pair = (mine: string, theirs: string, from = w.root): number | null =>
    {
        fs.rmSync(runsAt(w.root), { recursive: true, force: true });
        fs.rmSync(runsAt(w.at('web/admin')), { recursive: true, force: true });
        assert.strictEqual(run(from, acct, 's1', ...loop(mine)).code, 0, mine);
        return run(w.root, acct, 's2', ...loop(theirs)).code;
    };
    assert.deepStrictEqual([pair('code web', 'code web/admin'), pair('code web/admin', 'code web'), pair('code .', 'code web'), pair('code web/admin', 'code .')], [2, 2, 0, 0]);
    assert.strictEqual(pair('code', 'code web', w.at('web/admin')), 2, 'a run typed in the folder below holds the one above');
    assert.strictEqual(run(w.root, acct, 's3', ...loop('code web, web/admin')).code, 2);
    fs.rmSync(runsAt(w.at('web/admin')), { recursive: true, force: true });
    fs.rmSync(runsAt(w.root), { recursive: true, force: true });
    assert.strictEqual(run(w.root, acct, 's1', ...loop('code web, web/admin')).code, 0, 'the units of one run do not hold each other');
});
test('a target inside a joined project that is not included reads as that project', () =>
{
    const w = workspace(['web', 'web/admin'], ['web']);
    put(path.join(w.at('web/admin'), 'src', 'a.ts'), '');
    const acct = account();
    const why = run(w.root, acct, 's1', ...loop('code web/admin')).err;
    assert.match(why, /^web\/admin is joined but not included/);
    for (const raw of ['code web admin/src', 'code web admin', 'code web admin/src/*.ts', 'code web ./admin/src/a.ts']) assert.strictEqual(run(w.root, acct, 's1', ...loop(raw)).err, why, raw);
});
test('a run file that cannot be read holds the projects for the live limit, and is named afterwards', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const bad = path.join(runsAt(w.at('backend')), '20260101-000000-abcd.json');
    put(bad, '{"id":');
    const held = [run(w.root, acct, 's2', ...loop('code backend')), resumeAs(w.root, acct, 's2'), run(w.root, acct, 's1', 'next', id), run(w.root, acct, 's1', 'set', id, '1', '--round', '1')];
    for (const r of held)
    {
        assert.strictEqual(r.code, 2);
        assert.ok(r.err.includes(bad) && /delete that file/.test(r.err), r.err);
    }
    age(bad, 121);
    const planned = run(w.root, acct, 's2', ...loop('code backend'));
    assert.deepStrictEqual([planned.code, planned.out.includes('note: 20260101-000000-abcd.json cannot be read and holds nothing now')], [0, true], planned.err);
    assert.ok(resumeAs(w.root, acct, 's1').out.includes('note: 20260101-000000-abcd.json cannot be read and holds nothing now'));
});
test('a run file with a field missing or wrong counts as unreadable; one with more fields is read', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const good = stored(w.root, id);
    const unit = good.units[0];
    const write = (value: object) => put(fileOf(w.root, id), JSON.stringify(value));
    for (const [name, value] of Object.entries({ 'another id': { ...good, id: '20260101-000000-beef' }, 'no root': { ...good, root: undefined }, 'no project': { ...good, units: [{ ...unit, project: undefined }] }, 'no state': { ...good, units: [{ ...unit, state: 1 }] }, 'leave is text': { ...good, units: [{ ...unit, leave: 'app' }] }, 'takers is text': { ...good, takers: 'x' } }))
    {
        write(value);
        assert.match(run(w.root, acct, 's2', ...loop('code app')).err, /cannot be read and was written/, name);
    }
    write({ ...good, later: { more: true } });
    assert.match(run(w.root, acct, 's2', ...loop('code app')).err, /^app is held by another session \(s1\)/);
});
test('a chain with a broken link stops plan, resume and next; a child with no parent in its record finds its root', () =>
{
    const w = workspace(['app']);
    const acct = account();
    for (const s of ['s1', 's2']) session(acct, s);
    const id = idOf(run(w.at('app'), acct, 's1', ...loop('code')).out);
    const record = path.join(w.root, '.alfred', 'workspace.json');
    const good = fs.readFileSync(record, 'utf8');
    put(record, '{');
    for (const r of [run(w.at('app'), acct, 's1', ...loop('code')), resumeAs(w.at('app'), acct, 's1'), run(w.at('app'), acct, 's1', 'next', id)])
    {
        assert.strictEqual(r.code, 2, r.out.join('\n'));
        assert.ok(r.err.startsWith(`the workspace file cannot be read: ${record}`), r.err);
    }
    put(record, good);
    fs.rmSync(runsAt(w.at('app')), { recursive: true });
    fs.rmSync(path.join(w.at('app'), '.alfred', 'workspace.json'));
    assert.strictEqual(run(w.root, acct, 's1', ...loop('code app')).code, 0);
    assert.match(run(w.at('app'), acct, 's2', ...loop('code')).err, /^app is held by another session \(s1\)/);
});
test('the commit line counts every unit of the run', () =>
{
    const { id, call, resume, release } = handOff('code,tests app');
    call('s1', 'set', id, '1', 'done', '--note', 'x');
    release('s1');
    assert.strictEqual(resume('s2').out[1], 'commit: ask');
});
test('the refusal names the run, and `resume anyway` takes that one and no other', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    for (const s of ['s1', 's2', 's3']) session(acct, s);
    const named = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const refused = run(w.root, acct, 's2', ...loop('code app'));
    assert.ok(refused.err.includes(`to take its run ${named} over`), refused.err);
    run(w.root, acct, 's3', ...loop('code backend'));
    assert.strictEqual(idOf(resumeAs(w.root, acct, 's2', 'resume anyway').out), named);
    const late = run(w.root, acct, 's1', 'set', named, '1', 'done', '--note', 'x');
    assert.strictEqual(late.code, 2);
    assert.strictEqual(idOf(resumeAs(w.root, acct, 's1', 'resume anyway').out), named, 'the session that lost it takes it back by the same words');
});
test('a lower round than the stored one is refused', () =>
{
    const w = workspace(['app']);
    const acct = account();
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const round = (k: string) => run(w.root, acct, 's1', 'set', id, '1', '--round', k);
    assert.deepStrictEqual([round('2').code, round('1').code, round('2').code, stored(w.root, id).units[0].round], [0, 2, 0, 2]);
    assert.match(round('1').err, /^unit 1 is at round 2: a lower round is refused/);
});
test('after a rename of the root the run goes on where its file lies', () =>
{
    const w = workspace(['app']);
    const acct = account();
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const moved = `${w.root}-renamed`;
    fs.renameSync(w.root, moved);
    const r = run(moved, acct, 's1', 'next', id);
    assert.ok(r.out[0]?.startsWith(`unit: 1 | app | ${path.join(moved, 'app')} | code |`), r.out.join('\n'));
    assert.strictEqual(stored(moved, id).root, moved);
});
test('free text is stored and printed on one line with no control character', () =>
{
    const w = workspace(['app']);
    const acct = account();
    const id = idOf(run(w.root, acct, 's1', ...loop('tests app')).out);
    const set = (...args: string[]) => run(w.root, acct, 's1', 'set', id, ...args);
    set('--mode', 'INLINE', '--said', 'In\nthis \u0007 session ', '--opened');
    assert.deepStrictEqual(set('1', '--answer', 'bar', ' 80\n', 'branch ').out, ['unit 1: answers bar 80% branch']);
    set('1', 'done', '--note', 'a\n\tb\u001b[31m\u0085 c');
    assert.deepStrictEqual([stored(w.root, id).modeSaid, stored(w.root, id).units[0].note], ['In this session', 'a b[31m c']);
});
test('taken last is the highest number in the file, not the clock; a file with no number goes by its time', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    for (const s of ['s1', 's2', 's3']) session(acct, s);
    const first = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    const second = idOf(run(w.root, acct, 's2', ...loop('code backend')).out);
    const ahead = stored(w.root, first);
    ahead.at = ahead.takers[0].at = '2099-01-01T00:00:00.000Z';
    put(fileOf(w.root, first), JSON.stringify(ahead));
    assert.ok(resumeAs(w.root, acct, 's3').err.startsWith(`run ${second} is held`));
    for (const id of [first, second])
    {
        const old = stored(w.root, id);
        delete old.takers[0].n;
        put(fileOf(w.root, id), JSON.stringify(old));
    }
    assert.ok(resumeAs(w.root, acct, 's3').err.startsWith(`run ${first} is held`));
});
test('next, set and release from a project\'s folder name the root and the command for a run that lies there', () =>
{
    const w = workspace(['app']);
    const acct = account();
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    for (const args of [['next', id], ['set', id, '1', 'done', '--note', 'x'], ['release', id]])
    {
        const r = run(w.at('app'), acct, 's1', ...args);
        assert.strictEqual(r.code, 2, args.join(' '));
        assert.ok(r.err.includes(w.root) && r.err.includes(`quality-run.js' ${args.join(' ')}`), r.err);
    }
});
test('a call with no session id acts on no run that another session took', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1');
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    for (const args of [['next', id], ['set', id, '1', 'done', '--note', 'x'], ['release', id]])
    {
        const r = run(w.root, acct, '', ...args);
        assert.strictEqual(r.code, 2, args.join(' '));
        assert.match(r.err, /^this call has no session id, and run /);
    }
});
test('a mode word behind the projects is refused with where it goes and the command in order', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    for (const [skill, raw, command] of [['loop', 'code app INLINE', '/loop-quality code INLINE app'], ['loop', 'code, tests app, backend DELEGATED do not commit', '/loop-quality code,tests DELEGATED app, backend do not commit'],
        ['loop', 'app INLINE', '/loop-quality architecture,code,tests INLINE app'], ['capture', 'code app src DELEGATED', '/capture-quality code DELEGATED app src']] as const)
    {
        const mode = raw.includes('INLINE') ? 'INLINE' : 'DELEGATED';
        const r = run(w.root, acct, 's1', 'plan', '--skill', skill, '--', raw);
        assert.deepStrictEqual([r.code, r.err], [2, `'${mode}' stands behind the types and in front of the projects: ${command}`], raw);
    }
});
test('a lock left by a process that ended does not stop the next call', () =>
{
    const w = workspace(['app']);
    const lock = path.join(runsAt(w.root), 'claim.lock');
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    put(lock, String(dead));
    const started = Date.now();
    assert.strictEqual(run(w.root, account(), 's1', ...loop('code app')).code, 0);
    assert.ok(Date.now() - started < 20000 && !fs.existsSync(lock));
});

// The folder of the run files as one that takes no write; `open` gives it back.
const locked = (dir: string): (() => void) => { fs.chmodSync(dir, 0o555); return () => fs.chmodSync(dir, 0o755); };
const NOTE = /^note: the run file (?:was not written|is gone|cannot be read)\b.* call no next, set, resume or release/;
test('a write that fails gives the whole list to go on from, on each call', { skip: process.platform === 'win32' }, () =>
{
    const w = workspace(['app']);
    const dir = path.join(w.root, '.alfred', 'state', 'quality-runs');
    const acct = account();
    for (const s of ['s1', 's2']) session(acct, s);
    const call = (sid: string, ...args: string[]) => run(w.root, acct, sid, ...args);
    fs.mkdirSync(dir, { recursive: true });
    const shutFirst = locked(dir);
    try
    {
        const planned = call('s1', ...loop('code,tests app'));
        assert.deepStrictEqual([planned.code, NOTE.test(String(planned.out[1])), planned.out.filter((l) => l.startsWith('unit: ')).length], [0, true, 2]);
        const next = call('s1', 'next', idOf(planned.out));
        assert.deepStrictEqual([next.code, NOTE.test(next.out.join('\n')), next.out.length], [0, true, 1], 'the next call does not stop the run');
        assert.strictEqual(call('s1', 'resume', '--skill', 'loop', '--own').code, 2, 'a compaction ends it');
    }
    finally { shutFirst(); }
    const id = idOf(call('s1', ...loop('architecture,code,tests app')).out);
    call('s1', 'set', id, '1', 'skipped', '--note', 'no');
    const open = locked(dir);
    try
    {
        const set = call('s1', 'set', id, '2', 'done', '--note', 'SATISFIED');
        assert.deepStrictEqual([set.code, set.out[0], NOTE.test(String(set.out[1]))], [0, 'unit 2: done', true]);
        assert.deepStrictEqual(set.out.slice(2).map((l) => l.split(' | ')[0]), ['unit: 3', 'left: 1', 'ended: 1', 'ended: 2'], 'the list holds what the file missed');
        assert.match(call('s1', 'resume', '--skill', 'loop', '--own').err, /^the run file cannot be written \(.*, so run .* ends here: by the file app code, app tests are open/);
        assert.match(call('s1', 'release', id).err, /^the run file cannot be written \(.*, so no session can go on with run .*: app code, app tests are open/);
        // A run of a dead session, taken by a session that cannot write it: no refusal in the name of a third one.
        session(acct, 's1', 121);
        const taken = call('s2', 'resume', '--skill', 'loop', '--', 'resume');
        assert.deepStrictEqual([taken.code, taken.out.filter((l) => l.startsWith('unit: ')).length, taken.out.some((l) => NOTE.test(l))], [0, 2, true]);
    }
    finally { open(); }
    session(acct, 's1');
    fs.writeFileSync(path.join(dir, `${id}.json`), '{"id":');
    assert.match(String(call('s1', 'set', id, '3', 'done', '--note', 'x').out[0]), /^note: the run file cannot be read/);
    fs.rmSync(path.join(dir, `${id}.json`));
    assert.match(String(call('s1', 'next', id).out[0]), /^note: the run file is gone/);
    assert.match(call('s1', 'release', id).err, /^the run file is gone, so no session can go on with run /);
    assert.strictEqual(call('s1', 'next', 'app').code, 2, 'a word that is no run id is refused');
    const last = idOf(call('s1', ...loop('code app')).out);
    call('s1', 'set', last, '1', 'done', '--note', 'SATISFIED');
    const shut = locked(dir);
    try { assert.strictEqual(call('s1', 'resume', '--skill', 'loop', '--own').out.at(-1), 'ended: 1 | app | code | done | SATISFIED', 'a finished run needs no write'); }
    finally { shut(); }
});

test('git ignores the lock, the refusal markers and the run files under the data root the installer writes', () =>
{
    let n = 0;
    for (const scope of ['project', 'user', 'local'])
        for (const mode of ['git', 'local'])
            for (const docsPath of ['.alfred/docs', 'docs'])
            {
                const repo = path.join(TMP, `ignore-${n++}`);
                spawnSync('git', ['init', '-q', repo]);
                put(path.join(repo, '.alfred', '.gitignore'), dataIgnoreText({ root: '.alfred', docsPath, mode, scope }));
                const names = ['claim.lock', 'claim.lock.break/x', 'claim.lock.1-0a.tmp', 's1.refused', '20260101-000000-abcd.json'].map((name) => `.alfred/state/quality-runs/${name}`);
                const r = spawnSync('git', ['-C', repo, 'check-ignore', ...names], { encoding: 'utf8' });
                assert.deepStrictEqual(r.stdout.trim().split('\n'), names, `${scope} ${mode} ${docsPath}: ${r.stderr}`);
            }
});
test('a step whose run file is lost is refused while another run holds a project here', () =>
{
    for (const lose of [(file: string) => fs.rmSync(file), (file: string) => fs.writeFileSync(file, '{"id":')])
    {
        const w = workspace(['app', 'backend']);
        const acct = account();
        session(acct, 's1'); session(acct, 's2');
        const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
        lose(fileOf(w.root, id));
        if (fs.existsSync(fileOf(w.root, id))) age(fileOf(w.root, id), 121);
        const other = idOf(run(w.root, acct, 's2', ...loop('code app')).out);
        for (const args of [['next', id], ['set', id, '1', '--round', '1'], ['release', id]])
        {
            const r = run(w.root, acct, 's1', ...args);
            assert.strictEqual(r.code, 2, `${args[0]}: ${r.out.join('\n')}`);
            assert.ok(r.err.startsWith('the run file ') && r.err.includes(`app is held by another session (s2)`) && r.err.includes(other), r.err);
        }
    }
});
test('every root above a folder is searched, whatever the records between say', () =>
{
    const held = (name: string, holder: string, cwd: string, acct: string, words: string) =>
    {
        session(acct, 's1'); session(acct, 's2');
        const first = run(holder, acct, 's1', ...loop(words));
        assert.strictEqual(first.code, 0, `${name}: ${first.err}`);
        const second = run(cwd, acct, 's2', ...loop('code'));
        assert.strictEqual(second.code, 2, `${name}: ${second.out.join('\n')}`);
        assert.match(second.err, /is held by another session \(s1\)/, name);
    };
    const refused = workspace(['app']);
    put(path.join(refused.at('app'), '.alfred', 'workspace.json'), JSON.stringify({ parent: '../..' }));
    held('a refused parent', refused.root, refused.at('app'), account(), 'code app');
    const low = workspace(['web/admin']);
    install(low.at('web'), {});
    put(path.join(low.at('web/admin'), '.alfred', 'workspace.json'), JSON.stringify({ parent: '..' }));
    held('a root that lists a grandchild', low.root, low.at('web/admin'), account(), 'code web/admin');
});
test('a root above that does not list this project stops nothing here, and one that cannot say does', () =>
{
    const w = workspace(['backend']);
    install(w.at('app'), {});
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const free = (name: string) => { const r = run(w.at('app'), acct, 's2', ...loop('code')); assert.strictEqual(r.code, 0, `${name}: ${r.err}`); };
    assert.strictEqual(run(w.root, acct, 's1', ...loop('code .')).code, 0);
    free('its live run');
    put(path.join(runsAt(w.at('backend')), '20261222-100000-abcd.json'), '{"id');
    free('the cut run file of its child');
    put(path.join(w.at('backend'), '.alfred', 'workspace.json'), '{"ch');
    free('the garbage record of its child');
    const record = path.join(w.root, '.alfred', 'workspace.json');
    put(record, '{"ch');
    const r = run(w.at('app'), acct, 's2', ...loop('code'));
    assert.strictEqual(r.code, 2, r.out.join('\n'));
    assert.ok(r.err.startsWith(`the workspace file cannot be read: ${record}`), r.err);
});
test('a garbage record at any depth of the folders a run touches stops the run', () =>
{
    const w = workspace(['web']);
    install(w.at('web'), { parent: '..', children: ['admin'], includedChildren: ['admin'] });
    install(w.at('web/admin'), { parent: '..' });
    const record = path.join(w.at('web'), '.alfred', 'workspace.json');
    put(record, '{"ch');
    const acct = account();
    session(acct, 's1');
    for (const cwd of [w.root, w.at('web/admin')])
    {
        const r = run(cwd, acct, 's1', ...loop('code'));
        assert.strictEqual(r.code, 2, r.out.join('\n'));
        assert.ok(r.err.startsWith(`the workspace file cannot be read: ${record}`), r.err);
    }
});
test('a runs folder that cannot be listed holds, and is named', () =>
{
    const stopped = (r: { code: number | null; out: string[]; err: string }, dir: string) =>
    {
        assert.strictEqual(r.code, 2, r.out.join('\n'));
        assert.ok(r.err.includes(`${dir} cannot be listed`), r.err);
    };
    const w = workspace(['app', 'backend']);
    const acct = account();
    session(acct, 's1'); session(acct, 's2');
    const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
    put(runsAt(w.at('backend')), 'a file in the folder\'s place');
    stopped(run(w.root, acct, 's1', 'next', id), runsAt(w.at('backend')));
    stopped(run(w.root, acct, 's2', ...loop('code backend')), runsAt(w.at('backend')));
    stopped(resumeAs(w.root, acct, 's1'), runsAt(w.at('backend')));
    const own = workspace(['app']);
    put(runsAt(own.root), 'a file in the folder\'s place');
    stopped(run(own.root, acct, 's1', ...loop('code app')), runsAt(own.root));
    stopped(run(own.root, acct, 's1', 'next', id), runsAt(own.root));
});
test('a call removes no lock but the one it made', () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1');
    const lock = path.join(runsAt(w.root), 'claim.lock');
    const swap = path.join(TMP, 'swap.cjs');
    put(swap, `const fs = require('node:fs'); const rename = fs.renameSync;
fs.renameSync = (a, b) => { rename(a, b); if (String(b).endsWith('.json')) fs.writeFileSync(${JSON.stringify(lock)}, process.pid + ' another'); };
require('node:module').syncBuiltinESMExports();`);
    const r = spawnSync(process.execPath, ['--require', swap, SCRIPT, ...loop('code app')], { cwd: w.root, encoding: 'utf8', env: { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: 's1' } });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(fs.readFileSync(lock, 'utf8').endsWith(' another'), 'another call\'s lock stands');
});
test('a verdict is recorded on the unit in work of a loop alone, and a loop unit is done only with one', () =>
{
    const w = workspace(['app', 'backend']);
    const acct = account();
    session(acct, 's1');
    const call = (...args: string[]) => exact(w.root, acct, 's1', ...args);
    const id = idOf(call(...loop('code, tests app')).out);
    const unit = (n: number) => stored(w.root, id).units[n - 1];
    const set = (...args: string[]) => call('set', id, ...args);
    assert.match(set('1', '--verdict', 'SATISFIED').err, /unit 1 has not started: set --baseline or --round first/);
    set('1', '--round', '1');
    assert.match(set('1', '--verdict', 'BLOCKED').err, /--verdict takes SATISFIED, PLATEAU or CAPPED/);
    set('2', '--round', '1');
    assert.match(set('2', '--verdict', 'CAPPED').err, /unit 2 is not the unit in work: unit 1 is/);
    const bare = set('1', 'done');
    assert.deepStrictEqual([bare.code, unit(1).state], [2, 'open']);
    assert.match(bare.err, new RegExp(`record it first - cd '.*' && node '.*quality-run\\.js' set ${id} 1 --verdict followed by the word its report gives: SATISFIED, PLATEAU or CAPPED`));
    assert.doesNotMatch(bare.err, /[<>]/);
    for (const again of [['--round', '2'], ['--baseline', 'abc1234']])
    {
        assert.deepStrictEqual(set('1', '--verdict', 'SATISFIED').out, ['unit 1: verdict SATISFIED']);
        assert.deepStrictEqual([unit(1).verdict, unit(1).verdictBy, Number.isFinite(Date.parse(unit(1).verdictAt))], ['SATISFIED', 's1', true]);
        // one verdict for one start: a second would move the time the gate judges the edits by
        for (const word of ['SATISFIED', 'CAPPED'])
            assert.match(set('1', '--verdict', word).err, new RegExp(`unit 1 has its verdict \\(SATISFIED\\) already: .*set ${id} 1 --round \\d`), word);
        assert.strictEqual(unit(1).verdict, 'SATISFIED');
        set('1', ...again);
        assert.strictEqual(unit(1).verdict, undefined, again[0]);
    }
    // the verdict of the runner's setup is not the verdict of the tests
    set('2', '--first');
    set('2', '--baseline', 'abc1234');
    set('2', '--verdict', 'SATISFIED');
    set('2', '--first', 'done');
    assert.strictEqual(unit(2).verdict, undefined, '--first done');
    set('1', '--verdict', 'PLATEAU');
    set('1', 'done', '--note', 'PLATEAU');
    assert.strictEqual(unit(1).verdict, 'PLATEAU');
    assert.match(set('1', '--verdict', 'CAPPED').err, /unit 1 is done/);
    set('2', '--verdict', 'CAPPED');
    set('2', 'blocked');
    assert.strictEqual(unit(2).verdict, undefined);
    const capture = idOf(call('plan', '--skill', 'capture', '--', 'code app').out);
    call('set', capture, '1', '--round', '1');
    assert.match(call('set', capture, '1', '--verdict', 'SATISFIED').err, /--verdict is a loop's/);
    assert.strictEqual(call('set', capture, '1', 'done', '--note', 'x').code, 0);
});
test('a call killed while it took a stale lock away costs the next one seconds, and its leftovers go', () =>
{
    const dead = String(spawnSync(process.execPath, ['-e', '']).pid);
    const acct = account();
    session(acct, 's1');
    for (const left of [dead, '']) // killed with its pid written, and before that
    {
        const w = workspace(['app']);
        const guard = path.join(runsAt(w.root), 'claim.lock.break');
        put(path.join(runsAt(w.root), 'claim.lock'), dead);
        fs.mkdirSync(guard);
        if (left) put(path.join(guard, left), '');
        const from = Date.now();
        const r = run(w.root, acct, 's1', ...loop('code app'));
        assert.strictEqual(r.code, 0, r.err);
        assert.ok(Date.now() - from < 12000, `${left || 'no pid'}: ${Date.now() - from} ms`);
    }
    const w = workspace(['app']);
    const at = (name: string) => path.join(runsAt(w.root), name);
    const gone = [`x.json.${dead}.tmp`, `claim.lock.${dead}-0a1b.tmp`, `${dead}.tmp`];
    const kept = `x.json.${process.pid}.tmp`;
    for (const name of [...gone, kept, `claim.lock.break/${dead}`]) put(at(name), '');
    assert.strictEqual(run(w.root, acct, 's1', ...loop('code app')).code, 0);
    for (const name of [...gone, 'claim.lock.break']) assert.ok(!fs.existsSync(at(name)), name);
    assert.ok(fs.existsSync(at(kept)), 'a live call\'s file stays');
});
test('a lock or a guard dated in the future is stale, and so is one whose pid another process has taken', { timeout: 120000 }, () =>
{
    const dead = String(spawnSync(process.execPath, ['-e', '']).pid);
    const acct = account();
    session(acct, 's1');
    const stuck = (name: string, pid: string, seconds: number, guard = false, limit = 12000) =>
    {
        const w = workspace(['app']);
        const lock = path.join(runsAt(w.root), 'claim.lock');
        put(lock, `${pid} 0a`);
        const at = new Date(Date.now() + seconds * 1000);
        fs.utimesSync(lock, at, at);
        if (guard) { fs.mkdirSync(`${lock}.break`); fs.utimesSync(`${lock}.break`, at, at); }
        const from = Date.now();
        const r = spawnSync(process.execPath, [SCRIPT, ...loop('code app')], { cwd: w.root, encoding: 'utf8', timeout: limit, env: { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: 's1' } });
        return { code: r.status, ms: Date.now() - from, name };
    };
    for (const got of [stuck('a lock from the future', String(process.pid), 3600), stuck('a guard from the future', dead, 3600, true)])
        assert.strictEqual(got.code, 0, `${got.name}: ${got.ms} ms`);
    if (process.platform === 'win32') return;
    const later = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    try
    {
        const got = stuck('a pid taken after the lock was made', String(later.pid), -15);
        assert.strictEqual(got.code, 0, `${got.name}: ${got.ms} ms`);
        const holder = stuck('a holder older than its lock', String(later.pid), 0, false, 7000);
        assert.strictEqual(holder.code, null, `${holder.name}: ${holder.ms} ms`);
    }
    finally { later.kill(); }
});
test('a waiting call asks `ps` about the holder once a second at most', { skip: process.platform === 'win32' && 'no ps is asked there', timeout: 60000 }, () =>
{
    const w = workspace(['app']);
    const acct = account();
    session(acct, 's1');
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-stub-'));
    const log = path.join(bin, 'asked');
    fs.writeFileSync(path.join(bin, 'ps'), `#!/bin/sh\necho x >> '${log}'\nexit 1\n`, { mode: 0o755 });
    const lock = path.join(runsAt(w.root), 'claim.lock');
    put(lock, `${process.pid} 0a`);
    const past = new Date(Date.now() - 5000);
    fs.utimesSync(lock, past, past);
    spawnSync(process.execPath, [SCRIPT, ...loop('code app')], { cwd: w.root, encoding: 'utf8', timeout: 4000, env: { ...BASE_ENV, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: 's1' } });
    const asked = fs.readFileSync(log, 'utf8').trim().split('\n').length;
    assert.ok(asked >= 1 && asked <= 8, `ps ran ${asked} times`);
});
test('with a stale lock lying there, two calls never both act, however late one takes it away', async () =>
{
    // The first call is held at the moment it takes the lock away, and both at their write.
    const slow = path.join(TMP, 'slow.cjs');
    put(slow, `const fs = require('node:fs');
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const { RM = 0, WR = 0 } = process.env;
let taken = false, wrote = false;
for (const name of ['rmSync', 'renameSync'])
{
    const real = fs[name];
    fs[name] = (file, ...rest) => { if (String(file).endsWith('claim.lock') && !taken) { taken = true; nap(+RM); } return real(file, ...rest); };
}
const write = fs.writeFileSync;
fs.writeFileSync = (file, ...rest) => { if (/\\.json\\.\\d+\\.tmp$/.test(String(file)) && !wrote) { wrote = true; nap(+WR); } return write(file, ...rest); };
require('node:module').syncBuiltinESMExports();`);
    const go = (cwd: string, acct: string, sid: string, RM: number, WR: number, args: string[]) => new Promise<number>((done) =>
    {
        spawn(process.execPath, ['--require', slow, SCRIPT, ...args], { cwd, stdio: 'ignore', env: { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: sid, RM: String(RM), WR: String(WR) } }).on('close', (code) => done(code ?? 1));
    });
    const dead = String(spawnSync(process.execPath, ['-e', '']).pid);
    for (const kind of ['next and plan', 'resume and resume', 'plan and plan'])
    {
        let both = 0;
        for (let i = 0; i < 10; i++)
        {
            const w = workspace(['app']);
            const acct = account();
            session(acct, 's1'); session(acct, 's2'); session(acct, 's3', 500);
            let one = loop('code app'), two = loop('code app');
            if (kind === 'next and plan')
            {
                const id = idOf(run(w.root, acct, 's1', ...loop('code app')).out);
                run(w.root, acct, 's1', 'release', id);
                one = ['next', id];
            }
            if (kind === 'resume and resume')
            {
                run(w.root, acct, 's3', ...loop('code app'));
                one = two = ['resume', '--skill', 'loop', '--', 'resume'];
            }
            put(path.join(runsAt(w.root), 'claim.lock'), dead);
            const codes = await Promise.all([go(w.root, acct, 's1', 300, 600, one), go(w.root, acct, 's2', 0, 500, two)]);
            if (codes.every((c) => c === 0)) both++;
        }
        assert.strictEqual(both, 0, `${kind}: both calls ran`);
    }
});
