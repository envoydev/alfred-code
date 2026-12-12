// scripts/scan-evidence.js --children: a workspace root reads the joined children it includes, and the walk's child-folder prune and cap report.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { putWorkspace, type WorkspaceRecord } from './workspace-fixture.mts';
import { prefixHit, mergeFound, underAny, childList, withBelow } from '../scripts/scan-evidence-children/merge.mts';
import { CHILD_LINE } from '../scripts/scan-evidence-children/constants.mts';
import * as walkerModule from '../scripts/scan-evidence-command.mts';
import { SCRIPT, CATALOG, TMP, scan } from './scan-evidence-fixture.mts';
import type { Found } from './scan-evidence-fixture.mts';
import { execFileSync, spawnSync } from 'node:child_process';

// ---- --children: a workspace root reads the joined children it includes, each as its own root ----

test('prefixHit puts the child folder in front of both hit shapes', () =>
{
    assert.strictEqual(prefixHit('@angular/core in package.json', 'app'), '@angular/core in app/package.json');
    assert.strictEqual(prefixHit('src/main.ts present', 'app'), 'app/src/main.ts present');
    assert.strictEqual(prefixHit('postgres service in docker-compose in dc/docker-compose.yml', 'app/tool'), 'postgres service in docker-compose in app/tool/dc/docker-compose.yml');
});

test('mergeFound keeps own hits first, then each child in the order given, the first hit per name', () =>
{
    const own = { skills: { a: 'x in package.json' }, mcps: {}, plugins: {} };
    const merged = mergeFound(own, [
        { rel: 'app', found: { skills: { a: 'x in package.json', b: 'y in package.json' }, mcps: {}, plugins: { p: 'f.csproj present' } } },
        { rel: 'api', found: { skills: { b: 'z in package.json', c: 'w in package.json' }, mcps: {}, plugins: {} } },
    ]);
    assert.deepStrictEqual(merged, { skills: { a: 'x in package.json', b: 'y in app/package.json', c: 'w in api/package.json' }, mcps: {}, plugins: { p: 'app/f.csproj present' } });
    assert.deepStrictEqual(Object.keys(merged.skills), ['a', 'b', 'c']);
    assert.deepStrictEqual(mergeFound(own, []), own, 'no children: the own map as it is');
});

test('underAny matches a path equal to a folder or below it, never a sibling sharing the prefix', () =>
{
    assert.strictEqual(underAny('app', ['app']), true);
    assert.strictEqual(underAny('app/package.json', ['app']), true);
    assert.strictEqual(underAny('app-two/package.json', ['app']), false);
    assert.strictEqual(underAny('package.json', ['app', 'api']), false);
    assert.strictEqual(underAny('app/package.json', []), false);
});

test('childList reads none as no child and a csv as its words', () =>
{
    assert.deepStrictEqual(childList('none'), []);
    assert.deepStrictEqual(childList('app,api'), ['app', 'api']);
    assert.deepStrictEqual(childList('app'), ['app']);
});

test('withBelow gives each named child, then every row below it in row order', () =>
{
    const row = (rel: string) => ({ rel, depth: 0, state: '', root: '' });
    const rows = ['.', 'app', 'app/tool', 'app/tool/deep', 'api', 'app-two'].map(row);
    assert.deepStrictEqual(withBelow(['api', 'app'], rows), ['api', 'app', 'app/tool', 'app/tool/deep']);
    assert.deepStrictEqual(withBelow([], rows), []);
});

