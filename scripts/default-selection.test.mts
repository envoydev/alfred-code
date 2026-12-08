// The default selection (default-selection/): an install with no --selection picks what init would recommend - the
// `always` baseline plus the stacks the project's files show - and `--all` is the old whole-library install. A project that
// already holds an install is refreshed as it is, so an update never drops a skill the user had.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { defaultSelection } from './default-selection/apply.mts';
import { detectStacks } from './default-selection/detect.mts';
import type { ProjectFacts } from './default-selection/types.mts';
import { parseArgs } from './install/args.mts';
import { computeClosure } from './stack-select-command.mts';
import type { Graph, Picks } from './stack-select-command.mts';
import { layStubs, scrubStackEnv, skipWithout, releaseExport, updateInstalled, POSIX_ONLY } from './seed-sandbox.mts';

const ROOT = path.join(import.meta.dirname, '..');
const SEED = path.join(ROOT, 'scripts', 'install', 'alfred-code.js');
const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8')) as { always: Picks; stacks: Record<string, Picks> };
const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-graph.json'), 'utf8')) as Graph;
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8')) as { skills: string[]; agents: string[] };
const OLD_TAGS = ['v3.21.1', 'v3.22.0'];
const SKIPPED = /(^|\/)(state|statistics)(\/|$)|\.stamp$|\.lock$/;

const TSCONFIG = '{ "compilerOptions": { "strict": true } }\n';
const TS_PROJECT = { 'package.json': '{ "name": "demo" }\n', 'tsconfig.json': TSCONFIG, 'src/index.ts': 'export const answer = 42;\n' };

const facts = (over: Partial<ProjectFacts>): ProjectFacts => ({ files: [], csprojs: [], manifests: [], packageJsons: [], ...over });
const csproj = (sdk: string, body = ''): { rel: string; text: string } => ({ rel: 'src/App/App.csproj', text: `<Project Sdk="${sdk}">\n<PropertyGroup>${body}</PropertyGroup>\n</Project>\n` });

// What init's walk would keep for the baseline and the given stacks, closed over the graph: the expected set of a default install.
function expected(stacks: string[]): { skills: string[]; agents: string[] }
{
    const raw: Picks = {};
    for (const layer of ['skills', 'agents', 'rules', 'plugins', 'hooks'] as const)
        raw[layer] = [...new Set([recs.always[layer] ?? [], ...stacks.map((s) => recs.stacks[s]?.[layer] ?? [])].flat())];
    const closure = computeClosure(graph, raw);
    return { skills: closure.skills, agents: closure.agents };
}

interface Sandbox { work: string; repo: string; env: NodeJS.ProcessEnv }

function sandbox(files: Record<string, string>): Sandbox
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'default-selection-'));
    const repo = path.join(work, 'repo');
    fs.mkdirSync(repo);
    execFileSync('git', ['init', '-q', repo]);
    for (const [rel, text] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
        fs.writeFileSync(path.join(repo, rel), text);
    }
    const bin = path.join(work, 'bin');
    fs.mkdirSync(bin);
    layStubs(bin, false);
    fs.writeFileSync(path.join(work, 'plugins.json'), '[]');
    const env = { ...scrubStackEnv({ ...process.env }), HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'), PATH: bin + path.delimiter + process.env.PATH,
        CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'), CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json'), ALFRED_CODE_MEMORY_WARM: '0' };
    return { work, repo, env };
}

const run = (box: Sandbox, args: string[], { seed = SEED, source = ROOT } = {}): string =>
    execFileSync(process.execPath, [seed, ...args, '--source', source], { cwd: box.repo, env: box.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const skillsOf = (repo: string): string[] =>
{
    const dir = path.join(repo, '.claude', 'skills');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => fs.existsSync(path.join(dir, name, 'SKILL.md'))).sort() : [];
};
const agentsOf = (repo: string): string[] =>
{
    const dir = path.join(repo, '.claude', 'agents');
    return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};

function snapshot(repo: string): Map<string, string>
{
    const files = new Map<string, string>();
    const walk = (dir: string): void =>
    {
        for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
        {
            const at = path.join(dir, entry.name);
            const rel = path.relative(repo, at).split(path.sep).join('/');
            if (SKIPPED.test(rel)) continue;
            if (entry.isSymbolicLink()) files.set(rel, `link ${fs.readlinkSync(at)}`);
            else if (entry.isDirectory()) walk(at);
            else files.set(rel, crypto.createHash('sha256').update(fs.readFileSync(at)).digest('hex'));
        }
    };
    for (const top of ['.claude', '.alfred']) walk(path.join(repo, top));
    return files;
}

const cleanup = (box: Sandbox): void => fs.rmSync(box.work, { recursive: true, force: true });

test('detectStacks reads each marker of the list', () =>
{
    assert.deepEqual(detectStacks(facts({ csprojs: [csproj('Microsoft.NET.Sdk.Web')], files: ['src/App/App.csproj'] })), ['aspnet']);
    assert.deepEqual(detectStacks(facts({ csprojs: [csproj('Microsoft.NET.Sdk', '<OutputType>WinExe</OutputType><UseWPF>true</UseWPF>')] })), ['wpf']);
    assert.deepEqual(detectStacks(facts({ csprojs: [csproj('Microsoft.NET.Sdk', '<OutputType>Exe</OutputType>')] })), ['console']);
    assert.deepEqual(detectStacks(facts({ csprojs: [csproj('Microsoft.NET.Sdk')] })), [], 'a class library is never its own stack');
    assert.deepEqual(detectStacks(facts({ files: ['angular.json', 'tsconfig.json', 'package.json'] })), ['web-angular'], 'a framework stack claims the TypeScript surface');
    assert.deepEqual(detectStacks(facts({ files: ['angular.json', 'ionic.config.json'] })), ['ionic-angular']);
    assert.deepEqual(detectStacks(facts({ files: ['Dockerfile', 'package.json', 'src/a.js'] })), ['devops', 'javascript']);
    assert.deepEqual(detectStacks(facts({ files: ['tsconfig.json', 'package.json', 'src/a.js'] })), ['typescript'], 'typescript covers JavaScript');
    assert.deepEqual(detectStacks(facts({ files: ['manifest.json'], manifests: [{ rel: 'manifest.json', text: '{ "manifest_version": 3 }' }] })), ['browser-extension']);
    assert.deepEqual(detectStacks(facts({ files: ['manifest.json'], manifests: [{ rel: 'manifest.json', text: '{ "name": "x" }' }] })), []);
    assert.deepEqual(detectStacks(facts({ csprojs: [csproj('Microsoft.NET.Sdk')], files: ['src/Data/Migrations/AppModelSnapshot.cs'] })), ['data']);
    assert.deepEqual(detectStacks(facts({ files: ['db/migrations/001.sql'] })), [], 'SQL files alone are no data stack');
    assert.deepEqual(detectStacks(facts({})), []);
});

test('claude-hud follows the alfred-mods condition of recs-conditions', () =>
{
    const off = defaultSelection(recs, graph, [], ['alfred-mods@envoydev']);
    const on = defaultSelection(recs, graph, [], []);
    assert.ok(!off.text.includes('plugin claude-hud'));
    assert.deepEqual(off.leftOut, ['claude-hud']);
    assert.ok(on.text.includes('plugin claude-hud'));
});

test('a stack key the data lacks adds nothing and is not named', () =>
{
    assert.deepEqual(defaultSelection(recs, graph, ['no-such-stack'], []).stacks, []);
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
