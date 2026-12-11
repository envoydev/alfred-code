// install-workspace-parent.test.mts - the parent read-back: a failed, blind or unknown listing, the kill switch, a --parent-plan,
// an older custom root and the ignore lines a child writes.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as stampLib from '../scripts/install/stamp-command.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { POSIX_ONLY, plantOlderRoot, outAt, present, stepAt, treeHash } from '../scripts/seed-sandbox.mts';
import { readWorkspaceRecord, readWorkspaceValues } from './workspace-fixture.mts';
import { OWN, ROOT_SEL, SC, X, addKey, at, edit, effectiveOf, excludesOf, hasSkill, join, json, lineOf, planStep, plantGen, ruleGlobs, scenario, setVar, stampOf, update, varsOf } from './install-workspace-fixture.mts';

test('a parent read-back that fails adds and drops nothing and prints one !! line', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => lineOf(stampOf(work, 'api'), 'own-picks') },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => fs.writeFileSync(path.join(at(work), '.claude', 'settings.local.json'), '{ not json') }),
        update('api', { after: (work: string) => [hasSkill(work, 'api', X), lineOf(stampOf(work, 'api'), 'own-picks')] }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 3), [false, stepAt(r.steps, 1)], outAt(r.outs, 3));
    assert.strictEqual((outAt(r.outs, 3).match(/!! workspace: the read-back of \.\. failed \(/g) || []).length, 1, outAt(r.outs, 3));
    assert.match(outAt(r.outs, 3), /nothing inherited is added or dropped this run/);
});

test('kill switch: at 0, nothing is added or dropped, the own lines are carried and the child seeds its docs versioning as a standalone would (AC16)', POSIX_ONLY, () =>
{
    const keep = (work: string) => ({ own: lineOf(stampOf(work, 'api'), 'own-picks'), ex: excludesOf(work, 'api').length, vars: varsOf(work, 'api'), x: hasSkill(work, 'api', X) });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: keep },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => setVar(work, '.', { [SC]: '1' }) }),
        update('api', { env: { ALFRED_CODE_WORKSPACE: '0' }, after: keep }),
        update('api', { after: (work: string) => ({ level: effectiveOf(work, 'api')[SC], versioning: varsOf(work, 'api').ALFRED_CODE_DOCS_VERSIONING }) }),
    ]);
    assert.ok(stepAt(r.steps, 1).ex > 0);
    assert.deepStrictEqual(Object.keys(stepAt(r.steps, 1).vars), [], 'a child under a valued root seeds no chained key and no versioning line');
    // At 0 the chain is empty: the child seeds its docs versioning as a standalone would (D3), and nothing else is added or removed.
    assert.deepStrictEqual(stepAt(r.steps, 3), { ...stepAt(r.steps, 1), vars: { ALFRED_CODE_DOCS_VERSIONING: 'git' } }, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 4).level, '1', 'switched back on, the root\'s value reaches the child - nothing seeded at 0 shadows it');
    assert.strictEqual(stepAt(r.steps, 4).versioning, undefined, 'the seed made at 0 leaves once the workspace answers again');
    assert.doesNotMatch(outAt(r.outs, 3), /workspace: from/);
});

test('the parent stays byte-identical across a child update (AC32)', POSIX_ONLY, () =>
{
    const parentOnly = (work: string) => treeHash(at(work), [at(work, 'api'), at(work, 'web')]);
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: parentOnly },
        update('api', { after: parentOnly }),
    ]);
    assert.strictEqual(stepAt(r.steps, 2), stepAt(r.steps, 1));
});

test('a child whose back-reference was deleted inherits nothing, writes nothing into the parent, and keeps its own parent line (AC18)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => edit(work, '.', (m) => wsLib.removeChild(m, 'api')) },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => readWorkspaceRecord(at(work)).text }),
        update('api', { after: (work: string) => ({ x: hasSkill(work, 'api', X), root: readWorkspaceRecord(at(work)).text, own: readWorkspaceValues(at(work, 'api')) }) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3).x, false, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 3).root, stepAt(r.steps, 2), 'the parent\'s workspace file was written');
    assert.strictEqual(present(stepAt(r.steps, 3).own, 'the child record').parent, '..');
    // the run converted the child's old file before the workspace pass read it, so the note names workspace.json
    assert.match(outAt(r.outs, 3), /!! workspace: parent \.\. in \.alfred\/workspace\.json ignored - \.\. does not list this folder as a child/);
});

