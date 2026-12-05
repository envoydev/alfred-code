// THE PROFILE FIXTURE - one throwaway project per tech profile, installed from THIS working tree the way a user's
// setup installs it, so the system audit (repo-audit-system) maps what a fresh session there is sent. Six steps
// with a separate account dir each are where a hand-run goes wrong (measured 2026-10-16: the installer took the
// RELEASED core from GitHub until the export was registered as the marketplace first), so they live here once.
//
//   node scripts/profile-fixture.mts <profile> <workdir> [--export <dir>] [--scope project|user|local] [--dry-run]
//   node scripts/profile-fixture.mts --clean <workdir>
//
// <profile> is a `stacks` key of meta/recommendations.json, or `bare`. Writes <workdir>/<profile>/project (the
// stack's marker files, a git repo), <workdir>/<profile>/account (an isolated CLAUDE_CONFIG_DIR - nothing reaches the
// real plugin registry) and shares <workdir>/home (HOME, so the memory server's model downloads once). The export is
// `scripts/clean-export.mts` of this tree, made once under <workdir>/export unless --export names one. --dry-run writes
// the project and its selection and prints the two external commands instead of running them. --scope is the
// installer's own (default project): `user` enables the plugins in the isolated account's settings, `local` in
// the project's settings.local.json. --clean deletes the test data a run left in <workdir> - each profile's fixture,
// the export and the shared home - and prints `removed:` and `left:`; the audit's results live elsewhere and stay.
//
// The catalog left this repo on 2026-11-14 (envoydev/plugins-marketplaces), so the export carries the core's manifest
// and no marketplace. standInCatalog writes a one-entry `envoydev` catalog into the export, the core sourced from its
// root, so the marketplace add registers this tree under the key the installer looks for. Never into a git checkout.
import { spawnSync } from 'node:child_process';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnCommand } from './install/runtime.mts';

type Files = Record<string, string>;
// The keys of meta/recommendations.json this file reads: the always seed and each stack's, each layer a list of names.
interface Recommendations { always?: Record<string, unknown>; stacks?: Record<string, Record<string, unknown>> }
interface FixtureOptions { exportDir?: string | undefined; scope?: string | undefined; dryRun?: boolean; out?: (line: string) => void }

const require = createRequire(import.meta.url);

const ROOT = path.join(import.meta.dirname, '..');