// A workspace root `ws` joined to `app` (angular-material) and `api` (dotnet), `app` joined to `app/tool` (capacitor).
function childrenFixture({ git: useGit }: { git: boolean }): string
{
    const base = fs.mkdtempSync(path.join(TMP, 'evscan-kids-'));
    const folder = (rel: string, files: Record<string, string>, record: Partial<WorkspaceRecord>, ownGit: boolean): string =>
    {
        const dir = path.join(base, ...rel.split('/'));
        fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'sha: x\n');
        for (const [name, text] of Object.entries(files))
        {
            fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
            fs.writeFileSync(path.join(dir, name), text);
        }
        putWorkspace(dir, record);
        if (ownGit) execFileSync('git', ['init', '-q'], { cwd: dir });
        return dir;
    };
    const ws = folder('ws', { 'package.json': JSON.stringify({ dependencies: { pg: '^8.0.0' } }) }, { role: 'root', children: ['app', 'api'] }, useGit);
    folder('ws/app', { 'package.json': JSON.stringify({ dependencies: { '@angular/material': '^17.0.0' } }) }, { parent: '..', children: ['tool'] }, true);
    folder('ws/app/tool', { 'package.json': JSON.stringify({ dependencies: { '@capacitor/core': '^6.0.0' } }) }, { parent: '..' }, true);
    folder('ws/api', { 'Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <ItemGroup>\n    <PackageReference Include="MassTransit" Version="8.0.0" />\n  </ItemGroup>\n</Project>' }, { parent: '..' }, true);
    return ws;
}
const kids = (root: string, ...extra: string[]) =>
{
    const out = path.join(fs.mkdtempSync(path.join(TMP, 'evscan-kids-out-')), 'found.json');
    const r = spawnSync(process.execPath, [SCRIPT, '--root', root, '--catalog', CATALOG, '--out', out, ...extra], { encoding: 'utf8' });
    return { r, lines: r.stdout.split('\n').filter(Boolean), found: JSON.parse(fs.readFileSync(out, 'utf8')).found };
};
const hits = (found: Found): string[] => Object.values(found).flatMap((layer) => Object.values(layer));

test('--children reads each child repository at a git root and names the folder', () =>
{
    const ws = childrenFixture({ git: true });
    const { r, lines, found } = kids(ws, '--children', 'app');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(hits(found).some((h) => /^@angular\/material in app\/package\.json$/.test(h)), JSON.stringify(found));
    assert.ok(!hits(found).some((h) => h.includes('api/') || h.includes('Api.csproj')), 'api is not named');
    assert.ok(lines.includes('child: app'), r.stdout);
    assert.ok(!lines.includes('child: api'), r.stdout);
});

test('--children names the folder of a child stack from the project root, on a stack at: line', () =>
{
    const ws = childrenFixture({ git: true });
    const { r, lines } = kids(ws, '--children', 'api');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(lines.includes('stacks: aspnet'), r.stdout);
    assert.ok(lines.includes('stack at: aspnet=api'), r.stdout);
});

test('--children leaves a joined child out at a non-git root, and --children none reads the root alone', () =>
{
    const ws = childrenFixture({ git: false });
    const plain = hits(kids(ws).found);
    assert.ok(plain.some((h) => h.includes('app/') || h.includes('api/')), 'without the flag the folder walk reads into the children');
    const only = kids(ws, '--children', 'app');
    assert.ok(!hits(only.found).some((h) => h.includes('Api.csproj') || h.includes('api/')), JSON.stringify(only.found));
    assert.ok(hits(only.found).some((h) => /in app\/package\.json$/.test(h)), JSON.stringify(only.found));
    const none = kids(ws, '--children', 'none');
    assert.ok(!hits(none.found).some((h) => h.includes('app/') || h.includes('api/') || h.includes('Api.csproj')), JSON.stringify(none.found));
    assert.ok(hits(none.found).some((h) => /^pg in package\.json$/.test(h)), 'the root own package is read');
    assert.deepStrictEqual(none.lines.filter((l) => l.startsWith(CHILD_LINE)), []);
});