test('a parent print-plan with a failure note, or with an unparseable settings.json, gives parentLines null', POSIX_ONLY, () =>
{
    const state = (work: string) => [hasSkill(work, 'api', X), effectiveOf(work, 'api')[SC]];
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { [SC]: '1' }); join(work, 'api'); } },
        { at: 'api', after: state },
        update('.', { args: ['--add', `skill ${X}`] }),
        planStep('good.json'),
        update('api', {
            before: (work: string) => { const p = json(path.join(work, 'good.json')); fs.writeFileSync(path.join(work, 'failed.json'), JSON.stringify({ ...p, failures: 1 })); },
            args: (work: string) => ['--parent-plan', path.join(work, 'failed.json')],
            after: (work: string) => { const s = state(work); fs.writeFileSync(path.join(at(work), '.claude', 'settings.json'), '{ garbage'); return s; },
        }),
        update('api', { after: state }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), [false, '1'], outAt(r.outs, 1));
    assert.deepStrictEqual(stepAt(r.steps, 4), [false, '1'], outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /!! workspace: the read-back of \.\. failed \([^)]*1 failure/);
    assert.deepStrictEqual(stepAt(r.steps, 5), [false, '1'], outAt(r.outs, 5));
    assert.match(outAt(r.outs, 5), /!! workspace: the read-back of \.\. failed \([^)]*settings\.json/);
});

// node's own folder can hold a global `claude` (an `npm i -g` beside node), which would answer the read-back: the run
// reaches node through a folder of its own, and a claude in the system folders skips the case.
const SYSTEM_BIN = ['/usr/bin', '/bin'];
const SYSTEM_CLAUDE = SYSTEM_BIN.some((dir) => fs.existsSync(path.join(dir, 'claude')));
test('a parent read-back with no claude on PATH is blind and gives parentLines null', { skip: POSIX_ONLY.skip || (SYSTEM_CLAUDE && 'a claude in /usr/bin or /bin would answer the read-back') }, (t) =>
{
    const nodeOnly = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-node-only-'));
    t.after(() => fs.rmSync(nodeOnly, { recursive: true, force: true }));
    fs.symlinkSync(process.execPath, path.join(nodeOnly, 'node'));
    const noClaude = { PATH: [nodeOnly, ...SYSTEM_BIN].join(path.delimiter) };
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        update('.', { args: ['--add', `skill ${X}`] }),
        { ...planStep('blind.json'), env: noClaude, after: (work: string) => present(json(path.join(work, 'blind.json')), 'blind.json').blind },
        update('api', { args: (work: string) => ['--parent-plan', path.join(work, 'blind.json')], after: (work: string) => hasSkill(work, 'api', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3), true, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 4), false, outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /!! workspace: the read-back of \.\. failed \([^)]*blind/);
});

test('a child whose own listing is blind adds and drops nothing and keeps its own-picks line byte for byte', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => lineOf(stampOf(work, 'api'), 'own-picks') },
        update('.', { args: ['--add', `skill ${X}`] }),
        { ...planStep('good.json'), after: (work: string) => fs.writeFileSync(path.join(work, 'plugins.json'), '[]') },
        update('api', { args: (work: string) => ['--parent-plan', path.join(work, 'good.json')], after: (work: string) => [hasSkill(work, 'api', X), lineOf(stampOf(work, 'api'), 'own-picks')] }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 4), [false, stepAt(r.steps, 1)], outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /!! workspace: this project's plugin listing could not be read - nothing inherited is added or dropped this run/);
});

test('a parent with an unknown workspace key still yields parentLines', POSIX_ONLY, () =>
{
    const r = scenario([
        // the file's text is the subject: an unknown key beside the known ones
        { at: '.', after: (work: string) => { join(work, 'api'); addKey(work, '.', 'frobnicate', 'the tree'); } },
        { at: 'api' },
        update('.', { args: ['--add', `skill ${X}`] }),
        { ...planStep('plan.json'), after: (work: string) => present(json(path.join(work, 'plan.json')), 'plan.json').failures },
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3), 0, outAt(r.outs, 3));
    assert.match(outAt(r.outs, 3), /!! workspace: \.alfred\/workspace\.json: unknown key 'frobnicate' kept/);
    assert.strictEqual(stepAt(r.steps, 4), true, outAt(r.outs, 4));
});

