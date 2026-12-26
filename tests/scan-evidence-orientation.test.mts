// scripts/scan-evidence.js --orientation: the first-look scan, printed as a provisional ORIENTATION.md.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCRIPT, scan } from './scan-evidence-fixture.mts';
import { execFileSync, spawnSync } from 'node:child_process';

// --orientation (plan 4.12): the first-look scan. The same manifests the evidence scan reads, printed as a provisional
// ORIENTATION.md - stack, modules, build / test / run commands, entry points - so a project with no architecture
// capture still starts its sessions with a map. Every row is read from a manifest; nothing is inferred.
const MARKER = 'provisional - replaced by the architecture capture';
function tree(files: Record<string, string>): string
{
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'evscan-orient-')));
    for (const [rel, text] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}
const orient = (root: string, ...extra: string[]) => spawnSync(process.execPath, [SCRIPT, '--orientation', '--root', root, ...extra], { encoding: 'utf8' });
const csproj = (sdk: string, props = '', refs = ''): string => `<Project Sdk="${sdk}">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>${props}\n  </PropertyGroup>\n  <ItemGroup>${refs}</ItemGroup>\n</Project>\n`;
const DOTNET = {
    'Shop.sln': 'Microsoft Visual Studio Solution File, Format Version 12.00\n',
    'src/Api/Api.csproj': csproj('Microsoft.NET.Sdk.Web'),
    'src/Api/Program.cs': 'var app = WebApplication.Create(args);\n',
    'src/Domain/Domain.csproj': csproj('Microsoft.NET.Sdk'),
    'src/Desk/Desk.csproj': csproj('Microsoft.NET.Sdk', '\n    <OutputType>WinExe</OutputType>\n    <UseWPF>true</UseWPF>'),
    'src/Desk/App.xaml': '<Application />\n',
    'tests/Api.Tests/Api.Tests.csproj': csproj('Microsoft.NET.Sdk', '', '\n    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.10.0" />'),
};

