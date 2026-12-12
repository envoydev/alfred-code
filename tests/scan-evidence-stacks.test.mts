// The stack list (scan-evidence-stacks/): each marker, the .NET kinds `dotnetProjects` gives a csproj, and what `scan-evidence.js` prints.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectStacks, folderList, mergeReports, underFolder } from '../scripts/scan-evidence-stacks/detect.mts';
import { readStackFacts } from '../scripts/scan-evidence-stacks/effects.mts';
import type { DotnetProject, StackFacts } from '../scripts/scan-evidence-stacks/types.mts';

const SCAN = path.join(import.meta.dirname, '..', 'scripts', 'scan-evidence.js');
const CATALOG = path.join(import.meta.dirname, '..', 'meta', 'evidence.json');

const facts = (over: Partial<StackFacts>): StackFacts => ({ files: [], dotnet: [], manifests: [], packageJsons: [], ...over });
const project = (kind: string, over: Partial<DotnetProject> = {}): DotnetProject => ({ rel: 'src/App/App.csproj', dir: 'src/App', kind, efCore: false, windowsService: false, ...over });
const stacksOf = (over: Partial<StackFacts>): string[] => detectStacks(facts(over)).stacks;

test('detectStacks reads each marker of the list', () =>
{
    assert.deepEqual(stacksOf({ dotnet: [project('web')] }), ['aspnet']);
    assert.deepEqual(stacksOf({ dotnet: [project('wpf')] }), ['wpf']);
    assert.deepEqual(stacksOf({ dotnet: [project('winforms')] }), ['winforms']);
    assert.deepEqual(stacksOf({ dotnet: [project('exe')] }), ['console']);
    assert.deepEqual(stacksOf({ dotnet: [project('worker')] }), ['console']);
    assert.deepEqual(stacksOf({ dotnet: [project('exe', { windowsService: true })] }), ['windows-service']);
    assert.deepEqual(stacksOf({ dotnet: [project('library')] }), [], 'a class library is never its own stack');
    assert.deepEqual(stacksOf({ files: ['angular.json', 'tsconfig.json', 'package.json'] }), ['web-angular'], 'a framework stack claims the TypeScript surface');
    assert.deepEqual(stacksOf({ files: ['angular.json', 'ionic.config.json'] }), ['ionic-angular']);
    assert.deepEqual(stacksOf({ files: ['Dockerfile', 'package.json', 'src/a.js'] }), ['devops', 'javascript']);
    assert.deepEqual(stacksOf({ files: ['tsconfig.json', 'package.json', 'src/a.js'] }), ['typescript'], 'typescript covers JavaScript');
    assert.deepEqual(stacksOf({ files: ['manifest.json'], manifests: [{ rel: 'manifest.json', text: '{ "manifest_version": 3 }' }] }), ['browser-extension']);
    assert.deepEqual(stacksOf({ files: ['manifest.json'], manifests: [{ rel: 'manifest.json', text: '{ "name": "x" }' }] }), []);
    assert.deepEqual(stacksOf({ dotnet: [project('library')], files: ['src/Data/Migrations/AppModelSnapshot.cs'] }), ['data']);
    assert.deepEqual(stacksOf({ dotnet: [project('library', { efCore: true })] }), ['data'], 'an EF Core reference is data');
    assert.deepEqual(stacksOf({ files: ['db/migrations/001.sql'] }), [], 'SQL files alone are no data stack');
    assert.deepEqual(stacksOf({}), []);
});

test('a test project is never its own stack, an Exe one included', () =>
{
    assert.deepEqual(stacksOf({ dotnet: [project('web', { rel: 'src/Api/Api.csproj' }), project('test', { rel: 'tests/Api.Tests/Api.Tests.csproj' })] }), ['aspnet']);
    assert.deepEqual(stacksOf({ dotnet: [project('test', { windowsService: true })] }), [], 'a test project that names a service is still a test');
});