const pkg = (scripts: Record<string, string>, deps: Record<string, string> = {}) => `${JSON.stringify({ name: 'fixture', version: '1.0.0', private: true, scripts, dependencies: deps }, null, 2)}\n`;
const csproj = (sdk: string, props = '', items = '') => `<Project Sdk="${sdk}">\n  <PropertyGroup>\n    <TargetFramework>net9.0</TargetFramework>\n${props ? `    ${props}\n` : ''}  </PropertyGroup>\n${items ? `  <ItemGroup>\n    ${items}\n  </ItemGroup>\n` : ''}</Project>\n`;
const TSCONFIG = '{ "compilerOptions": { "strict": true, "target": "ES2022" } }\n';
const PROGRAM = 'Console.WriteLine("fixture");\n';
const ANGULAR: Files = {
    'package.json': pkg({ build: 'ng build', test: 'ng test' }, { '@angular/core': '^20.0.0' }),
    'angular.json': '{ "version": 1, "projects": { "fixture": { "projectType": "application", "root": "" } } }\n',
    'tsconfig.json': TSCONFIG,
    'src/app/app.component.ts': "import { Component } from '@angular/core';\n\n@Component({ selector: 'app-root', template: '' })\nexport class AppComponent {}\n",
};
// The least each stack's detection (init-install.md step 3) needs to read the project as that stack.
export const MARKERS: Record<string, Files> = {
    bare: { 'README.md': '# Fixture\n\nA project with no stack marker.\n' },
    typescript: { 'package.json': pkg({ build: 'tsc', test: 'node --test' }), 'tsconfig.json': TSCONFIG, 'src/index.ts': 'export const answer = 42;\n' },
    javascript: { 'package.json': pkg({ test: 'node --test' }), 'src/index.js': "'use strict';\nmodule.exports = { answer: 42 };\n" },
    'web-angular': ANGULAR,
    'ionic-angular': { ...ANGULAR, 'ionic.config.json': '{ "name": "fixture", "type": "angular" }\n', 'capacitor.config.ts': "export default { appId: 'dev.fixture', appName: 'fixture', webDir: 'www' };\n" },
    'browser-extension': { 'package.json': pkg({ build: 'tsc', test: 'node --test' }), 'tsconfig.json': TSCONFIG, 'manifest.json': '{ "manifest_version": 3, "name": "fixture", "version": "1.0.0" }\n', 'src/background.ts': 'export {};\n' },
    aspnet: { 'src/Api/Api.csproj': csproj('Microsoft.NET.Sdk.Web'), 'src/Api/Program.cs': 'var app = WebApplication.CreateBuilder(args).Build();\napp.Run();\n' },
    console: { 'src/App/App.csproj': csproj('Microsoft.NET.Sdk', '<OutputType>Exe</OutputType>'), 'src/App/Program.cs': PROGRAM },
    'windows-service': { 'src/Svc/Svc.csproj': csproj('Microsoft.NET.Sdk.Worker', '<OutputType>Exe</OutputType>', '<PackageReference Include="Microsoft.Extensions.Hosting.WindowsServices" Version="9.0.0" />'), 'src/Svc/Program.cs': PROGRAM },
    wpf: { 'src/Desk/Desk.csproj': csproj('Microsoft.NET.Sdk', '<OutputType>WinExe</OutputType><UseWPF>true</UseWPF>'), 'src/Desk/App.xaml': '<Application x:Class="Desk.App" />\n' },
    winforms: { 'src/Forms/Forms.csproj': csproj('Microsoft.NET.Sdk', '<OutputType>WinExe</OutputType><UseWindowsForms>true</UseWindowsForms>'), 'src/Forms/Program.cs': PROGRAM },
    data: { 'src/Data/Data.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="10.0.0" />\n  </ItemGroup>\n</Project>\n', 'src/Data/Migrations/AppDbContextModelSnapshot.cs': '// EF Core model snapshot\n', 'db/schema.sql': 'CREATE TABLE item (id INTEGER PRIMARY KEY, name TEXT NOT NULL);\n' },
    devops: { Dockerfile: 'FROM node:22-alpine\n', '.github/workflows/ci.yml': 'name: ci\non: push\njobs: {}\n' },
};

// The raw selection setup's walk would accept with every row kept: the always seed plus the profile's own.
export function selectionFor(recs: Recommendations, profile: string): Record<string, string[]>
{
    const out: Record<string, string[]> = {};
    const seeds = [recs.always || {}, profile === 'bare' ? {} : ((recs.stacks || {})[profile] || {})];
    for (const seed of seeds)
        for (const [layer, names] of Object.entries(seed))
            if (Array.isArray(names)) out[layer] = [...new Set([...(out[layer] || []), ...(names as string[])])];
    return out;
}

function writeFiles(root: string, files: Files): void
{
    for (const [rel, body] of Object.entries(files))
    {
        const p = path.join(root, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, body);
    }
}

// One step's command: spawned with the fixture's env, its output kept in the step's log for the report.
function step(name: string, cmd: string, args: readonly string[], { cwd, env, log }: { cwd: string; env: NodeJS.ProcessEnv; log: string }): void
{
    // Node itself is started as itself; anything else through the one spawn route (M6), where a Windows `claude.cmd` is
    // resolved and escaped, never handed to a shell. That route resolves a bare name on PATH, so an absolute node.exe
    // would come back 'not found' (the gate's Windows leg, 2026-10-16).
    const opts = { cwd, env, encoding: 'utf8' as const, timeout: 15 * 60 * 1000 };
    const r = cmd === process.execPath ? spawnSync(process.execPath, args, opts) : spawnCommand(cmd, args, opts);
    fs.appendFileSync(log, `$ ${[cmd, ...args].join(' ')}\n${r.stdout || ''}${r.stderr || ''}\n[exit ${r.status}]\n\n`);
    if (r.status !== 0) throw new Error(`profile-fixture: ${name} failed (exit ${r.status}${r.error ? `, ${(r.error as NodeJS.ErrnoException).code || r.error.message}` : ''}) - see ${log}`);
}

