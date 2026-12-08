// The default selection (default-selection/): an install with no --selection picks what init would recommend - the
// `always` baseline plus the stacks the project's files show - and `--all` is the old whole-library install. A project that
// already holds an install is refreshed as it is, so an update never drops a skill the user had.
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPicks, selectionText } from './default-selection/apply.mts';
import { parseArgs } from './install/args.mts';
import { skipWithout, releaseExport, updateInstalled, POSIX_ONLY } from './seed-sandbox.mts';
import path from 'node:path';
import { OLD_TAGS, TS_PROJECT, agentsOf, cleanup, expected, graph, manifest, recs, run, sandbox, skillsOf, snapshot } from './default-selection-sandbox.mts';

test('claude-hud follows the alfred-mods condition of recs-conditions', () =>
{
    const off = defaultPicks(recs, [], ['alfred-mods@envoydev'], null);
    const on = defaultPicks(recs, [], [], null);
    assert.ok(!selectionText(off.picks).includes('plugin claude-hud'));
    assert.deepEqual(off.leftOut, ['claude-hud']);
    assert.ok(selectionText(on.picks).includes('plugin claude-hud'));
});

test('the evidence rows scan-evidence found join the picks, once, beside what the baseline and the stacks hold', () =>
{
    const found = { skills: { npm: 'package-lock.json present', 'ts-js-testing': 'x' }, plugins: { 'typescript-lsp': 'y' } };
    const picked = defaultPicks(recs, ['typescript'], [], found);
    assert.deepEqual(picked.evidence, ['npm'], 'a name a stack already seeds is no evidence add');
    assert.equal(picked.picks.skills?.filter((name) => name === 'npm').length, 1);
    assert.deepEqual(defaultPicks(recs, [], [], null).evidence, []);
});

test('a stack key the data lacks adds nothing and is not named', () =>
{
    assert.deepEqual(defaultPicks(recs, ['no-such-stack'], [], null).stacks, []);
});

test('--all is a flag of its own and goes with neither --selection nor --installed-only', () =>
{
    assert.equal(parseArgs(['install', '--all']).all, true);
    assert.equal(parseArgs(['install']).all, false);
    assert.throws(() => parseArgs(['install', '--all', '--selection', 'x.txt']), /--all/);
    assert.throws(() => parseArgs(['update', '--all', '--installed-only']), /--all/);
});

test('a fresh install with no selection in a TypeScript project gets the TypeScript set', POSIX_ONLY, () =>
{
    const box = sandbox(TS_PROJECT);
    try
    {
        const out = run(box, ['install', '--scope', 'project']);
        const want = expected(['typescript']);
        assert.deepEqual(skillsOf(box.repo), [...want.skills].sort());
        assert.ok(skillsOf(box.repo).length < manifest.skills.length);
        assert.ok(skillsOf(box.repo).includes('typescript'));
        assert.ok(!skillsOf(box.repo).includes('dotnet'));
        assert.ok(!out.includes('selection: required'), 'the default is closed already, so the install closes nothing');
        assert.match(out, new RegExp(`selection: always \\+ typescript \\(${want.skills.length} skills, ${want.agents.length} agents\\) - --all installs the whole library`));
    }
    finally { cleanup(box); }
});

test('the same install with --all gets the whole library', POSIX_ONLY, () =>
{
    const box = sandbox(TS_PROJECT);
    try
    {
        const out = run(box, ['install', '--scope', 'project', '--all']);
        assert.equal(skillsOf(box.repo).length, manifest.skills.length);
        assert.equal(agentsOf(box.repo).length, manifest.agents.length);
        assert.ok(!/^==> selection: always/m.test(out), 'the whole-library install says nothing of a default');
    }
    finally { cleanup(box); }
});

test('a project with no detected stack gets the baseline alone', POSIX_ONLY, () =>
{
    const box = sandbox({ 'README.md': '# demo\n' });
    try
    {
        const out = run(box, ['install', '--scope', 'project']);
        const want = expected([]);
        assert.deepEqual(skillsOf(box.repo), [...want.skills].sort());
        assert.match(out, /selection: always \(\d+ skills, \d+ agents\) - --all installs the whole library/);
    }
    finally { cleanup(box); }
});

test('a garbage package.json does not crash the detection and adds no stack', POSIX_ONLY, () =>
{
    const box = sandbox({ 'package.json': '{ not json at all', 'README.md': '# demo\n' });
    try
    {
        run(box, ['install', '--scope', 'project']);
        assert.deepEqual(skillsOf(box.repo), [...expected([]).skills].sort());
    }
    finally { cleanup(box); }
});

test('a project folder with no file at all gets the baseline alone', POSIX_ONLY, () =>
{
    const box = sandbox({});
    try
    {
        run(box, ['install', '--scope', 'project']);
        assert.deepEqual(skillsOf(box.repo), [...expected([]).skills].sort());
    }
    finally { cleanup(box); }
});

test('a re-run of the same install changes nothing', POSIX_ONLY, () =>
{
    const box = sandbox(TS_PROJECT);
    try
    {
        run(box, ['install', '--scope', 'project']);
        const before = snapshot(box.repo);
        const out = run(box, ['install', '--scope', 'project']);
        assert.deepEqual([...snapshot(box.repo)], [...before]);
        assert.match(out, /selection: kept/);
    }
    finally { cleanup(box); }
});

for (const tag of OLD_TAGS)
{
    test(`an update over a no-selection install of ${tag} keeps every skill it had`, skipWithout(tag), () =>
    {
        const old = releaseExport(tag) as string;
        const box = sandbox(TS_PROJECT);
        try
        {
            run(box, ['install', '--scope', 'project'], { seed: path.join(old, 'scripts', 'install', 'alfred-code.js'), source: old });
            const held = skillsOf(box.repo);
            assert.ok(held.length > expected(['typescript']).skills.length, 'the old install holds the whole library');
            updateInstalled(box.repo);
            const after = skillsOf(box.repo);
            assert.deepEqual(held.filter((name) => !after.includes(name)), [], 'no skill is dropped');
            assert.ok(after.length >= held.length);
            const again = run(box, ['install', '--scope', 'project']);
            assert.match(again, /selection: kept/);
            assert.deepEqual(held.filter((name) => !skillsOf(box.repo).includes(name)), [], 'a plain install over it drops nothing either');
        }
        finally { cleanup(box); }
    });
}