test('a repo of .NET libraries only says so: no stack, and the surface is to be asked', () =>
{
    assert.deepEqual(detectStacks(facts({ dotnet: [project('library'), project('library', { rel: 'src/B/B.csproj', dir: 'src/B' }), project('test', { rel: 'tests/T.csproj', dir: 'tests' })] })), { stacks: [], dotnetLibrariesOnly: true, folders: {} });
    assert.equal(detectStacks(facts({ dotnet: [project('library'), project('wpf')] })).dotnetLibrariesOnly, false, 'an app beside the libraries is the surface');
    assert.equal(detectStacks(facts({ dotnet: [project('test')] })).dotnetLibrariesOnly, false, 'a test project alone is no library');
    assert.equal(detectStacks(facts({})).dotnetLibrariesOnly, false);
    assert.equal(mergeReports([{ stacks: [], dotnetLibrariesOnly: true, folders: {} }, { stacks: ['aspnet'], dotnetLibrariesOnly: false, folders: { aspnet: ['.'] } }]).dotnetLibrariesOnly, false);
    assert.deepEqual(mergeReports([{ stacks: ['aspnet'], dotnetLibrariesOnly: false, folders: { aspnet: ['a'] } }, { stacks: ['aspnet', 'data'], dotnetLibrariesOnly: false, folders: { aspnet: ['b'], data: ['b'] } }]).stacks, ['aspnet', 'data']);
});

function repo(files: Record<string, string>): string
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stacks-scan-'));
    execFileSync('git', ['init', '-q', root]);
    for (const [rel, text] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}

const WEB = '<Project Sdk="Microsoft.NET.Sdk.Web">\n<ItemGroup><PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="9.0.0" /></ItemGroup>\n</Project>\n';
const XUNIT_V3 = '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>\n<ItemGroup><PackageReference Include="xunit.v3" Version="1.0.0" /></ItemGroup>\n</Project>\n';

function scanned(root: string): { stacks: string[]; dotnetLibrariesOnly?: boolean; stdout: string }
{
    const out = path.join(root, '..', `${path.basename(root)}-found.json`);
    const stdout = execFileSync(process.execPath, [SCAN, '--root', root, '--catalog', CATALOG, '--out', out], { encoding: 'utf8' });
    const json = JSON.parse(fs.readFileSync(out, 'utf8')) as { stacks: string[]; dotnetLibrariesOnly?: boolean };
    fs.rmSync(out, { force: true });
    return { ...json, stdout };
}