test('a parent none project handed --parent-plan gets nothing, and a plan whose root is another folder is refused', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'web'); edit(work, 'api', (m) => wsLib.setParent(m, 'none')); } },
        { at: 'api' },
        { at: 'web' },
        update('.', { args: ['--add', `skill ${X}`] }),
        planStep('root.json'),
        update('api', { args: (work: string) => ['--parent-plan', path.join(work, 'root.json')], after: (work: string) => hasSkill(work, 'api', X) }),
        { ...update('api', { args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'api.json')] }) },
        update('web', { args: (work: string) => ['--parent-plan', path.join(work, 'api.json')], after: (work: string) => hasSkill(work, 'web', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 5), false, outAt(r.outs, 5));
    assert.match(outAt(r.outs, 5), /!! workspace: --parent-plan ignored - this project is not a joined child/);
    assert.strictEqual(stepAt(r.steps, 7), false, outAt(r.outs, 7));
    assert.match(outAt(r.outs, 7), /!! workspace: the read-back of \.\. failed \(the plan is from /);
});

test('an older custom root at the workspace root is carried to .alfred with its workspace file, and the child\'s chain still finds the root', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => void plantOlderRoot(at(work), '.ws-data') },
        update('.', { after: (work: string): [Record<string, unknown> | null, boolean] => [readWorkspaceValues(at(work)), fs.existsSync(path.join(at(work), '.ws-data'))] }),
        update('.', { args: ['--add', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
    ]);
    assert.deepStrictEqual(present(stepAt(r.steps, 2)[0], 'the root record').children, ['api'], outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2)[1], false, 'the emptied older root is gone');
    assert.strictEqual(stepAt(r.steps, 4), true, outAt(r.outs, 4));
});

test('a joined child whose older custom root is carried to .alfred while it adds an own pick keeps its chain and records the pick', POSIX_ONLY, () =>
{
    // The move runs before the workspace read: a read at .alfred ahead of it found no chain, carried the own lines
    // unchanged, and the pick was dropped by the next update's delta (the final review, finding 2).
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => void plantOlderRoot(at(work, 'api'), '.kid-data') },
        update('api', { args: ['--add', `skill ${X}`], after: (work: string) => ({
            own: lineOf(stampOf(work, 'api'), 'own-picks'), file: readWorkspaceValues(at(work, 'api')), old: fs.existsSync(path.join(at(work, 'api'), '.kid-data')),
        }) }),
        update('api', { after: (work: string) => ({ x: hasSkill(work, 'api', X), js: hasSkill(work, 'api', 'javascript') }) }),
    ]);
    assert.strictEqual((stepAt(r.steps, 2).file || {}).parent, '..', outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2).old, false, outAt(r.outs, 2));
    assert.match(stepAt(r.steps, 2).own || '', new RegExp(`skill/${X}`), outAt(r.outs, 2));
    assert.deepStrictEqual(stepAt(r.steps, 3), { x: true, js: true }, outAt(r.outs, 3));
});