test('--children app reads the grandchild repository below app by itself', () =>
{
    const ws = childrenFixture({ git: false });
    const { lines, found } = kids(ws, '--children', 'app');
    assert.ok(hits(found).some((h) => /in app\/tool\/package\.json$/.test(h)), JSON.stringify(found));
    assert.ok(hits(found).every((h) => !/in app\/app\/|in app\/tool\/tool\//.test(h)));
    assert.deepStrictEqual(lines.filter((l) => l.startsWith(CHILD_LINE)), ['child: app', 'child: app/tool']);
});

test('--children names a rel that is no joined child on stderr and reads nothing for it', () =>
{
    const ws = childrenFixture({ git: true });
    const { r, lines } = kids(ws, '--children', 'nope');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /--children nope is not a joined child of/);
    assert.deepStrictEqual(lines.filter((l) => l.startsWith(CHILD_LINE)), []);
});

// captured from the scan before --children existed
const PINNED = { skills: { 'dotnet-messaging': 'MassTransit in api/Api.csproj', 'angular-material': '@angular/material in app/package.json', 'capacitor-release': '@capacitor/core in app/tool/package.json', postgres: 'pg in package.json' }, mcps: {}, plugins: { 'csharp-lsp': 'api/Api.csproj present' } };

test('without --children the scan is unchanged', () =>
{
    const ws = childrenFixture({ git: false });
    const { lines, found } = kids(ws);
    assert.deepStrictEqual(lines.filter((l) => !l.startsWith('stacks: ') && !l.startsWith('stack at: ')), [`root: ${fs.realpathSync.native(ws)}`]);
    assert.deepStrictEqual(found, PINNED);
});

test('--children none at a git root leaves a joined child that is a plain folder of the same repository out', () =>
{
    const ws = fs.mkdtempSync(path.join(TMP, 'evscan-same-'));
    execFileSync('git', ['init', '-q'], { cwd: ws });
    fs.mkdirSync(path.join(ws, 'app', '.claude'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'app', '.claude', 'alfred-code.stamp'), 'sha: x\n');
    fs.writeFileSync(path.join(ws, 'app', 'package.json'), JSON.stringify({ dependencies: { '@angular/material': '^17.0.0' } }));
    putWorkspace(ws, { role: 'root', children: ['app'] });
    putWorkspace(path.join(ws, 'app'), { parent: '..' });
    assert.deepStrictEqual(hits(kids(ws).found), ['@angular/material in app/package.json'], 'without the flag the folder is read');
    assert.deepStrictEqual(hits(kids(ws, '--children', 'none').found), []);
    assert.deepStrictEqual(hits(kids(ws, '--children', 'app').found), ['@angular/material in app/package.json']);
});

test('--children with a garbage child record and no --out: stdout stays the JSON alone, the notice goes to stderr', () =>
{
    const ws = childrenFixture({ git: true });
    fs.writeFileSync(path.join(ws, 'app', '.alfred', 'workspace.json'), '{ not json');
    const r = spawnSync(process.execPath, [SCRIPT, '--root', ws, '--catalog', CATALOG, '--children', 'app'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(JSON.parse(r.stdout).found, r.stdout);
    assert.match(r.stderr, /^!! workspace: .*workspace\.json/m);
});

// --- walk: the child-folder prune and the cap report (root-children-only-picks, Task 1) ---

interface WalkReport { capped?: boolean }
interface Walker
{
    walk(root: string, nested?: string[] | null, options?: { exclude?: string[] | undefined; report?: WalkReport | null | undefined; pruneRepos?: boolean | undefined }): string[];
    scan(root: string, catalog: object, nested?: string[] | null, options?: { exclude?: string[] | undefined; files?: string[] | null | undefined }): Found;
}
const walker: Walker = walkerModule;

function walkRoot(files: string[], { git = false }: { git?: boolean } = {}): string
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evwalk-'));
    for (const rel of files)
    {
        const target = path.join(root, rel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, '');
    }
    if (git) execFileSync('git', ['init', '-q'], { cwd: root });
    return root;
}
const relOf = (root: string, list: string[]): string[] => list.map((file) => path.relative(root, file).split(path.sep).join('/'));
const DEEP_SEVEN = 'a/b/c/d/e/f/g.ts';
const DEEP_SIX = 'a/b/c/d/e/g.ts';

test('walk prunes an excluded child folder before the cap is judged', () =>
{
    const root = walkRoot([`kid/${DEEP_SEVEN}`, 'own.txt']);
    const pruned: WalkReport = {};
    const kept = walker.walk(root, null, { exclude: ['kid'], report: pruned });
    assert.strictEqual(pruned.capped, undefined, 'a pruned child never reaches the cap');
    assert.deepStrictEqual(relOf(root, kept), ['own.txt']);
    const open: WalkReport = {};
    walker.walk(root, null, { report: open });
    assert.strictEqual(open.capped, true, 'the same child, not excluded, is cut at the cap');
    fs.rmSync(root, { recursive: true, force: true });
});

test('walk with pruneRepos skips a repository of its own', () =>
{
    const root = walkRoot(['clone/.git/HEAD', `clone/${DEEP_SEVEN}`, 'own.txt']);
    const report: WalkReport = {};
    const nested: string[] = [];
    const files = walker.walk(root, nested, { pruneRepos: true, report });
    assert.strictEqual(report.capped, undefined);
    assert.deepStrictEqual(relOf(root, files), ['own.txt']);
    assert.deepStrictEqual(nested, ['clone'], 'the repository is still recorded');
    fs.rmSync(root, { recursive: true, force: true });
});

test('walk with pruneRepos does not report the cap for a clone, or an empty folder, below it', () =>
{
    const root = walkRoot(['a/b/c/d/e/f/clone/.git/HEAD', 'a/b/c/d/e/f/clone/x.ts', 'own.txt']);
    fs.mkdirSync(path.join(root, 'a', 'b', 'c', 'd', 'e', 'f', 'empty'));
    const pruned: WalkReport = {};
    walker.walk(root, null, { pruneRepos: true, report: pruned });
    assert.strictEqual(pruned.capped, undefined);
    const open: WalkReport = {};
    walker.walk(root, null, { report: open });
    assert.strictEqual(open.capped, true, 'without the prune the clone is a folder left out');
    fs.rmSync(root, { recursive: true, force: true });
});

test('walk reports the cap on a git root', () =>
{
    const root = walkRoot([`x/${DEEP_SEVEN}`, `y/${DEEP_SIX}`], { git: true });
    const over: WalkReport = {};
    const seen = relOf(root, walker.walk(root, null, { report: over }));
    assert.strictEqual(over.capped, true, 'x/a/b/c/d/e/f/g.ts is 8 segments');
    assert.deepStrictEqual(seen, ['y/a/b/c/d/e/g.ts']);
    const underRoot = walkRoot([`z/${DEEP_SIX}`], { git: true });
    const under: WalkReport = {};
    assert.deepStrictEqual(relOf(underRoot, walker.walk(underRoot, null, { report: under })), ['z/a/b/c/d/e/g.ts']);
    assert.strictEqual(under.capped, undefined, '7 segments is inside the cap');
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(underRoot, { recursive: true, force: true });
});

test('walk without options returns what it returned before', () =>
{
    const root = walkRoot(['a/package.json', 'b/c/d.txt', `kid/${DEEP_SEVEN}`, 'node_modules/x/y.js']);
    assert.deepStrictEqual(walker.walk(root), walker.walk(root, null, { exclude: [] }));
    assert.deepStrictEqual(relOf(root, walker.walk(root)), ['a/package.json', 'b/c/d.txt']);
    fs.rmSync(root, { recursive: true, force: true });
});

test('scan with files reads only those', () =>
{
    const root = walkRoot([]);
    const lock = (rel: string): void =>
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), '{}');
    };
    lock('package-lock.json');
    lock('clone/package-lock.json');
    const catalog = { skills: { npm: { files: ['package-lock.json'] } } };
    const found = walker.scan(root, catalog, null, { files: [path.join(root, 'package-lock.json')] });
    assert.strictEqual(found.skills.npm, 'package-lock.json present');
    assert.ok(!JSON.stringify(found).includes('clone'));
    fs.rmSync(root, { recursive: true, force: true });
});