// A one-entry `envoydev` catalog over the export's own root. The export is a throwaway copy, so the file lands nowhere
// that ships; a checkout handed in as the export is refused, since lint 49 fails a marketplace.json in the repo.
export function standInCatalog(exportDir: string): string
{
    const file = path.join(exportDir, '.claude-plugin', 'marketplace.json');
    if (fs.existsSync(file)) return file;
    if (fs.existsSync(path.join(exportDir, '.git'))) throw new Error(`profile-fixture: ${exportDir} is a git checkout - hand a clean export (scripts/clean-export.mts), the stand-in catalog is written into it`);
    const { BRAND } = require('./install/brand.mts') as typeof import('./install/brand.mts');
    const catalog = { name: BRAND.marketplace, owner: { name: 'profile-fixture' }, plugins: [{ name: BRAND.core, source: './', description: 'this working tree' }] };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`);
    return file;
}

export function fixture(profile: string, workdir: string, { exportDir = '', scope = '', dryRun = false, out = (l: string) => process.stdout.write(`${l}\n`) }: FixtureOptions = {}): { profile: string; project: string; account: string; home: string; source: string; log: string; selection: string }
{
    const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8'));
    const markers = MARKERS[profile];
    if (!markers) throw new Error(`profile-fixture: unknown profile '${profile}' - one of ${Object.keys(MARKERS).join(', ')}`);
    if (profile !== 'bare' && !(recs.stacks || {})[profile]) throw new Error(`profile-fixture: '${profile}' has markers but no stacks seed in recommendations.json`);
    workdir = path.resolve(workdir);
    const base = path.join(workdir, profile);
    const project = path.join(base, 'project');
    const account = path.join(base, 'account');
    const home = path.join(workdir, 'home');
    if (scope && !['project', 'user', 'local'].includes(scope)) throw new Error(`profile-fixture: --scope must be project, user or local, not '${scope}'`);
    if (fs.existsSync(project)) throw new Error(`profile-fixture: ${project} exists - a fixture is installed fresh; remove it first`);
    for (const d of [project, account, home]) fs.mkdirSync(d, { recursive: true });
    const log = path.join(base, 'install.log');
    fs.writeFileSync(log, '');

    let source = exportDir ? path.resolve(exportDir) : path.join(workdir, 'export');
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: account };
    for (const k of Object.keys(env)) if (/^ALFRED_CODE_/.test(k) || ['CLAUDE_PROJECT_DIR', 'CLAUDE_PLUGIN_ROOT', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'].includes(k)) delete env[k];
    if (!fs.existsSync(path.join(source, 'scripts', 'install', 'alfred-code.js')))
    {
        if (exportDir) throw new Error(`profile-fixture: --export ${exportDir} holds no scripts/install/alfred-code.js`);
        step('clean-export', process.execPath, [path.join(ROOT, 'scripts', 'clean-export.mts'), ROOT, source], { cwd: ROOT, env: process.env, log });
    }

    writeFiles(project, markers);
    step('git init', 'git', ['init', '-q'], { cwd: project, env, log });
    const raw = path.join(base, 'raw.json');
    const selection = path.join(base, 'selection.txt');
    fs.writeFileSync(raw, JSON.stringify(selectionFor(recs, profile), null, 2));
    step('stack-select', process.execPath, [path.join(source, 'scripts', 'stack-select.js'), '--selection', raw, '--emit', selection], { cwd: project, env, log });

    // The export registered as the stack's marketplace BEFORE the installer runs, so the core it installs is this
    // tree's - the installer keeps a registration it finds under its key (plugins.js stackMarket).
    const marketplaceAdd: [string, string[]] = ['claude', ['plugin', 'marketplace', 'add', source]];
    const installCommand: [string, string[]] = [process.execPath, [path.join(source, 'scripts', 'install', 'alfred-code.js'), 'install', '--source', source, '--selection', selection, ...(scope ? ['--scope', scope] : [])]];
    const commands = [marketplaceAdd, installCommand];
    if (dryRun)
    {
        out(`would write: a one-entry envoydev catalog at ${path.join(source, '.claude-plugin', 'marketplace.json')}`);
        for (const [cmd, args] of commands) out(`would run: HOME=${home} CLAUDE_CONFIG_DIR=${account} ${[cmd, ...args].join(' ')}  (in ${project})`);
    }
    else
    {
        standInCatalog(source);
        step('marketplace add', marketplaceAdd[0], marketplaceAdd[1], { cwd: project, env, log });
        step('install', installCommand[0], installCommand[1], { cwd: project, env, log });
    }
    out(`fixture: ${profile} project=${project} config-dir=${account} home=${home}`);
    out(`map it: HOME=${home} node scripts/session-surface.js ${project} --config-dir ${account} --run-hooks --listing-fraction <from the skills docs> --json`);
    return { profile, project, account, home, source, log, selection };
}

// What fixture() writes, and nothing else: a profile folder holding its install.log, the export (it carries the
// installer) and the shared home - the home only in a workdir that also holds a fixture or an export, so a folder that
// merely has a `home` in it is never taken for one. A file of anyone else's is left, and named.
const FIXTURE_PARTS = ['project', 'account', 'install.log', 'raw.json', 'selection.txt'];
// A link (an --export handed in as one, a Windows junction) goes as the link - never a walk into what it points at.
function removeEntry(p: string): void
{
    if (!fs.lstatSync(p).isSymbolicLink()) { fs.rmSync(p, { recursive: true, force: true }); return; }
    try { fs.unlinkSync(p); }
    catch { fs.rmdirSync(p); }
}
export function clean(workdir: string, { out = (l: string) => process.stdout.write(`${l}\n`) }: { out?: (line: string) => void } = {}): { removed: string[]; left: string[] }
{
    workdir = path.resolve(workdir);
    if (!fs.existsSync(workdir)) { out('removed: none'); out('left: none'); return { removed: [], left: [] }; }
    if (workdir === path.parse(workdir).root || workdir === path.resolve(os.homedir()) || fs.existsSync(path.join(workdir, '.git')))
        throw new Error(`profile-fixture: --clean refuses ${workdir} - a filesystem root, the home dir or a git checkout is no fixture workdir`);
    const entries = fs.readdirSync(workdir, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink());
    const isFixture = (name: string) => Boolean(MARKERS[name]) && fs.existsSync(path.join(workdir, name, 'install.log'));
    const isExport = (name: string) => name === 'export' && fs.existsSync(path.join(workdir, name, 'scripts', 'install', 'alfred-code.js'));
    const ours = entries.some((e) => isFixture(e.name) || isExport(e.name));
    const removed: string[] = [];
    for (const e of entries)
    {
        const p = path.join(workdir, e.name);
        if (isFixture(e.name))
        {
            for (const part of FIXTURE_PARTS) fs.rmSync(path.join(p, part), { recursive: true, force: true });
            if (!fs.readdirSync(p).length) fs.rmdirSync(p);
            removed.push(e.name);
        }
        else if (isExport(e.name) || (ours && e.name === 'home'))
        {
            removeEntry(p);
            removed.push(e.name);
        }
    }
    const left = fs.readdirSync(workdir);
    if (!left.length) fs.rmdirSync(workdir);
    out(`removed: ${removed.join(', ') || 'none'}`);
    out(`left: ${left.join(', ') || 'none'}`);
    return { removed, left };
}

export function main(argv: string[]): number
{
    const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
    if (argv[0] === '--clean')
    {
        if (argv.length !== 2) { console.error('usage: profile-fixture.mts --clean <workdir>'); return 2; }
        try { clean(String(argv[1])); return 0; }
        catch (e) { console.error((e as Error).message); return 1; }
    }
    const positional = argv.filter((a, i) => !a.startsWith('--') && !['--export', '--scope'].includes(String(argv[i - 1])));
    const [profile, workdir] = positional;
    if (positional.length !== 2 || profile === undefined || workdir === undefined)
    {
        console.error(`usage: profile-fixture.mts <profile> <workdir> [--export <dir>] [--scope project|user|local] [--dry-run] | --clean <workdir>\n  profiles: ${Object.keys(MARKERS).join(', ')}`);
        return 2;
    }
    try
    {
        fixture(profile, workdir, { exportDir: arg('--export'), scope: arg('--scope'), dryRun: argv.includes('--dry-run') });
        return 0;
    }
    catch (e)
    {
        console.error((e as Error).message);
        return 1;
    }
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) process.exitCode = main(process.argv.slice(2));