test('a child\'s --drop of an item its parent holds writes the ignore line, so the next update keeps it out; an --add lifts it (validate, a hand-run update)', POSIX_ONLY, () =>
{
    const ignored = (values: Record<string, unknown> | null): string[] =>
    {
        const ignore = values?.['ignore'];
        const skill = typeof ignore === 'object' && ignore !== null && 'skill' in ignore ? ignore.skill : undefined;
        return Array.isArray(skill) ? skill : [];
    };
    const wsFile = (work: string) => readWorkspaceValues(at(work, 'api'));
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n` },
        update('api', { args: ['--drop', 'skill javascript'], after: (work: string) => ({ file: wsFile(work), js: hasSkill(work, 'api', 'javascript') }) }),
        update('api', { after: (work: string) => hasSkill(work, 'api', 'javascript') }),
        update('api', { args: ['--print-plan', '--add', 'skill javascript'], after: (work: string) => wsFile(work) }),
        update('api', { args: ['--add', 'skill javascript'], after: (work: string) => ({ file: wsFile(work), js: hasSkill(work, 'api', 'javascript'), own: lineOf(stampOf(work, 'api'), 'own-picks') }) }),
    ]);
    assert.ok(ignored(stepAt(r.steps, 2).file).includes('javascript'), outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2).js, false);
    assert.strictEqual(stepAt(r.steps, 3), false, `the next update brought it back:\n${outAt(r.outs, 3)}`);
    assert.ok(ignored(stepAt(r.steps, 4)).includes('javascript'), 'a print-plan writes nothing');
    assert.ok(!ignored(stepAt(r.steps, 5).file).includes('javascript'), outAt(r.outs, 5));
    assert.strictEqual(stepAt(r.steps, 5).js, true);
    assert.doesNotMatch(stepAt(r.steps, 5).own || '', /skill\/javascript/, 'taken from the parent again, not an own pick');
});

test('a child install with --parent-plan takes the parent\'s set even when its selection left a row out, and never an ignored one', POSIX_ONLY, () =>
{
    // init-child.md keeps every from-root row in raw.json; the installer no longer relies on the model doing so.
    const r = scenario([
        { at: '.', sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => { join(work, 'api'); edit(work, 'api', (m) => wsLib.addIgnore(m, 'skill', X)); } },
        planStep('root.json'),
        { at: 'api', sel: `skill ${OWN}\n`, args: (work: string) => ['--parent-plan', path.join(work, 'root.json')], after: (work: string) => ({
            js: hasSkill(work, 'api', 'javascript'), x: hasSkill(work, 'api', X), own: lineOf(stampOf(work, 'api'), 'own-picks'),
        }) },
    ]);
    assert.deepStrictEqual([stepAt(r.steps, 2).js, stepAt(r.steps, 2).x], [true, false], outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2).own, `skill/${OWN}`);
});

test('a D5 decline, a managed-account row and the own lines survive an update', POSIX_ONLY, () =>
{
    const ROW = `settings.json:${stampLib.ACCOUNT_KEYS[0]}=${'a'.repeat(64)}`;
    const lines = (rel: string) => (work: string) => ['instructions-both', 'managed-account', 'own-picks'].map((k) => lineOf(stampOf(work, rel), k));
    const stampFile = (work: string, rel: string) => path.join(at(work, rel), '.claude', 'alfred-code.stamp');
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => { stampLib.markLine(stampFile(work, 'api'), 'instructions-both', 'declined'); return lines('api')(work); } },
        { at: 'web', after: (work: string) => { stampLib.markLine(stampFile(work, 'web'), 'managed-account', ROW); return lines('web')(work); } },
        update('api', { after: lines('api') }),
        update('web', { after: lines('web') }),
    ]);
    assert.strictEqual(stepAt(r.steps, 1)[0], 'declined');
    assert.strictEqual(stepAt(r.steps, 2)[1], ROW);
    assert.deepStrictEqual(stepAt(r.steps, 3), stepAt(r.steps, 1), outAt(r.outs, 3));
    assert.deepStrictEqual(stepAt(r.steps, 4), stepAt(r.steps, 2), outAt(r.outs, 4));
});

test('a project-scope child whose settings.local.json the excludes create, with git not ignoring it, gets the !! settings.local.json line once (AC7, AC27)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => excludesOf(work, 'api').length },
    ]);
    assert.ok(stepAt(r.steps, 1) > 0, outAt(r.outs, 1));
    assert.strictEqual((outAt(r.outs, 1).match(/!! settings\.local\.json: created for this machine's own values - git does not ignore it here/g) || []).length, 1, outAt(r.outs, 1));
});

test('a child-only update\'s yes (--add) for an item the parent lacks lands in own-picks and survives a root cascade that declined it (AC14)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        update('api', { args: ['--add', `skill ${X}`], after: (work: string) => lineOf(stampOf(work, 'api'), 'own-picks') }),
        update('.'),
        update('api', { after: (work: string) => [hasSkill(work, 'api', X), lineOf(stampOf(work, 'api'), 'own-picks')] }),
    ]);
    assert.strictEqual(stepAt(r.steps, 2), `skill/${X}`, outAt(r.outs, 2));
    assert.deepStrictEqual(stepAt(r.steps, 4), [true, `skill/${X}`], outAt(r.outs, 4));
});

test('a nested project with parent none still gets the root\'s excludes, and a child also gets an unlinked stamped intermediate folder\'s excludes (AC27)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { edit(work, 'web', (m) => wsLib.setParent(m, 'none')); join(work, 'api/tool'); plantGen(work, '.'); } },
        { at: 'web', after: (work: string) => ({ want: ruleGlobs(work, '.'), got: excludesOf(work, 'web') }) },
        { at: 'api', after: (work: string) => plantGen(work, 'api', 'alfred-architecture') },
        { at: 'api/tool', after: (work: string) => ({ want: [...ruleGlobs(work, '.'), ...ruleGlobs(work, 'api')], got: excludesOf(work, 'api/tool') }) },
    ]);
    for (const i of [1, 3] as const)
    {
        assert.ok(stepAt(r.steps, i).want.length > 0);
        for (const g of stepAt(r.steps, i).want) assert.ok(stepAt(r.steps, i).got.includes(g), `run ${i}: no exclude for ${g}\n${outAt(r.outs, i)}`);
    }
});