test('scan-evidence prints the stacks in found.json and on a stacks: line - an xunit v3 Exe test project is no console', () =>
{
    const root = repo({ 'src/Api/Api.csproj': WEB, 'tests/Api.Tests/Api.Tests.csproj': XUNIT_V3 });
    try
    {
        const result = scanned(root);
        assert.deepEqual(result.stacks, ['aspnet', 'data']);
        assert.match(result.stdout, /^stacks: aspnet, data$/m);
        assert.equal(result.dotnetLibrariesOnly, undefined);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scan-evidence reads a ServiceBase inheritor as a windows service, not a console app', () =>
{
    const root = repo({ 'src/Svc/Svc.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>\n</Project>\n', 'src/Svc/Service.cs': 'public class Service : System.ServiceProcess.ServiceBase { }\n' });
    try { assert.deepEqual(scanned(root).stacks, ['windows-service']); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scan-evidence on a repo of .NET libraries prints no stack and the ask for the surface', () =>
{
    const root = repo({ 'src/Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n</Project>\n', 'src/Lib.Tests/Lib.Tests.csproj': XUNIT_V3 });
    try
    {
        const result = scanned(root);
        assert.deepEqual(result.stacks, []);
        assert.equal(result.dotnetLibrariesOnly, true);
        assert.match(result.stdout, /^stacks: none$/m);
        assert.match(result.stdout, /^!! scan-evidence: every \.NET project here is a class library - ask which surface/m);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- Fix round 2 (review-h4-r1.md) ----

const SETUP = path.join(import.meta.dirname, '..', 'setup-plugin');

test('R1: a standalone Blazor WebAssembly repo is asked for its surface, as the old prose read it', () =>
{
    assert.deepEqual(detectStacks(facts({ dotnet: [project('blazor')] })), { stacks: [], dotnetLibrariesOnly: true, folders: {} });
    assert.equal(detectStacks(facts({ dotnet: [project('blazor'), project('web', { rel: 'src/Host/Host.csproj', dir: 'src/Host' })] })).dotnetLibrariesOnly, false, 'a web host beside it is the surface');
    const root = repo({ 'src/Client/Client.csproj': '<Project Sdk="Microsoft.NET.Sdk.BlazorWebAssembly">\n</Project>\n' });
    try
    {
        const result = scanned(root);
        assert.equal(result.dotnetLibrariesOnly, true);
        assert.match(result.stdout, /^!! scan-evidence: every \.NET project here is a class library/m);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R2: a plain Angular app beside an Ionic one reports web-angular too', () =>
{
    assert.deepEqual(stacksOf({ files: ['apps/mobile/angular.json', 'apps/mobile/ionic.config.json', 'apps/admin/angular.json'] }), ['ionic-angular', 'web-angular']);
    assert.deepEqual(stacksOf({ files: ['apps/mobile/angular.json', 'apps/mobile/capacitor.config.ts'] }), ['ionic-angular'], 'an Ionic app alone');
    assert.deepEqual(stacksOf({ files: ['angular.json', 'ionic.config.json', 'projects/lib/angular.json'] }), ['ionic-angular'], 'an Angular file under the Ionic root is the same app');
    assert.deepEqual(stacksOf({ files: ['angular.json', 'projects/mobile/capacitor.config.ts'] }), ['ionic-angular'], 'an Ionic shell below the one root angular.json is that workspace (N1)');
});

test('R3: a TypeScript surface outside every framework folder is a stack beside the framework', () =>
{
    assert.deepEqual(stacksOf({ files: ['apps/web/angular.json', 'apps/web/tsconfig.json', 'tools/tsconfig.json'] }), ['web-angular', 'typescript']);
    assert.deepEqual(stacksOf({ files: ['apps/web/angular.json', 'apps/web/tsconfig.json', 'apps/web/e2e/tsconfig.json'] }), ['web-angular'], 'the framework app own configs');
    assert.deepEqual(stacksOf({ files: ['angular.json', 'tsconfig.json', 'scripts/tsconfig.json'] }), ['web-angular'], 'under a root framework, left to the user');
    assert.deepEqual(stacksOf({ files: ['tsconfig.json', 'apps/web/angular.json'] }), ['web-angular'], 'a root config over a nested framework app is left to the user');
});

test('R4: an <Sdk Name="Microsoft.NET.Sdk.Web"/> element reads as a web project', () =>
{
    const root = repo({ 'src/Api/Api.csproj': '<Project>\n<Sdk Name="Microsoft.NET.Sdk.Web" />\n</Project>\n' });
    try
    {
        const result = scanned(root);
        assert.deepEqual(result.stacks, ['aspnet']);
        assert.equal(result.dotnetLibrariesOnly, undefined);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('H1: the libraries-only and TypeScript notes name an ask each flow has', () =>
{
    const detection = fs.readFileSync(path.join(SETUP, 'references', 'stack-detection.md'), 'utf8');
    const init = fs.readFileSync(path.join(SETUP, 'references', 'init-install.md'), 'utf8');
    const validate = fs.readFileSync(path.join(SETUP, 'commands', 'validate.md'), 'utf8');
    assert.match(detection, /'Add stacks'/);
    assert.match(detection, /'Dispute'/);
    assert.match(init, /- 'Add stacks'/, 'init has the option the note names');
    assert.match(validate, /- 'Dispute'/, 'validate has the option the note names');
    assert.doesNotMatch(validate, /'Add stacks'/);
});

test('H2: a ServiceBase inheritor counts for its own project folder, not a root project', () =>
{
    const exe = '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>\n</Project>\n';
    const root = repo({ 'Root.csproj': exe, 'Svc/Svc.csproj': exe, 'Svc/S.cs': 'public class S : ServiceBase { }\n' });
    try { assert.deepEqual(scanned(root).stacks, ['console', 'windows-service']); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('H3: the scan names the folder of each stack, beside the unchanged stacks: line', () =>
{
    const root = repo({ 'src/Api/Api.csproj': WEB, 'apps/admin/angular.json': '{}', 'Dockerfile': 'FROM x\n' });
    try
    {
        const result = scanned(root) as ReturnType<typeof scanned> & { stackFolders: Record<string, string[]> };
        assert.match(result.stdout, /^stacks: aspnet, data, web-angular, devops$/m);
        assert.match(result.stdout, /^stack at: aspnet=src\/Api$/m);
        assert.match(result.stdout, /^stack at: web-angular=apps\/admin$/m);
        assert.match(result.stdout, /^stack at: devops=\.$/m);
        assert.deepEqual(result.stackFolders['web-angular'], ['apps/admin']);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('H3: a joined child folders are named from the project root', () =>
{
    assert.deepEqual(underFolder({ stacks: ['aspnet'], dotnetLibrariesOnly: false, folders: { aspnet: ['.', 'src/Api'] } }, 'apps/child').folders, { aspnet: ['apps/child', 'apps/child/src/Api'] });
    const merged = mergeReports([{ stacks: ['aspnet'], dotnetLibrariesOnly: false, folders: { aspnet: ['a'] } }, { stacks: ['aspnet'], dotnetLibrariesOnly: false, folders: { aspnet: ['b', 'a'] } }]);
    assert.deepEqual(merged.folders, { aspnet: ['a', 'b'] });
});

test('H2: readStackFacts keeps a nested project service out of its parent project', () =>
{
    const exe = '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>\n</Project>\n';
    const root = repo({ 'A/A.csproj': exe, 'A/B/B.csproj': exe, 'A/B/S.cs': 'class S : ServiceBase { }\n' });
    try
    {
        const files = ['A/A.csproj', 'A/B/B.csproj', 'A/B/S.cs'].map((rel) => path.join(root, rel));
        const rows = [{ rel: 'A/A.csproj', dir: 'A', kind: 'exe' }, { rel: 'A/B/B.csproj', dir: 'A/B', kind: 'exe' }];
        assert.deepEqual(readStackFacts(root, files, rows).dotnet.map((p) => [p.rel, p.windowsService]), [['A/A.csproj', false], ['A/B/B.csproj', true]]);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// N2 (review-h4-r2): the folders were joined with ',' as they are, so a folder named 'a,b' read as two.
test('a stack at folder holding a comma or a quote is written as a JSON string, every other one as it is', () =>
{
    assert.equal(folderList(['.', 'pkg/a']), '.,pkg/a');
    assert.equal(folderList(['apps/a,b', 'x']), '"apps/a,b",x');
    assert.equal(folderList(['say "hi"']), '"say \\"hi\\""');
    assert.equal(folderList([]), '');
});

// Deferred from the H4 review: a Capacitor or Ionic shell over React or Vue read as ionic-angular, and a test project's
// EF Core reference (InMemory, SQLite for tests) read as a data stack.
test('an Ionic or Capacitor shell with no angular.json at, above or below it is no ionic-angular', () =>
{
    assert.deepEqual(stacksOf({ files: ['capacitor.config.ts', 'tsconfig.json', 'package.json'] }), ['typescript'], 'a React or Vue Capacitor app');
    assert.deepEqual(stacksOf({ files: ['ionic.config.json', 'package.json', 'src/main.js'] }), ['javascript'], 'an Ionic Vue app in JavaScript');
    assert.deepEqual(stacksOf({ files: ['apps/web/capacitor.config.ts', 'apps/admin/angular.json'] }), ['web-angular'], 'an Angular app beside it stays its own');
    assert.deepEqual(stacksOf({ files: ['angular.json', 'capacitor.config.ts'] }), ['ionic-angular'], 'with Angular it is still ionic-angular');
});

test('an EF Core reference in a test project alone is no data stack', () =>
{
    const test = project('test', { rel: 'tests/App.Tests/App.Tests.csproj', dir: 'tests/App.Tests', efCore: true });
    assert.deepEqual(stacksOf({ dotnet: [project('web'), test] }), ['aspnet'], 'EF InMemory in the tests');
    assert.deepEqual(stacksOf({ dotnet: [project('web', { efCore: true }), test] }), ['aspnet', 'data'], 'the app itself still is');
});

test('a csproj that imports Sdk.props with a web SDK is aspnet', () =>
{
    const imported = (attrs: string): string => `<Project>\n<Import ${attrs} />\n<PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup>\n</Project>\n`;
    const root = repo({ 'src/Api/Api.csproj': imported('Project="Sdk.props" Sdk="Microsoft.NET.Sdk.Web"') });
    const swapped = repo({ 'src/Api/Api.csproj': imported('Sdk="Microsoft.NET.Sdk.Web" Project="Sdk.props"') });
    const bare = repo({ 'src/Api/Api.csproj': imported('Project="Sdk.props"') });
    try
    {
        assert.deepEqual(scanned(root).stacks, ['aspnet']);
        assert.deepEqual(scanned(swapped).stacks, ['aspnet'], 'the attributes in the other order');
        assert.equal(scanned(bare).dotnetLibrariesOnly, true, 'an import with no Sdk stays a library');
    }
    finally { for (const dir of [root, swapped, bare]) fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a ServiceBase linked in with Compile Include makes a windows service', () =>
{
    const exe = (include: string): string => `<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>\n<ItemGroup><Compile Include="${include}" /></ItemGroup>\n</Project>\n`;
    const service = 'public class Service : System.ServiceProcess.ServiceBase { }\n';
    const linked = repo({ 'src/Svc/Svc.csproj': exe('..\\Shared\\Service.cs'), 'src/Shared/Service.cs': service });
    const unread = repo({
        'app/Svc/Svc.csproj': exe('..\\..\\outside.cs'), 'outside.cs': service,
        'app/Glob/Glob.csproj': exe('..\\Shared\\*.cs'), 'app/Dyn/Dyn.csproj': exe('$(SharedDir)\\Service.cs'), 'app/Shared/Service.cs': service,
    });
    // the scanned root is the 'app' folder: the link to 'outside.cs' resolves above it
    try
    {
        assert.deepEqual(scanned(linked).stacks, ['windows-service']);
        assert.deepEqual(scanned(path.join(unread, 'app')).stacks, ['console'], 'an outside-root link, a glob and a property are not read');
    }
    finally { for (const dir of [linked, unread]) fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a TypeScript package below an Angular workspace is its own typescript surface', () =>
{
    const angular = ['angular.json', 'tsconfig.json'];
    const own = (rel: string, text: string) => ({ rel, text });
    const withFunctions = detectStacks(facts({
        files: [...angular, 'functions/package.json', 'functions/tsconfig.json'],
        packageJsons: [own('functions/package.json', '{ "dependencies": { "firebase-functions": "^6.0.0" } }')],
    }));
    assert.deepEqual(withFunctions.stacks, ['web-angular', 'typescript']);
    assert.deepEqual(withFunctions.folders['typescript'], ['functions']);
    assert.deepEqual(stacksOf({ files: [...angular, 'e2e/tsconfig.json'] }), ['web-angular'], 'an e2e folder of the same workspace has no package.json of its own');
    assert.deepEqual(stacksOf({
        files: [...angular, 'projects/lib/package.json', 'projects/lib/tsconfig.json'],
        packageJsons: [own('projects/lib/package.json', '{ "peerDependencies": { "@angular/core": "^19.0.0" } }')],
    }), ['web-angular'], 'a library project that names a framework package is the workspace');
    assert.deepEqual(stacksOf({
        files: [...angular, 'functions/package.json', 'functions/tsconfig.json'],
        packageJsons: [own('functions/package.json', 'not json at all')],
    }), ['web-angular', 'typescript'], 'a package.json that is not JSON is still tested as text');
});
