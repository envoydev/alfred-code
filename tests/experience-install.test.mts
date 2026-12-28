// The two experience values through the installer: a joined child keeps its own project's value, a local install keeps the developer's.
import assert from 'node:assert';
import test from 'node:test';
import { POSIX_ONLY, outAt, stepAt } from '../scripts/seed-sandbox.mts';
import { effectiveOf, envOf, join, scenario, setEnv, setVar, update, varsOf } from './install-workspace-fixture.mts';

const DEV = 'ALFRED_CODE_DEVELOPMENT_EXPERIENCE';
const PROJECT = 'ALFRED_CODE_PROJECT_EXPERIENCE';
const HISTORY = 'ALFRED_CODE_HISTORY';

test('a fresh install writes neither key', POSIX_ONLY, () =>
{
    const r = scenario([{ at: '.', after: (work: string) => ({ team: varsOf(work, '.'), own: envOf(work, '.', 'settings.local.json') }) }]);
    const got = stepAt(r.steps, 0);
    for (const key of [DEV, PROJECT]) assert.deepStrictEqual([got.team[key], got.own[key]], [undefined, undefined], key);
});

test('a parent and a joined child with the same project value both keep it through two updates, and the child shows its own', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ root: varsOf(work, '.')[PROJECT], child: varsOf(work, 'api')[PROJECT], shown: effectiveOf(work, 'api')[PROJECT] });
    const set = (work: string) => { setVar(work, '.', { [PROJECT]: '5 years' }); setVar(work, 'api', { [PROJECT]: '5 years' }); join(work, 'api'); return read(work); };
    const r = scenario([{ at: '.' }, { at: 'api', after: set }, update('api', { after: read }), update('api', { after: read })]);
    for (const i of [1, 2, 3]) assert.deepStrictEqual(stepAt(r.steps, i as 1), { root: '5 years', child: '5 years', shown: '5 years' }, outAt(r.outs, i));
});

test('a child with no project value of its own shows none, though its parent holds one', POSIX_ONLY, () =>
{
    const r = scenario([{ at: '.' }, { at: 'api', after: (work: string) => { setVar(work, '.', { [PROJECT]: '5 years', [DEV]: 'Developer, 8 years' }); join(work, 'api'); } },
        update('api', { after: (work: string) => effectiveOf(work, 'api') })]);
    const shown = stepAt(r.steps, 2);
    assert.ok(!shown[PROJECT], String(shown[PROJECT]));
    assert.strictEqual(shown[DEV], 'Developer, 8 years');
});

test('at local scope a value the variables file holds too stays in both files, neither one written over the other', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ own: envOf(work, 'api', 'settings.local.json')[PROJECT], held: varsOf(work, 'api')[PROJECT] });
    const args = ['--scope', 'local'];
    // The variables file first: a set beside an own value would go to that one.
    const lay = (work: string) => { setVar(work, 'api', { [PROJECT]: '4 years' }); setEnv(work, 'api', 'settings.local.json', { [PROJECT]: '5 years' }); };
    const r = scenario([{ at: 'api', args, after: lay }, update('api', { args, after: read }), update('api', { args, after: read })]);
    for (const i of [1, 2]) assert.deepStrictEqual(stepAt(r.steps, i as 1), { own: '5 years', held: '4 years' }, outAt(r.outs, i));
});

test('at local scope an install and an update leave the developer\'s values in settings.local.json, and move the other variables', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ own: envOf(work, 'api', 'settings.local.json'), held: varsOf(work, 'api') });
    const args = ['--scope', 'local'];
    const lay = (work: string) => setEnv(work, 'api', 'settings.local.json', { [DEV]: 'unknown', [PROJECT]: '5 years', [HISTORY]: '7' });
    const r = scenario([{ at: 'api', args, before: lay, after: read }, update('api', { args, after: read })]);
    for (const i of [0, 1])
    {
        const got = stepAt(r.steps, i as 0);
        assert.deepStrictEqual([got.own[DEV], got.own[PROJECT], got.own[HISTORY]], ['unknown', '5 years', undefined], outAt(r.outs, i));
        assert.deepStrictEqual([got.held[DEV], got.held[PROJECT], got.held[HISTORY]], [undefined, undefined, '7'], outAt(r.outs, i));
    }
});
