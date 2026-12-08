// The stack list (scan-evidence-stacks/): each marker, the .NET kinds `dotnetProjects` gives a csproj, and what `scan-evidence.js` prints.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectStacks, mergeReports } from './scan-evidence-stacks/detect.mts';
import type { DotnetProject, StackFacts } from './scan-evidence-stacks/types.mts';

const SCAN = path.join(import.meta.dirname, 'scan-evidence.js');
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
    assert.deepEqual(detectStacks(facts({ dotnet: [project('library'), project('library', { rel: 'src/B/B.csproj', dir: 'src/B' }), project('test', { rel: 'tests/T.csproj', dir: 'tests' })] })), { stacks: [], dotnetLibrariesOnly: true });
    assert.equal(detectStacks(facts({ dotnet: [project('library'), project('wpf')] })).dotnetLibrariesOnly, false, 'an app beside the libraries is the surface');
    assert.equal(detectStacks(facts({ dotnet: [project('test')] })).dotnetLibrariesOnly, false, 'a test project alone is no library');
    assert.equal(detectStacks(facts({})).dotnetLibrariesOnly, false);
    assert.equal(mergeReports([{ stacks: [], dotnetLibrariesOnly: true }, { stacks: ['aspnet'], dotnetLibrariesOnly: false }]).dotnetLibrariesOnly, false);
    assert.deepEqual(mergeReports([{ stacks: ['aspnet'], dotnetLibrariesOnly: false }, { stacks: ['aspnet', 'data'], dotnetLibrariesOnly: false }]).stacks, ['aspnet', 'data']);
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
