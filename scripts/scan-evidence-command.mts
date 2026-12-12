#!/usr/bin/env node
// Deterministic evidence scan (Component A of the evidence layer): read the project's
// package manifests and catalog-named files, match them against the signal definitions in
// meta/evidence.json, and emit the `found` map the selection engine and
// the guided commands consume. Text over checked-in files only - no restore, no network.
// The conclusions are computed per run; the catalog ships only signal DEFINITIONS.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { readWorkspace, subtree } from './install/workspace.mts';
import * as children from './scan-evidence-children/merge.mts';
import * as childValues from './scan-evidence-children/constants.mts';
import { detectStacks, folderList, mergeReports, underFolder } from './scan-evidence-stacks/detect.mts';
import { countsFor, sdkOf, testRelsOf } from './scan-evidence-stacks/csproj.mts';
import { readStackFacts } from './scan-evidence-stacks/effects.mts';
import { BUILD_PROPS, LIBRARIES_ONLY_LINE, NONE_WORD, STACKS_LINE, STACK_AT_LINE } from './scan-evidence-stacks/constants.mts';
import type { StackReport } from './scan-evidence-stacks/types.mts';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./scan-evidence.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

type Layer = 'skills' | 'mcps' | 'plugins';
// a signal entry of meta/evidence.json
type Entry = { notFromTests?: boolean, packages?: string[], files?: string[], csprojContent?: { regex: string, label?: string }[], content?: { regex: string, glob: string, label?: string }[] };
type Catalog = Partial<Record<Layer, Record<string, Entry>>>;
type Found = Record<Layer, Record<string, string>>;
// a package a manifest names
type Declared = { pkg: string, rel: string, version?: unknown };
type Report = { capped?: boolean };
// `.alfred`, the data root's default (the stack's docs and its servers' data), holds no manifest of the project's.
const SKIP_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'out', '.serena', '.claude', '.alfred']);
const MAX_DEPTH = 6;
const MAX_CONTENT_BYTES = 512 * 1024;
const LAYERS: Layer[] = ['skills', 'mcps', 'plugins'];
// Every signal kind an entry may carry, in the order the scan tries them - the lint rejects any other.
export const SIGNAL_KINDS = ['packages', 'files', 'csprojContent', 'content'];
// The other keys an entry may carry: `notFromTests` drops a package a test project (or a props file over test projects alone) declares.
export const ENTRY_FLAGS = ['notFromTests'];

// A folder the cap leaves out holds something the scan would read: an entry that is no skip-listed folder, and, under
// `pruneRepos`, no `.git` (a repository of its own is left out by choice, not by the cap).
function leavesOut(dir: string, pruneRepos: boolean): boolean
{
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return false; }
    if (pruneRepos && entries.some(e => e.name === '.git')) return false;
    return entries.some(e => !(e.isDirectory() && SKIP_DIRS.has(e.name)));
}

// Inside git, the files git keeps - tracked, plus untracked it does not ignore - so an ignored tool cache (a
// mutation-test sandbox, a CLI build cache, a browser profile) is never read as a module (audit 2026-10-10,
// session 5e550034); the skip-list and the depth cap hold either way. Outside git, or where git lists nothing
// (an ignored root), the folder walk. `nested`, when given, collects each folder below the root holding a `.git` entry
// (a repo of its own, file or folder) the folder walk read into - git's own listing never enters one.
// `exclude` (root-relative posix folders) drops a path under one on the git branch and is not entered on the folder branch
// (its own `.git` still lands in `nested`). `pruneRepos` stops the folder branch at a folder below the root holding a `.git`
// entry: a repository of its own, joined, ignored or unrelated. `report`, when an object, gets `capped = true` when a file
// or folder past the depth cap was left out, so a caller can tell a cut tree from a whole one.
export function walk(root: string, nested: string[] | null = null, { exclude = [], report = null, pruneRepos = false }: { exclude?: string[] | undefined, report?: Report | null | undefined, pruneRepos?: boolean | undefined } = {}): string[]
{
    const listing = rt.spawnCommand('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
    const listed = listing && listing.status === 0 ? String(listing.stdout || '').split('\0').filter(Boolean) : [];
    if (listed.length)
    {
        return listed.filter(rel =>
        {
            const seg = rel.split('/');
            if (seg.slice(0, -1).some(d => SKIP_DIRS.has(d)) || children.underAny(rel, exclude)) return false;
            if (seg.length > MAX_DEPTH + 1) { if (report) report.capped = true; return false; }
            return true;
        }).map(rel => path.join(root, rel)).filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } }).sort();
    }
    const files: string[] = [];
    (function rec(dir: string, depth: number)
    {
        if (depth > MAX_DEPTH) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        const holdsRepo = depth > 0 && entries.some(e => e.name === '.git');
        if (nested && holdsRepo) nested.push(relPosix(root, dir));
        if (holdsRepo && pruneRepos) return;
        for (const entry of entries)
        {
            if (!entry.isDirectory()) { files.push(path.join(dir, entry.name)); continue; }
            if (SKIP_DIRS.has(entry.name)) continue;
            const below = path.join(dir, entry.name);
            if (children.underAny(relPosix(root, below), exclude))
            {
                if (nested && fs.existsSync(path.join(below, '.git'))) nested.push(relPosix(root, below));
                continue;
            }
            if (depth === MAX_DEPTH && report && leavesOut(below, pruneRepos)) report.capped = true;
            rec(below, depth + 1);
        }
    })(root, 0);
    return files.sort();
}

