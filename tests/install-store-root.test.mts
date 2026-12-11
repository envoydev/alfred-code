// install-store suite, part 'root' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cleanExport } from '../scripts/clean-export.mts';
import * as stamp from '../scripts/install/stamp-command.mts';
import * as workspace from '../scripts/install/workspace.mts';
import { seedRun, POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { putWorkspace, readWorkspaceValues } from './workspace-fixture.mts';
import { stampOf, store, claude, lstat, tree, lineOf, lineIn, bare, child } from './install-store-fixture.mts';

// Workspace stage 3, Task 3: what a root holds for its joined members (memberPicks, the `member-picks:` line, the seats).
const member = (repo: string, rel: string, picks: string, route = 'plugin'): void =>
{
    fs.mkdirSync(path.join(repo, rel, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, rel, '.claude', 'alfred-code.stamp'), `seats-route: ${route}\nown-picks: ${picks}\n`);
    putWorkspace(path.join(repo, rel), { parent: '..' });
    putWorkspace(repo, { children: [rel] });
};
const ROOT_ONLY = 'skill markdown-style\n';
// A member joins only a stamped root, so each test installs the root first and adds the member after that run.
test('root: a member\'s own skill is held in the root\'s store and on member-picks, never on picked-skills or the plan', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only'], ['--installed-only', '--print-plan']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            return { stamp: fs.readFileSync(stampOf(repo), 'utf8'), store: fs.existsSync(store(repo, 'skills', 'csharp/SKILL.md')), link: lstat(claude(repo, 'skills', 'csharp')) };
        },
    });
    const text = stepAt(steps, 1).stamp;
    assert.ok(stepAt(steps, 1).store && stepAt(steps, 1).link?.isSymbolicLink(), outAt(outs, 1));
    assert.strictEqual(lineOf(text, 'member-picks'), 'skill/csharp');
    assert.match(lineIn(text, 'library-skills'), /(^|,)csharp=/);
    assert.doesNotMatch(lineIn(text, 'picked-skills'), /(^|,)csharp(,|$)/);
    assert.match(outAt(outs, 1), /kept for members below: csharp/);
    assert.strictEqual(bare(stepAt(steps, 2).stamp), bare(text), 'an --installed-only update writes the same stamp');
    assert.doesNotMatch(present(outAt(outs, 3).split('\n').find((l) => l.startsWith('plan skills:')), 'the plan skills line'), /\bcsharp\b/);
});
test('root: a member that drops its pick drops the item; a root that picks it itself takes it off member-picks', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only'], ['--installed-only', '--add', 'skill devops']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            if (i === 1) fs.writeFileSync(path.join(repo, 'api', '.claude', 'alfred-code.stamp'), 'seats-route: plugin\nown-picks: skill/devops\n');
            return { stamp: fs.readFileSync(stampOf(repo), 'utf8'), csharp: fs.existsSync(store(repo, 'skills', 'csharp')), devops: fs.existsSync(store(repo, 'skills', 'devops')) };
        },
    });
    assert.ok(!stepAt(steps, 2).csharp && stepAt(steps, 2).devops, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'member-picks'), 'skill/devops');
    assert.ok(stepAt(steps, 3).devops);
    assert.strictEqual(lineOf(stepAt(steps, 3).stamp, 'member-picks'), null);
    assert.match(lineIn(stepAt(steps, 3).stamp, 'picked-skills'), /(^|,)devops(,|$)/);
});
test('root: a seat a member picked is held in the root\'s store and linked; a deny row for it, hand-written or not, goes', POSIX_ONLY, () =>
{
    const rows = (repo: string): string[] => ((JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')).permissions || {}).deny || []).filter((r: string) => /^Agent\(/.test(r));
    const ROW = 'Agent(alfred-code:evidence-gatherer)';
    const { outs, steps } = seedRun(['install', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'agent/evidence-gatherer');
            if (i === 1) { const f = path.join(repo, '.claude', 'settings.local.json'); const d = JSON.parse(fs.readFileSync(f, 'utf8')); d.permissions = { ...d.permissions, deny: [...(d.permissions?.deny || []), ROW] }; fs.writeFileSync(f, JSON.stringify(d, null, 2)); }
            return { rows: rows(repo), held: fs.existsSync(store(repo, 'agents', 'evidence-gatherer/evidence-gatherer.md')), line: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'member-picks') };
        },
    });
    assert.deepStrictEqual(stepAt(steps, 0).rows, [], 'no seat is denied');
    assert.strictEqual(stepAt(steps, 1).held, true, outAt(outs, 1));
    assert.strictEqual(stepAt(steps, 1).line, 'agent/evidence-gatherer');
    assert.match(outAt(outs, 1), /kept for members below: evidence-gatherer/);
    assert.deepStrictEqual(stepAt(steps, 2).rows, [], 'the row put back by hand names a shipped seat: the update takes it out');
    assert.match(outAt(outs, 2), /settings\.local\.json: agent deny rows removed .*evidence-gatherer/);
});
test('root: a root whose .claude/skills git sees holds no member-only skill and says so', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], ROOT_ONLY, {
        args: [[], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            return { csharp: fs.existsSync(claude(repo, 'skills', 'csharp')), line: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'member-picks') };
        },
    });
    assert.match(outAt(outs, 1), /member pick skills\/csharp not held: \.claude\/skills is not ignored here/);
    assert.strictEqual(stepAt(steps, 1).csharp, false);
    assert.strictEqual(stepAt(steps, 1).line, null);
});
test('root: a run that finds the root locked keeps its member-picks line and names the lock', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            if (i === 1) fs.writeFileSync(path.join(repo, '.alfred', 'workspace.lock'), String(process.pid));
            return { line: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'member-picks'), csharp: fs.existsSync(store(repo, 'skills', 'csharp')) };
        },
    });
    assert.match(outAt(outs, 2), /!! workspace: the store is locked - member picks are read at the next run/);
    assert.strictEqual(stepAt(steps, 2).line, 'skill/csharp', outAt(outs, 2));
    assert.ok(stepAt(steps, 2).csharp);
});
// The keep (workspace-child-stacks, Task 5): what the root dropped that a set-aside child still uses.
const KEEP_SEL = `${ROOT_ONLY}skill csharp\n`;
const setAside = (repo: string, keptFor?: Record<string, string[]>, rel = 'api'): void => { member(repo, rel, ''); putWorkspace(repo, { children: [rel], includeAsked: [rel], ...(keptFor === undefined ? {} : { keptFor }) }); };
// The workspace record a step read: a failure where the project holds none.
const recordIn = (state: { record: Record<string, unknown> | null }): Record<string, unknown> => present(state.record, 'the workspace record');
const keepState = (repo: string) => ({ stamp: fs.readFileSync(stampOf(repo), 'utf8'), store: fs.existsSync(store(repo, 'skills', 'csharp/SKILL.md')), link: lstat(claude(repo, 'skills', 'csharp')), record: readWorkspaceValues(repo) });
test('root: a kept skill for a set-aside member stays in the store and on member-picks, never on picked-skills or the root\'s links', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp']],
        each: (repo, i) =>
        {
            if (i === 0) { assert.ok(lstat(claude(repo, 'skills', 'csharp')), 'the root links csharp as its own pick'); setAside(repo, { api: ['skill csharp', 'plugin typescript-lsp'] }); }
            return keepState(repo);
        },
    });
    const got = stepAt(steps, 1);
    assert.ok(got.store, outAt(outs, 1));
    assert.strictEqual(got.link, null, 'the root\'s own link to a kept-only skill goes');
    assert.strictEqual(lineOf(got.stamp, 'member-picks'), 'skill/csharp');
    assert.strictEqual(lineOf(got.stamp, 'kept-only'), 'skill/csharp');
    assert.match(lineIn(got.stamp, 'library-skills'), /(^|,)csharp=/);
    assert.doesNotMatch(lineIn(got.stamp, 'picked-skills'), /(^|,)csharp(,|$)/);
    assert.match(outAt(outs, 1), /kept for members below: csharp/);
    assert.doesNotMatch(outAt(outs, 1), /TypeError/);
    assert.deepStrictEqual(recordIn(got).keptFor, { api: ['skill csharp', 'plugin typescript-lsp'] }, 'the record is unchanged');
});
test('root: a renamed kept skill is held under its new name and written back; a retired one is dropped and named', POSIX_ONLY, () =>
{
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-source-'));
    try
    {
        cleanExport(path.join(import.meta.dirname, '..'), source);
        const file = path.join(source, 'meta', 'stack-manifest.json');
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
        manifest.renamed.skills = { ...manifest.renamed.skills, 'csharp-old': 'csharp' };
        manifest.retired.skills = [...manifest.retired.skills, 'csharp-gone'];
        fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
        const { outs, steps } = seedRun(['install', 'update'], ROOT_ONLY, {
            source, args: [['--scope', 'local'], ['--installed-only']],
            each: (repo, i) =>
            {
                if (i === 0) setAside(repo, { api: ['skill csharp-old', 'skill csharp-gone'] });
                return keepState(repo);
            },
        });
        const got = stepAt(steps, 1);
        assert.ok(got.store, outAt(outs, 1));
        assert.strictEqual(lineOf(got.stamp, 'member-picks'), 'skill/csharp');
        assert.match(outAt(outs, 1), /kept line skill csharp-old read as skill csharp/);
        assert.match(outAt(outs, 1), /kept line skill csharp-gone dropped: retired/);
        assert.deepStrictEqual(recordIn(got).keptFor, { api: ['skill csharp'] }, 'the record holds the new name and no retired line');
    }
    finally { fs.rmSync(source, { recursive: true, force: true }); }
});
test('root: a kept skill of a middle root is held at the top, and the top has no link to it', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                member(repo, 'mid', '');
                const mid = path.join(repo, 'mid');
                fs.mkdirSync(path.join(mid, 'tool', '.claude'), { recursive: true });
                fs.writeFileSync(path.join(mid, 'tool', '.claude', 'alfred-code.stamp'), 'own-picks: \n');
                putWorkspace(path.join(mid, 'tool'), { parent: '..' });
                putWorkspace(mid, { parent: '..', children: ['tool'], includeAsked: ['tool'], keptFor: { tool: ['skill csharp'] } });
            }
            return keepState(repo);
        },
    });
    const got = stepAt(steps, 1);
    assert.ok(got.store, outAt(outs, 1));
    assert.strictEqual(got.link, null);
    assert.strictEqual(lineOf(got.stamp, 'member-picks'), 'skill/csharp');
    assert.strictEqual(lineOf(got.stamp, 'kept-only'), 'skill/csharp');
});
test('root: a keep is held when the workspace lock is refused, and a line the child ignores is dropped on the next run', POSIX_ONLY, () =>
{
    const lock = (repo: string) => path.join(repo, '.alfred', 'workspace.lock');
    const { outs, steps } = seedRun(['install', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) { setAside(repo, { api: ['skill csharp'] }); fs.writeFileSync(lock(repo), String(process.pid)); }
            if (i === 1) { fs.rmSync(lock(repo), { force: true }); putWorkspace(path.join(repo, 'api'), { parent: '..', ignore: { skill: ['csharp'] } }); }
            return keepState(repo);
        },
    });
    assert.match(outAt(outs, 1), /!! workspace: the store is locked/);
    assert.ok(stepAt(steps, 1).store, outAt(outs, 1));
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), 'skill/csharp');
    assert.ok(!stepAt(steps, 2).store, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'kept-only'), null);
    assert.strictEqual(recordIn(stepAt(steps, 2)).keptFor, undefined, 'the ignored line left the record');
});
test('root: a drop with no --keep call is kept for each set-aside child by the backstop and written to the record', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp'], ['--installed-only']],
        each: (repo, i) => { if (i === 0) setAside(repo, undefined); return keepState(repo); },
    });
    const got = stepAt(steps, 1);
    assert.ok(got.store, outAt(outs, 1));
    assert.deepStrictEqual(recordIn(got).keptFor, { api: ['skill csharp'] }, outAt(outs, 1));
    assert.strictEqual(lineOf(got.stamp, 'kept-only'), 'skill/csharp');
    assert.strictEqual(got.link, null);
    assert.deepStrictEqual(stepAt(steps, 2).record, got.record, 'the next update keeps the line');
    assert.strictEqual(bare(stepAt(steps, 2).stamp), bare(got.stamp), 'and changes nothing');
    assert.ok(stepAt(steps, 2).store && stepAt(steps, 2).link === null);
});
test('root: a backstop line whose write-back the lock refused is kept again and written by the next run', POSIX_ONLY, () =>
{
    const lock = (repo: string) => path.join(repo, '.alfred', 'workspace.lock');
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) { setAside(repo, undefined); fs.writeFileSync(lock(repo), String(process.pid)); }
            if (i === 1) fs.rmSync(lock(repo), { force: true });
            return keepState(repo);
        },
    });
    assert.match(outAt(outs, 1), /!! workspace: the kept lines of \. were not written \(locked\)/);
    assert.ok(stepAt(steps, 1).store, outAt(outs, 1));
    assert.strictEqual(recordIn(stepAt(steps, 1)).keptFor, undefined, 'the refused write left the record without the line');
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), 'skill/csharp');
    assert.ok(stepAt(steps, 2).store, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'kept-only'), 'skill/csharp');
    assert.deepStrictEqual(recordIn(stepAt(steps, 2)).keptFor, { api: ['skill csharp'] }, 'the next run wrote it');
});
test('root: the backstop keeps nothing for a child that ignores the dropped pick, and nothing for an included one', POSIX_ONLY, () =>
{
    const ignoring = seedRun(['install', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp']],
        each: (repo, i) => { if (i === 0) { setAside(repo, undefined); putWorkspace(path.join(repo, 'api'), { parent: '..', ignore: { skill: ['csharp'] } }); } return keepState(repo); },
    });
    assert.ok(!stepAt(ignoring.steps, 1).store, outAt(ignoring.outs, 1));
    assert.strictEqual(recordIn(stepAt(ignoring.steps, 1)).keptFor, undefined);
    const included = seedRun(['install', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp']],
        each: (repo, i) => { if (i === 0) member(repo, 'api', ''); return keepState(repo); },
    });
    assert.ok(!stepAt(included.steps, 1).store, outAt(included.outs, 1));
    assert.strictEqual(recordIn(stepAt(included.steps, 1)).keptFor, undefined);
});
test('root: an update that drops nothing keeps nothing for a set-aside child and writes no record, and a second update changes nothing', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) => { if (i === 0) setAside(repo, undefined); return { ...keepState(repo), tree: tree(repo), file: fs.readFileSync(path.join(repo, '.alfred', 'workspace.json'), 'utf8') }; },
    });
    assert.strictEqual(recordIn(stepAt(steps, 1)).keptFor, undefined, outAt(outs, 1));
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), null);
    assert.ok(stepAt(steps, 1).link, 'the root still links its own pick');
    assert.strictEqual(stepAt(steps, 2).file, stepAt(steps, 1).file);
    assert.deepStrictEqual(stepAt(steps, 2).tree, stepAt(steps, 1).tree);
    assert.strictEqual(bare(stepAt(steps, 2).stamp), bare(stepAt(steps, 1).stamp));
});
test('root: a run with the workspace switched off keeps what it kept for a set-aside child', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        env: [{}, {}, { ALFRED_CODE_WORKSPACE: '0' }],
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp'], ['--installed-only']],
        each: (repo, i) => { if (i === 0) setAside(repo, undefined); return keepState(repo); },
    });
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), 'skill/csharp', outAt(outs, 1));
    assert.ok(stepAt(steps, 2).store, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'kept-only'), 'skill/csharp');
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'member-picks'), 'skill/csharp');
    assert.strictEqual(stepAt(steps, 2).link, null);
});
