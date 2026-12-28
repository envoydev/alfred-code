// scripts/scan-evidence.js: the evidence scan - found signals, the skip-list and depth cap, the optional plugins, the root report.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { putWorkspace } from './workspace-fixture.mts';
import { SCRIPT, CATALOG, TMP, buildFixture, scan } from './scan-evidence-fixture.mts';
import { execFileSync, spawnSync, spawnSync as run } from 'node:child_process';

test('scanner finds package, central-package, csproj-property, npm, and file signals with attribution', () => {
    const root = buildFixture();
    try
    {
        const found = scan(root);
        assert.match(found.skills['dotnet-messaging'] ?? '', /MassTransit in src\/Api\/Api\.csproj/);
        assert.match(found.skills['dotnet-openapi'] ?? '', /Swashbuckle\.AspNetCore in src\/Api\/Api\.csproj/);
        assert.match(found.skills['dotnet-data-access'] ?? '', /Npgsql in src\/Worker\/Worker\.csproj/, 'a CPM version-less PackageReference is the usage signal');
        assert.match(found.skills['dotnet-source-generators'] ?? '', /IsRoslynComponent/, 'csproj property signal');
        assert.match(found.skills['angular-material'] ?? '', /@angular\/material in web\/package\.json/, 'npm dependency');
        assert.deepStrictEqual(found.mcps, {}, 'no MCP signal - the stack seeds no server (2026-10-24)');
        assert.match(found.skills['nx'] ?? '', /nx\.json/, 'file-existence signal');
        assert.match(found.skills['dotnet-minimal-api'] ?? '', /minimal-API Map\* wiring in Program\.cs in src\/Api\/Program\.cs/, 'content signal over a named code file, labeled');
        assert.match(found.skills['dotnet-mvc-controllers'] ?? '', /ApiController\/Controller classes in src\/Web\/HomeController\.cs/, 'a base-class-only view controller fires the signal');
        assert.match(found.skills['dotnet-architecture'] ?? '', /Shop\.Domain\.csproj present/, 'clean-architecture layer naming is a file signal');
        assert.strictEqual(found.skills['dotnet-realtime'], undefined, 'the SignalR server regex does not fire on plain Map* endpoints');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scanner honors the skip-list, the depth cap, and reports nothing for absent signals', () => {
    const root = buildFixture();
    try
    {
        const found = scan(root);
        assert.strictEqual(found.skills['dotnet-performance'], undefined, 'a node_modules-only signal is not found');
        assert.strictEqual(found.skills['dotnet-grpc'], undefined, 'a beyond-depth-cap manifest is not read');
        assert.strictEqual(found.skills['dotnet-realtime'], undefined, 'no signal, no entry - absence is empty, not false');
        // under central package management a PackageVersion pin can exist for a package no
        // project references - a pin alone must never count as usage (the false-adds measured in a consuming project)
        assert.strictEqual(found.skills['dotnet-aspire'], undefined, 'a CPM PackageVersion pin with no PackageReference is not evidence');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// The shipped catalog holds no conflict row since 2.0.0 cut the one it had (angular-cli), so the
// mechanism is proven on a fixture catalog of the same shape.
test('scanner with --judgment computes version conflicts from found package majors', () => {
    const root = buildFixture();
    const JUDGMENT = path.join(root, 'judgment.json');
    fs.writeFileSync(JUDGMENT, JSON.stringify({ versionConflicts: [
        { item: 'skill:angular-material', package: '@angular/core', below: '17', conflict: 'newer idioms', survives: 'component docs' },
        { item: 'skill:typescript', package: 'typescript', below: '5', conflict: 'unfound package', survives: 'n/a' },
    ] }));
    try
    {
        const out = execFileSync(process.execPath, [SCRIPT, '--root', root, '--catalog', CATALOG, '--judgment', JUDGMENT], { encoding: 'utf8' });
        const conflicts = JSON.parse(out).judgment.versionConflicts;
        assert.deepStrictEqual(conflicts.map((c: { item: string }) => c.item), ['skill:angular-material'], 'no version found = no claim');
        const row = conflicts[0];
        assert.ok(row, '@angular/core ^16 is below the catalog threshold 17');
        assert.strictEqual(row.package, '@angular/core');
        assert.strictEqual(row.version, '^16.2.0');
        assert.strictEqual(row.below, '17');
        assert.match(row.rel, /web\/package\.json/);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scanner on an empty project yields an empty found map', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evscan-empty-'));
    try
    {
        const found = scan(root);
        assert.deepStrictEqual(found, { skills: {}, mcps: {}, plugins: {} });
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// R27: the optional plugins - the LSP pair since 2.0.0 retired the other two - are picks the scan
// SUGGESTS, each on its own evidence, off the shipped catalog.
function pluginTree(files: Record<string, string>): string
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evscan-plugins-'));
    for (const [rel, text] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}

test('the plugins layer suggests each optional plugin on its own evidence, naming the manifest matched', () => {
    const cases: [string, Record<string, string>, RegExp][] = [
        ['csharp-lsp', { 'src/Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>' }, /src\/Api\/Api\.csproj present/],
        ['csharp-lsp', { 'Shop.sln': 'Microsoft Visual Studio Solution File\n' }, /Shop\.sln present/],
        ['typescript-lsp', { 'web/tsconfig.json': '{}' }, /web\/tsconfig\.json present/],
        ['typescript-lsp', { 'web/package.json': JSON.stringify({ devDependencies: { typescript: '^5.4.0' } }) }, /typescript in web\/package\.json/],
    ];
    for (const [plugin, files, want] of cases)
    {
        const root = pluginTree(files);
        try
        {
            const found = scan(root).plugins;
            assert.match(found[plugin] || '', want, `${plugin} on ${Object.keys(files)[0]}: ${JSON.stringify(found)}`);
        }
        finally { fs.rmSync(root, { recursive: true, force: true }); }
    }
});

test('a project with none of the signals gets no optional plugin suggested', () => {
    const root = pluginTree({ 'README.md': '# x\n', 'web/package.json': JSON.stringify({ dependencies: { lodash: '^4.0.0' } }) });
    try { assert.deepStrictEqual(scan(root).plugins, {}); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 2026-12-08: a TypeScript + SQLite project was told the stack has no SQLite skill. The sqlite skill is suggested on
// the npm drivers a Node or Expo app declares and on a Prisma schema with the sqlite provider; a Postgres Prisma
// schema, or a package that only shares a prefix, suggests nothing.
test('the sqlite skill is suggested on a Node driver or a Prisma sqlite schema, and on nothing near them', () => {
    const cases: [Record<string, string>, RegExp][] = [
        [{ 'package.json': JSON.stringify({ dependencies: { 'sql.js': '^1.10.0' } }) }, /^sql\.js in package\.json$/],
        [{ 'web/package.json': JSON.stringify({ dependencies: { '@sqlite.org/sqlite-wasm': '^3.46.0' } }) }, /^@sqlite\.org\/sqlite-wasm in web\/package\.json$/],
        [{ 'package.json': JSON.stringify({ dependencies: { '@libsql/client': '^0.14.0' } }) }, /^@libsql\/client in package\.json$/],
        [{ 'package.json': JSON.stringify({ dependencies: { libsql: '^0.4.0' } }) }, /^libsql in package\.json$/],
        [{ 'app/package.json': JSON.stringify({ dependencies: { 'expo-sqlite': '^15.0.0' } }) }, /^expo-sqlite in app\/package\.json$/],
        [{ 'src/db.ts': "import { DatabaseSync } from 'node:sqlite';\n" }, /^node:sqlite import in src\/db\.ts$/],
        [{ 'lib/store.cjs': 'const { DatabaseSync } = require("node:sqlite");\n' }, /^node:sqlite import in lib\/store\.cjs$/],
        [{ 'prisma/schema.prisma': 'datasource db {\n  provider = "sqlite"\n  url      = "file:./dev.db"\n}\n' }, /^Prisma schema with the sqlite provider in prisma\/schema\.prisma$/],
        [{ 'prisma/schema/user.prisma': 'model User {\n  id Int @id\n}\n', 'prisma/schema/db.prisma': 'datasource db {\n  provider = "sqlite"\n}\n' }, /^Prisma schema with the sqlite provider in prisma\/schema\/db\.prisma$/],
    ];
    for (const [files, want] of cases)
    {
        const root = pluginTree(files);
        try { assert.match(scan(root).skills.sqlite || '', want, JSON.stringify(files)); }
        finally { fs.rmSync(root, { recursive: true, force: true }); }
    }
    for (const files of [{ 'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n}\n' },
        { 'prisma/schema.prisma': 'datasource db {\n  // provider = "sqlite"\n  provider = "postgresql"\n}\n' },
        { 'package.json': JSON.stringify({ dependencies: { 'sql.js-httpvfs': '^0.8.0', 'libsql-stateless': '^2.0.0' } }) },
        { 'src/db.ts': "import sqlite3 from 'node:sqlite3-shim';\nconst note = 'node:sqlite';\n" }])
    {
        const root = pluginTree(files);
        try { assert.strictEqual(scan(root).skills.sqlite, undefined, JSON.stringify(files)); }
        finally { fs.rmSync(root, { recursive: true, force: true }); }
    }
});

// The lint checks catalog names and labels, not regex syntax - a regex that does not compile must
// skip its one signal with a named warning instead of killing the whole scan.
test('a catalog regex that does not compile is skipped with a named warning, the scan still completes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evscan-badre-'));
    const catalogFile = path.join(root, 'catalog.json');
    try
    {
        fs.writeFileSync(path.join(root, 'nx.json'), '{}');
        fs.writeFileSync(catalogFile, JSON.stringify({ skills: { csharp: { content: [{ glob: 'Program.cs', regex: '(', label: 'broken' }] }, nx: { files: ['nx.json'] } } }));
        const r = spawnSync(process.execPath, [SCRIPT, '--root', root, '--catalog', catalogFile], { encoding: 'utf8' });
        assert.strictEqual(r.status, 0, r.stderr);
        assert.match(r.stderr, /invalid regex/, 'the bad signal is named');
        assert.match(JSON.parse(r.stdout).found.skills.nx, /nx\.json/, 'the other signals still match');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('every reported path uses forward slashes, on every platform', () =>
{
    // `path.relative` returns the NATIVE separator, so the same project reported
    // `MassTransit in src\Api\Api.csproj` on Windows and `src/Api/Api.csproj` everywhere else.
    // That string is the evidence reason the guided walk shows the user and attributes a selection
    // by, so it must not change shape with the machine. Caught by running the suite on
    // windows-latest for the first time.
    const root = buildFixture();
    const hits = JSON.stringify(scan(root));
    assert.ok(/src\/Api\/Api\.csproj/.test(hits), 'the reported path is posix-style');
    assert.ok(!/[A-Za-z0-9]\\\\[A-Za-z0-9]/.test(hits), 'no native separator survives into a reported path');
});

// 2026-11-10 (the user's report on 3.9.2): the shell's cwd had drifted to a folder above the project, so `--root .`
// read another project's manifests (sqlite, csharp-lsp from a child folder) with no word of it. The scan names the root
// it read and warns on a nested repo or a root below a repo's top; the found map is unchanged.
{
    const git = (cwd: string, ...a: string[]) => run('git', ['-C', cwd, ...a], { encoding: 'utf8' });
    const scanOut = (root: string) =>
    {
        const out = path.join(fs.mkdtempSync(path.join(TMP, 'evscan-out-')), 'found.json');
        const r = run(process.execPath, [SCRIPT, '--root', root, '--catalog', CATALOG, '--out', out], { encoding: 'utf8' });
        return { r, lines: r.stdout.split('\n').filter(Boolean), found: JSON.parse(fs.readFileSync(out, 'utf8')).found };
    };
    const nestedRoot = () =>
    {
        const root = fs.mkdtempSync(path.join(TMP, 'evscan-nest-'));
        fs.mkdirSync(path.join(root, 'child', '.git'), { recursive: true });
        fs.writeFileSync(path.join(root, 'child', 'app.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="8.0.0" />\n  </ItemGroup>\n</Project>\n');
        return root;
    };

    test('scan names its root and warns on signals from a nested repo; the found map is unchanged', () =>
    {
        const root = nestedRoot();
        const { r, lines, found } = scanOut(root);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.strictEqual(lines[0], `root: ${fs.realpathSync.native(root)}`);
        assert.ok(lines.includes('!! scan-evidence: signals from nested repos child - each is its own project; check --root'), r.stdout);
        // captured from the scan before this change
        assert.deepStrictEqual(found, { skills: { 'dotnet-data-access': 'Microsoft.EntityFrameworkCore.Sqlite in child/app.csproj', sqlite: 'Microsoft.EntityFrameworkCore.Sqlite in child/app.csproj' }, mcps: {}, plugins: { 'csharp-lsp': 'child/app.csproj present' } });
    });

    test('a workspace root reads its child projects with no nested-repo warning', () =>
    {
        const root = nestedRoot();
        putWorkspace(root, { role: 'root' });
        const { lines } = scanOut(root);
        assert.deepStrictEqual(lines.filter((l) => l.startsWith('!!') && l.includes('nested repos')), []);
    });

    // Final review (2026-11-10, Important 2): init writes the role at its install step, after this scan, so a first-time Root
    // answer reaches the scan as --role root - the role file is not there yet.
    test('a Root answer passed as --role root before the role is written: no nested-repo warning', () =>
    {
        const scanWith = (root: string, extra: string[]) =>
        {
            const r = run(process.execPath, [SCRIPT, '--root', root, '--catalog', CATALOG, ...extra], { encoding: 'utf8' });
            return r.stderr.split('\n').filter((l) => l.startsWith('!!') && l.includes('nested repos'));
        };
        const root = nestedRoot();
        assert.deepStrictEqual(scanWith(root, ['--role', 'root']), []);
        assert.match(scanWith(root, ['--role', 'standalone']).join('\n'), /signals from nested repos child/, 'a Standalone answer still warns');
        assert.match(scanWith(root, []).join('\n'), /signals from nested repos child/, 'no answer: as before');
    });

    test('a root below a repo top is named; the repo top itself is not, whatever path spells it', () =>
    {
        const repo = fs.mkdtempSync(path.join(TMP, 'evscan-repo-'));
        git(repo, 'init', '-q');
        fs.mkdirSync(path.join(repo, 'sub'));
        fs.writeFileSync(path.join(repo, 'sub', 'package.json'), '{}');
        const below = scanOut(path.join(repo, 'sub'));
        const top = git(repo, 'rev-parse', '--show-toplevel').stdout.trim();
        assert.ok(below.lines.includes(`!! scan-evidence: ${fs.realpathSync.native(path.join(repo, 'sub'))} is below the repo ${top} - is --root the project?`), below.r.stdout);
        // os.tmpdir() is a symlinked path on macOS (/var -> /private/var): the top spelled either way warns nothing
        for (const spelled of [repo, fs.realpathSync.native(repo)])
            assert.deepStrictEqual(scanOut(spelled).lines.filter((l) => l.startsWith('!!')), [], spelled);
        if (process.platform !== 'win32')
        {
            const link = path.join(fs.mkdtempSync(path.join(TMP, 'evscan-link-')), 'r');
            fs.symlinkSync(repo, link);
            assert.deepStrictEqual(scanOut(link).lines.filter((l) => l.startsWith('!!')), [], 'a symlinked top');
        }
    });

    test('without --out stdout stays the JSON alone; the root line goes to stderr', () =>
    {
        const root = nestedRoot();
        const r = run(process.execPath, [SCRIPT, '--root', root, '--catalog', CATALOG], { encoding: 'utf8' });
        assert.ok(JSON.parse(r.stdout).found, 'stdout parses as the payload');
        assert.match(r.stderr, /^root: /m);
        assert.match(r.stderr, /^!! scan-evidence: signals from nested repos child/m);
    });
}

test('an EF reference in a test project alone suggests no data-access or sqlite skill', () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'evscan-tests-'));
    const put = (rel: string, text: string): void =>
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    };
    const ef = (name: string): string => `<PackageReference Include="Microsoft.EntityFrameworkCore.${name}" Version="9.0.0" />`;
    const project = (sdk: string, body: string): string => `<Project Sdk="${sdk}">\n<ItemGroup>${body}</ItemGroup>\n</Project>\n`;
    const testProject = (extra: string): string => project('Microsoft.NET.Sdk', `<PackageReference Include="xunit" Version="2.9.0" />${extra}`);
    try
    {
        put('src/Api/Api.csproj', project('Microsoft.NET.Sdk.Web', ''));
        put('tests/Api.Tests/Api.Tests.csproj', testProject(`${ef('InMemory')}${ef('Sqlite')}`));
        let found = scan(root);
        assert.equal(found.skills['dotnet-data-access'], undefined, 'EF InMemory in a test project');
        assert.equal(found.skills['sqlite'], undefined, 'EF Sqlite in a test project');

        fs.rmSync(path.join(root, 'tests'), { recursive: true });
        put('tests/Directory.Build.props', `<Project>\n<ItemGroup>${ef('InMemory')}${ef('Sqlite')}</ItemGroup>\n</Project>\n`);
        put('tests/One.Tests/One.Tests.csproj', testProject(''));
        put('tests/Two.Tests/Two.Tests.csproj', testProject(''));
        found = scan(root);
        assert.equal(found.skills['dotnet-data-access'], undefined, 'a Directory.Build.props over test projects alone');
        assert.equal(found.skills['sqlite'], undefined);

        put('Directory.Build.props', `<Project>\n<ItemGroup>${ef('SqlServer')}</ItemGroup>\n</Project>\n`);
        found = scan(root);
        assert.match(found.skills['dotnet-data-access'] ?? '', /Microsoft\.EntityFrameworkCore\.SqlServer in Directory\.Build\.props/, 'a root props over the web project too');

        fs.rmSync(path.join(root, 'Directory.Build.props'));
        put('src/Api/Api.csproj', project('Microsoft.NET.Sdk.Web', ef('SqlServer')));
        assert.match(scan(root).skills['dotnet-data-access'] ?? '', /SqlServer in src\/Api\/Api\.csproj/, 'the web project itself');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a package.json saved with a byte order mark is read, and one that holds null names no package', () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'evscan-bom-'));
    fs.mkdirSync(path.join(root, 'web'));
    fs.writeFileSync(path.join(root, 'package.json'), 'null');
    fs.writeFileSync(path.join(root, 'web', 'package.json'), `\uFEFF${JSON.stringify({ dependencies: { '@angular/material': '^17.0.0' } })}`);
    assert.match(scan(root).skills['angular-material'] ?? '', /@angular\/material in web\/package\.json/);
});
