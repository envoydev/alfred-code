import fs from 'node:fs';
import path from 'node:path';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import * as children from '../scan-evidence-children/merge.mts';
import { detectStacks } from '../scan-evidence-stacks/detect.mts';
import { countsFor, sdkOf, testRelsOf } from '../scan-evidence-stacks/csproj.mts';
import { readStackFacts } from '../scan-evidence-stacks/effects.mts';
import { BUILD_PROPS } from '../scan-evidence-stacks/constants.mts';
import type { StackReport } from '../scan-evidence-stacks/types.mts';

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

export function readCapped(file: string): string | null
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
export const relPosix = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/');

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
export function majorOf(version: unknown): number | null
{
    const match = /\d+/.exec(String(version || ''));
    return match ? parseInt(match[0], 10) : null;
}

// Component of the judgment catalog the scan can decide deterministically: an item whose
// guidance targets a newer major than the project runs. No version found = no claim.
export function findVersionConflicts(root: string, judgment: { versionConflicts?: { item: string, package: string, below: string, conflict: unknown, survives: unknown }[] }): { item: string, package: string, version: unknown, below: string, conflict: unknown, survives: unknown, rel: string }[]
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

const TEST_PACKAGE = /^(Microsoft\.NET\.Test\.Sdk|xunit(\.v3)?|NUnit|MSTest(\.TestFramework)?|TUnit)$/i;

export function dotnetProjects(root: string, files: string[])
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