function readCapped(file: string): string | null
{
    try
    {
        if (fs.statSync(file).size > MAX_CONTENT_BYTES) return null;
        return fs.readFileSync(file, 'utf8');
    }
    catch { return null; }
}

// A trailing '.' (NuGet namespace) or '/' (npm scope) marks a prefix; anything else is exact.
function matchesPackage(signal: string, pkg: string): boolean
{
    return signal.endsWith('.') || signal.endsWith('/') ? pkg.startsWith(signal) : pkg === signal;
}

// Basename glob with '*' only (the catalog's file/content globs are basename patterns).
function basenameMatches(glob: string, file: string): boolean
{
    const pattern = glob.replace(/^\*\*\//, '');
    const re = new RegExp(`^${pattern.split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    return re.test(path.basename(file));
}

function isDotnetManifest(file: string): boolean
{
    const base = path.basename(file);
    return base.endsWith('.csproj') || base === 'Directory.Build.props' || base === 'Directory.Packages.props';
}

// Ordered [{pkg, rel}] across every manifest - first catalog match wins, so order is stable.
// A repo-relative path that goes into REPORTED text is written with forward slashes on every
// platform. `path.relative` hands back the native separator, so on Windows the same project
// produced `src\\Api\\Api.csproj` where every other machine produced `src/Api/Api.csproj` - the
// evidence reason the guided walk shows the user, and the string a selection is attributed by.
// The separator is presentation here, never a lookup: nothing reads these back as a path.
const relPosix = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/');

function collectPackages(root: string, files: string[]): Declared[]
{
    const out: Declared[] = [];
    for (const file of files)
    {
        const rel = relPosix(root, file);
        if (isDotnetManifest(file))
        {
            const text = readCapped(file);
            if (text === null) continue;
            // PackageReference ONLY - under central package management a Directory.Packages.props
            // <PackageVersion> pin can exist for a package no project references, so a pin alone
            // is never usage; the version-less CPM PackageReference carries the name.
            for (const tag of text.matchAll(/<PackageReference\b[^>]*>/g))
            {
                const inc = /Include="([^"]+)"/.exec(tag[0]);
                if (!inc) continue;
                const ver = /Version="([^"]+)"/.exec(tag[0]);
                out.push({ pkg: (inc[1] as string), rel, version: ver ? ver[1] : undefined });
            }
        }
        else if (path.basename(file) === 'package.json')
        {
            const text = readCapped(file);
            if (text === null) continue;
            let json;
            try { json = JSON.parse(text); }
            catch { continue; }
            for (const section of ['dependencies', 'devDependencies'])
            {
                for (const [pkg, version] of Object.entries(json[section] || {})) out.push({ pkg, rel, version });
            }
        }
    }
    return out;
}

// A catalog regex that does not compile must not take the whole scan down with a stack trace (the
// lint checks names and labels, not regex syntax): name it on stderr and skip that one signal.
function safeRegex(source: string, where: string): RegExp | null
{
    try { return new RegExp(source); }
    catch (error) { console.error(`scan-evidence: skipping ${where} - invalid regex /${source}/ (${error instanceof Error ? error.message : String(error)})`); return null; }
}

// `exclude`: folders (relative to root) whose files are dropped before anything is read - the projects below a root.
// `files`: absolute paths a caller already walked - read as they are, nothing walked again.
export function scan(root: string, catalog: Catalog, nested: string[] | null = null, { exclude = [], files: walked = null }: { exclude?: string[] | undefined, files?: string[] | null | undefined } = {}): Found
{
    const files = walked || walk(root, nested, { exclude }).filter(f => !children.underAny(relPosix(root, f), exclude));
    const packages = collectPackages(root, files);
    const dotnetManifests = files.filter(isDotnetManifest);
    const testRels = testRelsOf(dotnetProjects(root, files), files.filter(f => path.basename(f) === BUILD_PROPS).map(f => relPosix(root, f)));

    const found: Found = { skills: {}, mcps: {}, plugins: {} };
    for (const layer of LAYERS)
    {
        for (const [name, entry] of Object.entries(catalog[layer] || {}))
        {
            let hit: string | null = null;
            for (const signal of entry.packages || [])
            {
                const declared = packages.find(x => matchesPackage(signal, x.pkg) && countsFor(entry, x.rel, testRels));
                if (declared) { hit = `${declared.pkg} in ${declared.rel}`; break; }
            }
            if (!hit) for (const glob of entry.files || [])
            {
                const file = files.find(x => basenameMatches(glob, x));
                if (file) { hit = `${relPosix(root, file)} present`; break; }
            }
            if (!hit) for (const check of entry.csprojContent || [])
            {
                const re = safeRegex(check.regex, `${layer} ${name} csprojContent`);
                if (!re) continue;
                const file = dotnetManifests.find(x => { const t = readCapped(x); return t !== null && re.test(t); });
                if (file) { hit = `${check.label || check.regex} in ${relPosix(root, file)}`; break; }
            }
            if (!hit) for (const check of entry.content || [])
            {
                const re = safeRegex(check.regex, `${layer} ${name} content`);
                if (!re) continue;
                const file = files.find(x => basenameMatches(check.glob, x) && (t => t !== null && re.test(t))(readCapped(x)));
                if (file) { hit = `${check.label || check.regex} in ${relPosix(root, file)}`; break; }
            }
            if (hit) found[layer][name] = hit;
        }
    }
    return found;
}

// First integer in a version string ('^16.2.0' -> 16); null when none is parseable.
function majorOf(version: unknown): number | null
{
    const match = /\d+/.exec(String(version || ''));
    return match ? parseInt(match[0], 10) : null;
}

// Component of the judgment catalog the scan can decide deterministically: an item whose
// guidance targets a newer major than the project runs. No version found = no claim.
function findVersionConflicts(root: string, judgment: { versionConflicts?: { item: string, package: string, below: string, conflict: unknown, survives: unknown }[] }): { item: string, package: string, version: unknown, below: string, conflict: unknown, survives: unknown, rel: string }[]
{
    const packages = collectPackages(root, walk(root));
    const out: { item: string, package: string, version: unknown, below: string, conflict: unknown, survives: unknown, rel: string }[] = [];
    for (const rule of judgment.versionConflicts || [])
    {
        const declared = packages.find(x => x.pkg === rule.package && majorOf(x.version) !== null);
        const major = declared ? majorOf(declared.version) : null;
        if (declared && major !== null && major < parseInt(rule.below, 10))
        {
            out.push({ item: rule.item, package: rule.package, version: declared.version, below: rule.below, conflict: rule.conflict, survives: rule.survives, rel: declared.rel });
        }
    }
    return out;
}

// ---- The first-look scan (--orientation) ----
// The same manifests, read for what a newcomer needs first: the stack, the modules, the build / test / run commands
// and the entry points - printed as a PROVISIONAL orientation block, so a project with no architecture capture still
// starts every session with a map, for the price of one script run instead of the capture's. Every row is read from
// a manifest or from a file a manifest names that exists on disk; a convention nothing declares is never guessed.
// The marker below is what the docs engine (stack/hooks/docs-command.mts, its PROVISIONAL pattern) keys on to treat the file as stale by definition.
const PROVISIONAL = 'provisional - replaced by the architecture capture';
const ORIENTATION_CAP = 4096;
const TEST_PACKAGE = /^(Microsoft\.NET\.Test\.Sdk|xunit(\.v3)?|NUnit|MSTest(\.TestFramework)?|TUnit)$/i;
const NPM_PLACEHOLDER_TEST = /no test specified/;

function tfmLabel(tfm: string): string
{
    let match;
    if ((match = /^net(\d{2,})\.\d/.exec(tfm)) || (match = /^net([5-9])\.\d/.exec(tfm))) return `.NET ${match[1]}`;
    if ((match = /^netcoreapp(\d+\.\d+)/.exec(tfm))) return `.NET Core ${match[1]}`;
    if ((match = /^netstandard(\d+\.\d+)/.exec(tfm))) return `.NET Standard ${match[1]}`;
    if ((match = /^net(\d)(\d)(\d?)$/.exec(tfm))) return `.NET Framework ${match[1]}.${match[2]}${match[3] ? `.${match[3]}` : ''}`;
    return tfm;
}

function dotnetProjects(root: string, files: string[])
{
    const props = files.filter(f => path.basename(f) === 'Directory.Build.props').map(readCapped).filter(Boolean).join('\n');
    const inherited = /<TargetFrameworks?>([^<]+)</.exec(props);
    return files.filter(file => file.endsWith('.csproj')).map(file =>
    {
        const text = readCapped(file) || '';
        const dir = relPosix(root, path.dirname(file)) || '.';
        const sdk = sdkOf(text);
        const tfms = ((/<TargetFrameworks?>([^<]+)</.exec(text) || inherited || [])[1] || '').split(';').map(t => t.trim()).filter(Boolean);
        const refs = [...text.matchAll(/<PackageReference\b[^>]*\bInclude="([^"]+)"/g)].map(m => m[1]).filter((name): name is string => name !== undefined);
        const exe = /<OutputType>\s*(Win)?Exe\s*</i.test(text);
        const flag = (name: string): boolean => new RegExp(`<${name}>\\s*true\\s*<`, 'i').test(text);
        const test = flag('IsTestProject') || /^MSTest\.Sdk/i.test(sdk) || refs.some(r => TEST_PACKAGE.test(r));
        const aspire = flag('IsAspireHost') || /Aspire\.AppHost\.Sdk/.test(text);
        const kind = test ? 'test' : aspire ? 'aspire-host' : flag('UseWPF') ? 'wpf' : flag('UseWindowsForms') ? 'winforms'
            : /\.Sdk\.Web$/i.test(sdk) ? 'web' : /\.Sdk\.Worker$/i.test(sdk) ? 'worker' : /\.Sdk\.BlazorWebAssembly$/i.test(sdk) ? 'blazor' : exe ? 'exe' : 'library';
        const runnable = !test && (exe || ['aspire-host', 'web', 'worker', 'blazor'].includes(kind));
        const entry = runnable ? ['Program.cs', 'App.xaml'].map(n => path.join(path.dirname(file), n)).find(p => fs.existsSync(p)) : null;
        return { rel: relPosix(root, file), dir, kind, tfms, runnable, entry: entry ? relPosix(root, entry) : null };
    });
}

// The stacks a project's files show: the one stack list (`scan-evidence-stacks/`), built on `dotnetProjects`' own reading of each
// csproj, so a test project is told from an app. `files`: absolute paths already walked; none, the folder is walked here.
export function detectedStacks(root: string, { exclude = [], files: walked = null }: { exclude?: string[] | undefined, files?: string[] | null | undefined } = {}): StackReport
{
    const files = walked || walk(root, null, { exclude }).filter(f => !children.underAny(relPosix(root, f), exclude));
    return detectStacks(readStackFacts(root, files, dotnetProjects(root, files)));
}

// The manager a package is run with: its own packageManager field, else the nearest lockfile up to the root.
function packageManager(root: string, dir: string, json: { packageManager?: unknown }): string
{
    const declared = /^(npm|pnpm|yarn|bun)@/.exec(String(json.packageManager || ''));
    const manager = declared ? declared[1] : undefined;
    if (manager !== undefined) return manager;
    for (let d = dir; ; d = path.dirname(d))
    {
        for (const [file, pm] of ([['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm']] as [string, string][]))
            if (fs.existsSync(path.join(d, file))) return pm;
        if (path.relative(root, d) === '' || path.dirname(d) === d) return 'npm';
    }
}

function nodePackages(root: string, files: string[])
{
    return files.filter(file => path.basename(file) === 'package.json').map(file =>
    {
        let json;
        try { json = JSON.parse(readCapped(file) ?? 'null'); }
        catch { return null; }
        if (!json || typeof json !== 'object') return null;
        const abs = path.dirname(file);
        const dir = relPosix(root, abs);
        const deps = { ...(json.dependencies || {}), ...(json.devDependencies || {}) };
        const major = (name: string): string => { const found = majorOf(deps[name]); return found === null ? '' : ` ${found}`; };
        const frameworks = ([
            ['@angular/core', `Angular${major('@angular/core')}`], ['@ionic/angular', 'Ionic'], ['next', 'Next.js'],
            ['react', `React${major('react')}`], ['vue', 'Vue'], ['@nestjs/core', 'NestJS'], ['express', 'Express'], ['electron', 'Electron'],
        ] as [string, string][]).filter(([pkg]) => pkg in deps).map(([, label]) => label);
        const ts = 'typescript' in deps || fs.existsSync(path.join(abs, 'tsconfig.json'));
        const scripts = json.scripts && typeof json.scripts === 'object' ? json.scripts : {};
        const pm = packageManager(root, abs, json);
        const at = dir ? ` in \`${dir}/\`` : '';
        const cmd = (name: string): string | null => (typeof scripts[name] === 'string' ? `\`${pm} run ${name}\`${at}` : null);
        const run = ['start', 'dev', 'serve'].find(n => typeof scripts[n] === 'string');
        const entries: unknown[] = [];
        let ng: { projects?: Record<string, { architect?: { build?: { options?: { browser?: unknown, main?: unknown } } } } | null | undefined> } | null = null;
        try { ng = JSON.parse(readCapped(path.join(abs, 'angular.json')) ?? 'null'); }
        catch { ng = null; }
        for (const project of Object.values((ng && ng.projects) || {}))
        {
            const options = (((project || {}).architect || {}).build || {}).options || {};
            entries.push(options.browser || options.main);
        }
        entries.push(...(typeof json.bin === 'string' ? [json.bin] : Object.values(json.bin || {})), json.main);
        return {
            dir, label: [...frameworks, ts ? 'TypeScript' : 'JavaScript'].join(' + '),
            build: cmd('build'),
            test: typeof scripts.test === 'string' && !NPM_PLACEHOLDER_TEST.test(scripts.test) ? cmd('test') : null,
            run: run ? cmd(run) : null,
            entries: [...new Set(entries.filter((e): e is string => typeof e === 'string' && e !== '').map(e => path.join(abs, e)).filter(p => fs.existsSync(p)).map(p => relPosix(root, p)))],
        };
    }).filter(p => p !== null);
}