test('--orientation on a .NET solution: stack, modules, commands and entry points, read from the manifests', () =>
{
    const root = tree(DOTNET);
    try
    {
        const r = orient(root);
        assert.strictEqual(r.status, 0, r.stderr);
        const md = r.stdout;
        assert.match(md, /^Captured: no git, \d{4}-\d{2}-\d{2}\n/, 'the capture stamp opens the doc, honest about a tree with no git');
        assert.ok(md.includes(`# Orientation (${MARKER})`), 'the marker the docs engine keys on');
        assert.match(md, /\| Stack \| [^\n]*\.NET 8[^\n]*ASP\.NET Core[^\n]*WPF/);
        for (const m of ['`src/Api` (web)', '`src/Domain` (library)', '`src/Desk` (wpf)', '`tests/Api.Tests` (test)']) assert.ok(md.includes(m), `${m} in\n${md}`);
        assert.match(md, /\| Build \| `dotnet build Shop\.sln` \|/);
        assert.match(md, /\| Test \| `dotnet test Shop\.sln` \|/);
        assert.match(md, /\| Run \| `dotnet run --project src\/Api\/Api\.csproj`; `dotnet run --project src\/Desk\/Desk\.csproj` \|/);
        assert.match(md, /\| Entry points \| `src\/Api\/Program\.cs`; `src\/Desk\/App\.xaml` \|/);
        assert.doesNotMatch(md, /Api\.Tests\.csproj`/, 'a test project is never a run target');
        assert.ok(Buffer.byteLength(md) <= 4096, 'inside the orientation cap');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--orientation on node packages: the package manager, declared scripts and entries; the npm placeholder test is no test', () =>
{
    const root = tree({
        'web/package.json': JSON.stringify({ scripts: { build: 'ng build', test: 'ng test', start: 'ng serve' }, dependencies: { '@angular/core': '^17.1.0' }, devDependencies: { typescript: '~5.4.0' } }),
        'web/pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
        'web/angular.json': JSON.stringify({ projects: { shop: { architect: { build: { options: { browser: 'src/main.ts' } } } } } }),
        'web/src/main.ts': 'bootstrapApplication(App);\n',
        'tools/cli/package.json': JSON.stringify({ bin: { shopctl: 'bin/cli.js' }, scripts: { test: 'echo "Error: no test specified" && exit 1' } }),
        'tools/cli/bin/cli.js': '#!/usr/bin/env node\n',
    });
    try
    {
        const r = orient(root);
        assert.strictEqual(r.status, 0, r.stderr);
        const md = r.stdout;
        assert.match(md, /\| Stack \| [^\n]*`web\/` Angular 17 \+ TypeScript[^\n]*`tools\/cli\/` JavaScript/);
        assert.match(md, /\| Build \| `pnpm run build` in `web\/` \|/);
        assert.match(md, /\| Test \| `pnpm run test` in `web\/` \|/, 'the placeholder test script of tools/cli is left out');
        assert.match(md, /\| Run \| `pnpm run start` in `web\/` \|/);
        assert.match(md, /\| Entry points \| `web\/src\/main\.ts`; `tools\/cli\/bin\/cli\.js` \|/);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--orientation stamps the branch and commit, and a large tree stays under the 4096-byte cap', () =>
{
    const files: Record<string, string> = { ...DOTNET };
    for (let i = 0; i < 40; i++) files[`src/Module${i}/Module${i}.csproj`] = csproj('Microsoft.NET.Sdk');
    const root = tree(files);
    try
    {
        const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
        git('init', '-q', '-b', 'develop');
        git('-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'seed');
        const r = orient(root);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.match(r.stdout, new RegExp(`^Captured: develop@${git('rev-parse', '--short', 'HEAD')}\\+dirty, \\d{4}-\\d{2}-\\d{2}\\n`), 'untracked manifests make the tree dirty');
        assert.match(r.stdout, /\(\+\d+ more\)/, 'the module list is capped, the rest counted');
        assert.ok(Buffer.byteLength(r.stdout) <= 4096, `${Buffer.byteLength(r.stdout)} bytes`);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Found on a temp project: a fresh `git init` has a branch but no commit, and `rev-parse --abbrev-ref HEAD` fails there.
test('--orientation on a repo with no commit yet names its branch, not a detached HEAD', () =>
{
    const root = tree(DOTNET);
    try
    {
        execFileSync('git', ['init', '-q', '-b', 'develop'], { cwd: root });
        const r = orient(root);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.match(r.stdout, /^Captured: develop@no-commits\+dirty, \d{4}-\d{2}-\d{2}\n/);
        execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'seed'], { cwd: root });
        const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
        execFileSync('git', ['checkout', '-q', '--detach'], { cwd: root });
        assert.match(orient(root).stdout, new RegExp(`^Captured: detached@${sha}\\+dirty, `), 'a real detached HEAD still says so');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--orientation with no manifest it knows prints nothing and exits 1', () =>
{
    const root = tree({ 'README.md': '# A project\n' });
    try
    {
        const r = orient(root);
        assert.strictEqual(r.status, 1);
        assert.strictEqual(r.stdout, '');
        assert.match(r.stderr, /no manifest recognized/);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--orientation --out writes the file, refreshes a provisional one, and never replaces a capture', () =>
{
    const root = tree(DOTNET);
    const out = path.join(root, '.claude/docs/architecture/ORIENTATION.md');
    try
    {
        assert.strictEqual(orient(root, '--out', out).status, 0, 'the folders are created');
        assert.ok(fs.readFileSync(out, 'utf8').includes(MARKER));
        fs.appendFileSync(out, 'stale line\n');
        assert.strictEqual(orient(root, '--out', out).status, 0, 'a provisional file is refreshed');
        assert.ok(!fs.readFileSync(out, 'utf8').includes('stale line'));
        fs.writeFileSync(out, 'Captured: develop@abc1234, 2026-09-01\n\nThe real map.\n');
        const refused = orient(root, '--out', out);
        assert.strictEqual(refused.status, 1);
        assert.match(refused.stderr, /not provisional - the architecture capture wrote it/);
        assert.strictEqual(fs.readFileSync(out, 'utf8'), 'Captured: develop@abc1234, 2026-09-01\n\nThe real map.\n');
        fs.rmSync(out);
        fs.writeFileSync(path.join(path.dirname(out), 'ARCHITECTURE.md'), '# Architecture\n');
        const beside = orient(root, '--out', out);
        assert.strictEqual(beside.status, 1);
        assert.match(beside.stderr, /ARCHITECTURE\.md/);
        assert.ok(!fs.existsSync(out), 'nothing written beside a capture');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// The capture-awareness merge (spec 2026-10-29 2.2): the block's home is awareness/, and a map at EITHER home - the old
// architecture/ one an update has not moved yet included - means the capture ran, so nothing is written.
test('--orientation refuses when either home\'s map exists', () =>
{
    const root = tree(DOTNET);
    const docs = path.join(root, '.claude/docs');
    const out = path.join(docs, 'awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md');
    try
    {
        assert.match(orient('').stderr, /\[--out <docs>\/awareness\/ARCHITECTURE-ORIENTATION-AWARENESS\.md\]/);
        for (const map of ['architecture/ARCHITECTURE.md', 'awareness/ARCHITECTURE-AWARENESS.md'])
        {
            fs.mkdirSync(path.dirname(path.join(docs, map)), { recursive: true });
            fs.writeFileSync(path.join(docs, map), '# Architecture\n');
            for (const o of [out, path.join(docs, 'architecture/ORIENTATION.md')])
            {
                const refused = orient(root, '--out', o);
                assert.strictEqual(refused.status, 1, `${map} with --out ${path.relative(docs, o)}`);
                assert.match(refused.stderr, /the architecture capture already ran here; nothing written/);
                assert.ok(!fs.existsSync(o), 'nothing written beside a capture');
            }
            fs.rmSync(path.join(docs, map));
        }
        assert.strictEqual(orient(root, '--out', out).status, 0, 'no map at either home: the block is written');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Audit 2026-10-10 (session 5e550034): inside git the scan walked ignored tool caches - mutation-test sandboxes, a CLI
// build cache, a browser profile - into the map as packages and an MV2 extension, and read no Nx target, so an Nx
// workspace whose CI ran 14 steps printed 'none declared' for build, test, run and entry points.
const NX = {
    '.gitignore': '.stryker-tmp/\n.angular/\n',
    'package.json': JSON.stringify({ devDependencies: { nx: '^21.0.0', '@angular/core': '^20.0.0', typescript: '~5.8.0' } }),
    'package-lock.json': '{}\n',
    'nx.json': JSON.stringify({ targetDefaults: { build: { cache: true } } }),
    'apps/shop/project.json': JSON.stringify({ name: 'shop', projectType: 'application', targets: {
        build: { executor: '@angular/build:application', options: { browser: 'apps/shop/src/main.ts' } }, serve: { executor: '@angular/build:dev-server' }, test: { executor: '@nx/jest:jest' } } }),
    'apps/shop/src/main.ts': 'bootstrapApplication(App);\n',
    'libs/ui/project.json': JSON.stringify({ name: 'ui', projectType: 'library', targets: { test: { executor: '@nx/jest:jest' }, lint: { executor: '@nx/eslint:lint' } } }),
    '.stryker-tmp/sandbox-a1/package.json': JSON.stringify({ scripts: { build: 'ng build' }, dependencies: { '@angular/core': '^20.0.0' } }),
    '.stryker-tmp/sandbox-a1/.playwright/chrome/Models/1.0/manifest.json': JSON.stringify({ manifest_version: 2, name: 'x' }),
    '.angular/cache/20/shop/vite/deps/package.json': JSON.stringify({ type: 'module' }),
};

test('--orientation inside git reads only what git keeps (tracked plus untracked it does not ignore)', () =>
{
    const root = tree(NX);
    try
    {
        execFileSync('git', ['init', '-q', '-b', 'develop'], { cwd: root });
        const md = orient(root).stdout;
        assert.doesNotMatch(md, /stryker-tmp|\.angular\/cache|browser extension/, `an ignored cache is no module:\n${md}`);
        assert.match(md, /\| Modules \| [^\n]*`\.` \(package\)/, 'the untracked, unignored root package stays');
        const found = scan(root);
        assert.ok(Object.values(found).every((layer) => Object.values(layer).every((hit) => !/stryker-tmp|\.angular/.test(hit))), JSON.stringify(found));
        fs.rmSync(path.join(root, '.git'), { recursive: true, force: true });
        assert.match(orient(root).stdout, /stryker-tmp/, 'outside git the walk is the folder walk it was');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--orientation on an Nx workspace: each project.json\'s declared targets and build entry, run through the package manager', () =>
{
    const root = tree(Object.fromEntries(Object.entries(NX).filter(([rel]) => !/^\.(stryker-tmp|angular)\//.test(rel))));
    try
    {
        const md = orient(root).stdout;
        assert.match(md, /\| Stack \| [^\n]*Nx workspace \(2 projects\)/);
        for (const m of ['`apps/shop` (nx application)', '`libs/ui` (nx library)']) assert.ok(md.includes(m), `${m} in\n${md}`);
        assert.match(md, /\| Build \| `npx nx build shop` \|/);
        assert.match(md, /\| Test \| `npx nx run-many -t test`; `npx nx test shop`; `npx nx test ui` \|/);
        assert.match(md, /\| Run \| `npx nx serve shop` \|/);
        assert.match(md, /\| Entry points \| `apps\/shop\/src\/main\.ts` \|/);
        fs.rmSync(path.join(root, 'nx.json'));
        assert.doesNotMatch(orient(root).stdout, /nx build|nx application/, 'a project.json with no nx.json is no Nx workspace - never guessed');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--orientation counts the stack row past its cap, so a monorepo of 140 packages keeps every later row', () =>
{
    const names = Array.from({ length: 140 }, (_, i) => `packages/feature-module-${String(i).padStart(3, '0')}/package.json`);
    const root = tree(Object.fromEntries(names.map((name) => [name, JSON.stringify({ scripts: { build: 'tsc' }, devDependencies: { typescript: '5' } })])));
    const md = orient(root).stdout;
    fs.rmSync(root, { recursive: true, force: true });
    assert.match(md, /\| Stack \| [^\n]*\(\+\d+ more\) \|/);
    assert.match(md, /\| Entry points \| none declared \|/);
    assert.ok(Buffer.byteLength(md) <= 4096);
});
