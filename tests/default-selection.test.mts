// The default selection (default-selection/): an install with no --selection picks what init would recommend - the
// `always` baseline plus the stacks the project's files show - and `--all` is the old whole-library install. A project that
// already holds an install is refreshed as it is, so an update never drops a skill the user had.
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPicks, selectionText } from '../scripts/default-selection/apply.mts';
import { parseArgs } from '../scripts/install/args.mts';
import { loadManifest } from '../scripts/install/manifest.mts';
import { skipWithout, releaseExport, updateInstalled } from '../scripts/seed-sandbox.mts';
import path from 'node:path';
import { OLD_TAGS, TS_PROJECT, agentsOf, cleanup, expected, graph, manifest, recs, run, sandbox, skillsOf, snapshot } from '../scripts/default-selection-sandbox.mts';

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

// M4 (review-h4): uninstall removes what the stamp records, so an --all beside it did nothing and said nothing.
test('--all is refused beside uninstall, and an update or install still takes it', () =>
{
    assert.throws(() => parseArgs(['uninstall', '--all']), /--all .*uninstall/);
    assert.equal(parseArgs(['update', '--all']).all, true);
});

test('a fresh install with no selection in a TypeScript project gets the TypeScript set', () =>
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

test('the same install with --all gets the whole library', () =>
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

test('a project with no detected stack gets the baseline alone', () =>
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

test('a garbage package.json does not crash the detection and adds no stack', () =>
{
    const box = sandbox({ 'package.json': '{ not json at all', 'README.md': '# demo\n' });
    try
    {
        run(box, ['install', '--scope', 'project']);
        assert.deepEqual(skillsOf(box.repo), [...expected([]).skills].sort());
    }
    finally { cleanup(box); }
});

test('a project folder with no file at all gets the baseline alone', () =>
{
    const box = sandbox({});
    try
    {
        run(box, ['install', '--scope', 'project']);
        assert.deepEqual(skillsOf(box.repo), [...expected([]).skills].sort());
    }
    finally { cleanup(box); }
});

test('a re-run of the same install changes nothing', () =>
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
            // a renamed skill is held under the name it has now: the three quality loops are one
            const { renamed } = loadManifest(path.resolve(import.meta.dirname, '..'));
            const kept = [...new Set(held.map((name) => renamed.skills[name] ?? name))];
            assert.deepEqual(kept.filter((name) => !after.includes(name)), [], 'no skill is dropped');
            assert.ok(after.length >= kept.length);
            const again = run(box, ['install', '--scope', 'project']);
            assert.match(again, /selection: kept/);
            assert.deepEqual(kept.filter((name) => !skillsOf(box.repo).includes(name)), [], 'a plain install over it drops nothing either');
        }
        finally { cleanup(box); }
    });
}

// M5 (review-h4): a root's default selection read every file below it, so a project installed in a subfolder gave the
// root its stacks. The stamped folders below are their own projects and are left out of the root's scan.
test('a root default selection leaves out a project installed below it', async () =>
{
    const fs = await import('node:fs');
    const os = await import('node:os');
    const { projectDefaultSelection } = await import('../scripts/default-selection/effects.mts');
    const repo = path.resolve(import.meta.dirname, '..');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-m5-'));
    try
    {
        fs.writeFileSync(path.join(root, 'README.md'), '# root\n');
        const child = path.join(root, 'svc');
        fs.mkdirSync(child);
        fs.writeFileSync(path.join(child, 'svc.csproj'), '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>\n');
        fs.writeFileSync(path.join(child, 'Program.cs'), 'var app = WebApplication.CreateBuilder(args).Build();\napp.Run();\n');
        const env = { CLAUDE_CONFIG_DIR: path.join(root, 'account'), HOME: path.join(root, 'home') };
        const before = projectDefaultSelection({ sourceDir: repo, projectRoot: root, env });
        assert.ok(before && before.stacks.length > 0, 'the fixture child is detected while it holds no install');
        fs.mkdirSync(path.join(child, '.claude'));
        fs.writeFileSync(path.join(child, '.claude', 'alfred-code.stamp'), 'source: x\n');
        const after = projectDefaultSelection({ sourceDir: repo, projectRoot: root, env });
        assert.deepEqual(after?.stacks, [], 'the installed child is its own project');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// review-h4 M1: the fallback no case reached - a snapshot whose recommendations cannot be read gives no default, and the
// installer then installs the whole library with NO_RECOMMENDATIONS_LINE.
test('a snapshot with no readable recommendations gives no default selection', async () =>
{
    const fs = await import('node:fs');
    const os = await import('node:os');
    const { projectDefaultSelection } = await import('../scripts/default-selection/effects.mts');
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-norecs-'));
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-norecs-p-'));
    try
    {
        const env = { CLAUDE_CONFIG_DIR: path.join(project, 'account'), HOME: path.join(project, 'home') };
        assert.equal(projectDefaultSelection({ sourceDir: source, projectRoot: project, env }), null, 'no meta folder');
        fs.mkdirSync(path.join(source, 'meta'));
        fs.writeFileSync(path.join(source, 'meta', 'recommendations.json'), '{ not json');
        assert.equal(projectDefaultSelection({ sourceDir: source, projectRoot: project, env }), null, 'garbage JSON');
        fs.writeFileSync(path.join(source, 'meta', 'recommendations.json'), '[1, 2]');
        assert.equal(projectDefaultSelection({ sourceDir: source, projectRoot: project, env }), null, 'an array, not an object');
    }
    finally { fs.rmSync(source, { recursive: true, force: true }); fs.rmSync(project, { recursive: true, force: true }); }
});