// A browser extension declares its entries in manifest.json (manifest_version is what tells it from any other).
function extensions(root: string, files: string[])
{
    return files.filter(file => path.basename(file) === 'manifest.json').map(file =>
    {
        let manifest;
        try { manifest = JSON.parse(readCapped(file) ?? 'null'); }
        catch { return null; }
        if (!manifest || typeof manifest.manifest_version !== 'number') return null;
        const abs = path.dirname(file);
        const bg = manifest.background || {};
        const popup = (manifest.action || manifest.browser_action || {}).default_popup;
        const content = ((manifest.content_scripts || [])[0] || {}).js || [];
        const entries = [bg.service_worker, ...(bg.scripts || []), popup, content[0]]
            .filter(e => typeof e === 'string' && e).map(e => path.join(abs, e)).filter(p => fs.existsSync(p)).map(p => relPosix(root, p));
        return { dir: relPosix(root, abs), version: manifest.manifest_version, entries };
    }).filter(p => p !== null);
}

// An Nx workspace (an `nx.json` at the root) declares its projects in `project.json` files: each one's own targets
// are its build / test / serve commands and its build options name the entry. A `project.json` with no `nx.json`, or
// a target only a plugin would infer, is not declared here and is never guessed.
function nxProjects(root: string, files: string[])
{
    if (!files.includes(path.join(root, 'nx.json'))) return { runner: null, projects: [] };
    let rootPkg: { packageManager?: unknown } = {};
    try { rootPkg = JSON.parse(readCapped(path.join(root, 'package.json')) ?? 'null') || {}; }
    catch { rootPkg = {}; }
    const runner = ({ npm: 'npx nx', pnpm: 'pnpm nx', yarn: 'yarn nx', bun: 'bunx nx' } as Record<string, string>)[packageManager(root, root, rootPkg)] || 'npx nx';
    const projects = files.filter(file => path.basename(file) === 'project.json').map(file =>
    {
        let project;
        try { project = JSON.parse(readCapped(file) ?? 'null'); }
        catch { return null; }
        if (!project || typeof project !== 'object') return null;
        const abs = path.dirname(file);
        const dir = relPosix(root, abs) || '.';
        const targets = project.targets && typeof project.targets === 'object' ? project.targets : {};
        const buildOptions = ((targets.build || {}).options) || {};
        const entry = [buildOptions.browser, buildOptions.main].filter(e => typeof e === 'string' && e)
            .map(e => e.replace(/\{projectRoot\}/g, dir).replace(/\{workspaceRoot\}\/?/g, ''))
            .flatMap(e => [path.join(root, e), path.join(abs, e)]).find(p => fs.existsSync(p));
        return { dir, name: typeof project.name === 'string' && project.name ? project.name : path.basename(abs), type: project.projectType || 'project', targets: Object.keys(targets), entry: entry ? relPosix(root, entry) : null };
    }).filter(p => p !== null);
    // applications first, then by folder
    projects.sort((a, b) => (a.type === 'application' ? 0 : 1) - (b.type === 'application' ? 0 : 1) || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
    return { runner, projects };
}

// The capture stamp every doc under the docs root opens with, from git itself; a tree outside git says so.
function captureLine(root: string): string
{
    const git = (...args: string[]): string | null => { try { return rt.execCommand('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (git('rev-parse', '--git-dir') === null) return `Captured: no git, ${date}`;
    // symbolic-ref, not rev-parse --abbrev-ref: a fresh repo has a branch before it has a commit to resolve.
    const branch = git('symbolic-ref', '--short', '-q', 'HEAD');
    const sha = git('rev-parse', '--short', 'HEAD');
    const dirty = git('status', '--porcelain') ? '+dirty' : '';
    return `Captured: ${branch || 'detached'}@${sha || 'no-commits'}${dirty}, ${date}`;
}

// The document, or null when no manifest here is one this scan reads. Each list is capped and the rest counted; the
// caps shrink until the whole file fits the 4096 bytes every session pays for.
export function orientation(root: string): string | null
{
    // Shallowest first: the top-level app leads its row, a nested tool or fixture package follows it.
    const byDepth = (a: string, b: string): number => a.split(path.sep).length - b.split(path.sep).length || (a < b ? -1 : a > b ? 1 : 0);
    const files = walk(root).sort(byDepth);
    const projects = dotnetProjects(root, files);
    const packages = nodePackages(root, files);
    const exts = extensions(root, files);
    const nx = nxProjects(root, files);
    if (!projects.length && !packages.length && !exts.length && !nx.projects.length) return null;
    const nxRow = (target: string): string[] =>
    {
        const has = nx.projects.filter(p => p.targets.includes(target));
        return [...(has.length > 1 ? [`\`${nx.runner} run-many -t ${target}\``] : []), ...has.map(p => `\`${nx.runner} ${target} ${p.name}\``)];
    };
    const depth = (f: string): number => relPosix(root, f).split('/').length;
    const slns = files.filter(f => /\.slnx?$/.test(f));
    const top = slns.filter(f => depth(f) === Math.min(...slns.map(depth))).map(f => relPosix(root, f));
    const tests = projects.filter(p => p.kind === 'test');
    const runnable = projects.filter(p => p.runnable);
    const tfms = [...new Set(projects.flatMap(p => p.tfms).map(tfmLabel))];
    const kinds = ({ web: 'ASP.NET Core', worker: 'Worker service', wpf: 'WPF', winforms: 'WinForms', blazor: 'Blazor WebAssembly', 'aspire-host': 'Aspire' } as Record<string, string>);
    const frameworks = [...new Set(projects.map(p => kinds[p.kind]).filter(Boolean))];
    const stack = [
        ...(projects.length ? [`${tfms.join(', ') || '.NET'} (C#)${frameworks.length ? ` - ${frameworks.join(', ')}` : ''}`] : []),
        ...(nx.projects.length ? [`Nx workspace (${nx.projects.length} project${nx.projects.length === 1 ? '' : 's'})`] : []),
        ...packages.map(p => `${p.dir ? `\`${p.dir}/\` ` : ''}${p.label}`),
        ...exts.map(e => `${e.dir ? `\`${e.dir}/\` ` : ''}browser extension (MV${e.version})`),
    ];
    const modules = [
        ...projects.map(p => `\`${p.dir}\` (${p.kind})`),
        ...nx.projects.map(p => `\`${p.dir}\` (nx ${p.type})`),
        ...packages.map(p => `\`${p.dir || '.'}\` (package)`),
        ...exts.map(e => `\`${e.dir || '.'}\` (extension)`),
    ];
    const build = [
        ...(top.length ? top.map(s => `\`dotnet build ${s}\``) : (runnable.length ? runnable : projects.filter(p => p.kind !== 'test')).map(p => `\`dotnet build ${p.rel}\``)),
        ...nxRow('build'),
        ...packages.map(p => p.build).filter(Boolean),
    ];
    const test = [
        ...(tests.length ? (top.length ? top.map(s => `\`dotnet test ${s}\``) : tests.map(p => `\`dotnet test ${p.rel}\``)) : []),
        ...nxRow('test'),
        ...packages.map(p => p.test).filter(Boolean),
    ];
    const run = [...runnable.map(p => `\`dotnet run --project ${p.rel}\``), ...nxRow('serve'), ...packages.map(p => p.run).filter(Boolean)];
    const entries = [...new Set([...runnable.map(p => p.entry).filter(Boolean), ...nx.projects.map(p => p.entry).filter(Boolean), ...packages.flatMap(p => p.entries), ...exts.flatMap(e => e.entries)])].map(e => `\`${e}\``);
    const compose = (rowCap: number, moduleCap: number): string =>
    {
        const cap = (list: (string | null)[], n: number): (string | null)[] => (list.length > n ? [...list.slice(0, n), `(+${list.length - n} more)`] : list);
        const row = (name: string, list: (string | null)[], n: number): string => `| ${name} | ${list.length ? cap(list, n).join('; ') : 'none declared'} |`;
        return [
            captureLine(root), '',
            `# Orientation (${PROVISIONAL})`, '',
            'A first-look scan of the manifests, not the architecture capture: each row is read from a manifest or a file it names, nothing is inferred. Verify a row against the code before relying on it.', '',
            '| | |', '|---|---|',
            `| Stack | ${stack.join('; ')} |`,
            `| Modules | ${cap(modules, moduleCap).join(', ')} |`,
            row('Build', build, rowCap), row('Test', test, rowCap), row('Run', run, rowCap), row('Entry points', entries, rowCap), '',
        ].join('\n');
    };
    for (const [rowCap, moduleCap] of ([[4, 16], [3, 10], [2, 6], [1, 3], [1, 1]] as [number, number][]))
    {
        const doc = compose(rowCap, moduleCap);
        if (Buffer.byteLength(doc) <= ORIENTATION_CAP) return doc;
    }
    return compose(1, 1).slice(0, ORIENTATION_CAP);
}

// --out is the file the session-start block pushes. A provisional file is refreshed; a file the capture wrote, or
// any file beside the capture's own map, is never replaced - the scan exists for a project with NO capture.
function orientationMain(argv: string[], arg: (name: string) => string | null | undefined): void
{
    const root = arg('--root');
    if (!root) { console.error('usage: scan-evidence.js --orientation --root <project> [--out <docs>/awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md]'); process.exit(2); }
    if (!fs.existsSync(root)) { console.error(`scan-evidence: no such root ${root}`); process.exit(1); }
    const out = arg('--out');
    if (out)
    {
        const existing = fs.existsSync(out) ? readCapped(out) : null;
        if (existing !== null && !existing.includes(PROVISIONAL)) { console.error(`scan-evidence: ${out} is not provisional - the architecture capture wrote it; nothing replaced`); process.exit(1); }
        // the map at either home - awareness/ now, architecture/ before the move - means the capture ran
        const docs = path.dirname(path.dirname(out));
        const maps = [path.join(path.dirname(out), 'ARCHITECTURE.md'), path.join(path.dirname(out), 'ARCHITECTURE-AWARENESS.md'),
            path.join(docs, 'awareness', 'ARCHITECTURE-AWARENESS.md'), path.join(docs, 'architecture', 'ARCHITECTURE.md')];
        const map = maps.find(m => fs.existsSync(m));
        if (map) { console.error(`scan-evidence: ${map} exists - the architecture capture already ran here; nothing written`); process.exit(1); }
    }
    const doc = orientation(root);
    if (doc === null) { console.error(`scan-evidence: no manifest recognized under ${root} - nothing to orient from`); process.exit(1); }
    if (!out) { process.stdout.write(doc); return; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, doc);
    process.stdout.write(`wrote ${out} (${Buffer.byteLength(doc)} bytes):\n\n${doc}`);
}

// 2026-11-10 (the user's report on 3.9.2): a shell cwd drifted above the project made `--root .` read another project's
// manifests with no word of it. The scan names the root it read, and warns when it sits below a repo's top or read into
// a nested repo (not in a workspace root, whose child projects are its own to read). Both paths are compared real and
// '/'-separated, case-folded on Windows - Git for Windows prints `C:/...`.
const realOf = (p: string): string => { let resolved = p; try { resolved = fs.realpathSync.native(p); } catch { /* as given */ } return resolved; };
const samePath = (a: string, b: string): boolean =>
{
    const norm = (p: string): string => { const text = realOf(p).split(path.sep).join('/').replace(/\/+$/, ''); return process.platform === 'win32' ? text.toLowerCase() : text; };
    return norm(a) === norm(b);
};
function isWorkspaceRoot(root: string): boolean
{
    try
    {
        const { view } = readWorkspace(root, { env: process.env });
        return view.role === 'root' || (view.children || []).length > 0;
    }
    catch { return false; }
}
// `role` is init's answer to the role ask (`--role root`): init writes the role at its install step, after this scan, so a
// first-time Root answer is not on disk yet (final review 2026-11-10, Important 2).
function rootLines(root: string, nested: string[], role: string = ''): string[]
{
    const real = realOf(root);
    const lines = [`root: ${real}`];
    const topLevel = rt.spawnCommand('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const top = topLevel && topLevel.status === 0 ? String(topLevel.stdout || '').trim() : '';
    if (top && !samePath(top, root)) lines.push(`!! scan-evidence: ${real} is below the repo ${top} - is --root the project?`);
    if (nested.length && role !== 'root' && !isWorkspaceRoot(root))
        lines.push(`!! scan-evidence: signals from nested repos ${nested.join(', ')} - each is its own project; check --root`);
    return lines;
}

// What a failed read says: the error's code where it has one (ENOENT), else its message.
const failureOf = (error: unknown): string => (error instanceof Error ? ('code' in error && typeof error.code === 'string' && error.code !== '' ? error.code : error.message) : String(error));

function main(argv: string[]): void
{
    const arg = (name: string): string | null | undefined => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
    if (argv.includes('--orientation')) return orientationMain(argv, arg);
    const root = arg('--root');
    const catalogPath = arg('--catalog');
    if (!root || !catalogPath) { console.error('usage: scan-evidence.js --root <project> --catalog <evidence.json> [--out <file>] [--role root] [--children <csv|none>] | --orientation --root <project> [--out <file>]'); process.exit(2); }
    let catalog;
    try { catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')); }
    catch (error) { console.error(`scan-evidence: cannot read catalog ${catalogPath}: ${failureOf(error)}`); process.exit(1); }
    if (!fs.existsSync(root)) { console.error(`scan-evidence: no such root ${root}`); process.exit(1); }

    const nested: string[] = [];
    let plan = null;
    if (argv.includes(childValues.FLAG_CHILDREN))
    {
        const value = arg(childValues.FLAG_CHILDREN);
        if (!value) { console.error(`usage: scan-evidence.js ${childValues.FLAG_CHILDREN} <csv|${childValues.NONE}> --root <project> --catalog <evidence.json>`); process.exit(2); }
        plan = children.planChildren(value, subtree(root, { log: (line) => console.error(line) }));
    }
    // One walk per root, read by both the evidence scan and the stack detection (it walked each twice before).
    const walked = (at: string, exclude: string[], into: string[] | null): string[] => walk(at, into, { exclude }).filter(f => !children.underAny(relPosix(at, f), exclude));
    const rootExclude = plan ? plan.rootExclude : [];
    const rootFiles = walked(root, rootExclude, nested);
    const childFiles = new Map((plan ? plan.reads : []).flatMap(({ rel, root: childRoot, exclude }) => (childRoot === undefined ? [] : [[rel, walked(childRoot, exclude, null)] as const])));
    const own = scan(root, catalog, nested, { exclude: rootExclude, files: rootFiles });
    const stacks = mergeReports([detectedStacks(root, { exclude: rootExclude, files: rootFiles }), ...(plan ? plan.reads.flatMap(({ rel, root: childRoot, exclude }) => (childRoot === undefined ? [] : [underFolder(detectedStacks(childRoot, { exclude, files: childFiles.get(rel) ?? null }), rel)])) : [])]);
    const payload: { found: unknown, stacks: string[], stackFolders: Record<string, string[]>, dotnetLibrariesOnly?: true, judgment?: unknown } = { stacks: stacks.stacks, stackFolders: stacks.folders, found: plan ? children.mergeFound(own, plan.reads.map(({ rel, root: childRoot, exclude }) =>
    {
        if (childRoot === undefined) throw new Error(`scan-evidence: planChildren gave the read ${rel} no root`);
        return { rel, found: scan(childRoot, catalog, null, { exclude, files: childFiles.get(rel) ?? null }) };
    })) : own };
    if (stacks.dotnetLibrariesOnly) payload.dotnetLibrariesOnly = true;
    const said = rootLines(root, nested, arg('--role') || '');
    said.push(`${STACKS_LINE}${stacks.stacks.join(', ') || NONE_WORD}`);
    said.push(...stacks.stacks.map((stack) => `${STACK_AT_LINE}${stack}=${folderList(stacks.folders[stack] ?? [])}`));
    if (stacks.dotnetLibrariesOnly) said.push(LIBRARIES_ONLY_LINE);
    if (plan)
    {
        said.push(...plan.reads.map(({ rel }) => `${childValues.CHILD_LINE}${rel}`));
        for (const rel of plan.unknown) console.error(`scan-evidence: ${childValues.FLAG_CHILDREN} ${rel} is not a joined child of ${root} - skipped`);
    }
    const judgmentPath = arg('--judgment');
    if (judgmentPath)
    {
        let judgment;
        try { judgment = JSON.parse(fs.readFileSync(judgmentPath, 'utf8')); }
        catch (error) { console.error(`scan-evidence: cannot read judgment catalog ${judgmentPath}: ${failureOf(error)}`); process.exit(1); }
        payload.judgment = { versionConflicts: findVersionConflicts(root, judgment) };
    }

    const result = JSON.stringify(payload, null, 2);
    const out = arg('--out');
    // With --out the JSON goes to the file and the root lines to stdout; without it stdout stays the JSON alone.
    if (out) { fs.writeFileSync(out, result); process.stdout.write(said.join('\n') + '\n'); }
    else { process.stdout.write(result + '\n'); process.stderr.write(said.join('\n') + '\n'); }
}

if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    main(process.argv.slice(2));
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
