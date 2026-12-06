#!/usr/bin/env node
// @ts-check
// Deterministic evidence scan (Component A of the evidence layer): read the project's
// package manifests and catalog-named files, match them against the signal definitions in
// meta/evidence.json, and emit the `found` map the selection engine and
// the guided commands consume. Text over checked-in files only - no restore, no network.
// The conclusions are computed per run; the catalog ships only signal DEFINITIONS.
'use strict';
const { exitUnderFloor } = require('./install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
const fs = require('fs');
const path = require('path');
const rt = require('./install/runtime.mts');  // R105: every external command through the one Windows-safe spawn
const children = require('./scan-evidence-children/merge.mts');
const childValues = require('./scan-evidence-children/constants.mts');

// The data root's default (`.alfred`: the stack's docs and its servers' data) holds no manifest of the project's.
/** @typedef {'skills' | 'mcps' | 'plugins'} Layer */
/** @typedef {{ packages?: string[], files?: string[], csprojContent?: { regex: string, label?: string }[], content?: { regex: string, glob: string, label?: string }[] }} Entry - a signal entry of meta/evidence.json */
/** @typedef {Partial<Record<Layer, Record<string, Entry>>>} Catalog */
/** @typedef {Record<Layer, Record<string, string>>} Found */
/** @typedef {{ pkg: string, rel: string, version?: unknown }} Declared - a package a manifest names */
/** @typedef {{ capped?: boolean }} Report */
const SKIP_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'out', '.serena', '.claude', '.alfred']);
const MAX_DEPTH = 6;
const MAX_CONTENT_BYTES = 512 * 1024;
/** @type {Layer[]} */
const LAYERS = ['skills', 'mcps', 'plugins'];
// Every signal kind an entry may carry, in the order the scan tries them - the lint rejects any other.
const SIGNAL_KINDS = ['packages', 'files', 'csprojContent', 'content'];

// A folder the cap leaves out holds something the scan would read: an entry that is no skip-listed folder, and, under
// `pruneRepos`, no `.git` (a repository of its own is left out by choice, not by the cap).
/** @param {string} dir @param {boolean} pruneRepos @returns {boolean} */
function leavesOut(dir, pruneRepos)
{
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return false; }
    if (pruneRepos && entries.some(e => e.name === '.git')) return false;
    return entries.some(e => !(e.isDirectory() && SKIP_DIRS.has(e.name)));
}

// Inside git, the files git keeps - tracked, plus untracked it does not ignore - so an ignored tool cache (a
// mutation-test sandbox, a CLI build cache, a browser profile) is never read as a module (audit 2026-10-10,
// session f10cb06a); the skip-list and the depth cap hold either way. Outside git, or where git lists nothing
// (an ignored root), the folder walk. `nested`, when given, collects each folder below the root holding a `.git` entry
// (a repo of its own, file or folder) the folder walk read into - git's own listing never enters one.
// `exclude` (root-relative posix folders) drops a path under one on the git branch and is not entered on the folder branch
// (its own `.git` still lands in `nested`). `pruneRepos` stops the folder branch at a folder below the root holding a `.git`
// entry: a repository of its own, joined, ignored or unrelated. `report`, when an object, gets `capped = true` when a file
// or folder past the depth cap was left out, so a caller can tell a cut tree from a whole one.
/** @param {string} root @param {string[] | null} [nested] @param {{ exclude?: string[] | undefined, report?: Report | null | undefined, pruneRepos?: boolean | undefined }} [options] @returns {string[]} */
function walk(root, nested = null, { exclude = [], report = null, pruneRepos = false } = {})
{
    const r = rt.spawnCommand('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
    const listed = r && r.status === 0 ? String(r.stdout || '').split('\0').filter(Boolean) : [];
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
    /** @type {string[]} */
    const files = [];
    (function rec(/** @type {string} */ dir, /** @type {number} */ depth)
    {
        if (depth > MAX_DEPTH) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        const holdsRepo = depth > 0 && entries.some(e => e.name === '.git');
        if (nested && holdsRepo) nested.push(relPosix(root, dir));
        if (holdsRepo && pruneRepos) return;
        for (const e of entries)
        {
            if (!e.isDirectory()) { files.push(path.join(dir, e.name)); continue; }
            if (SKIP_DIRS.has(e.name)) continue;
            const below = path.join(dir, e.name);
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

/** @param {string} file @returns {string | null} */
function readCapped(file)
{
    try
    {
        if (fs.statSync(file).size > MAX_CONTENT_BYTES) return null;
        return fs.readFileSync(file, 'utf8');
    }
    catch { return null; }
}

// A trailing '.' (NuGet namespace) or '/' (npm scope) marks a prefix; anything else is exact.
/** @param {string} signal @param {string} pkg @returns {boolean} */
function matchesPackage(signal, pkg)
{
    return signal.endsWith('.') || signal.endsWith('/') ? pkg.startsWith(signal) : pkg === signal;
}

// Basename glob with '*' only (the catalog's file/content globs are basename patterns).
/** @param {string} glob @param {string} file @returns {boolean} */
function basenameMatches(glob, file)
{
    const pattern = glob.replace(/^\*\*\//, '');
    const re = new RegExp(`^${pattern.split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    return re.test(path.basename(file));
}

/** @param {string} file @returns {boolean} */
function isDotnetManifest(file)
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
/** @param {string} root @param {string} file @returns {string} */
const relPosix = (root, file) => path.relative(root, file).split(path.sep).join('/');

/** @param {string} root @param {string[]} files @returns {Declared[]} */
function collectPackages(root, files)
{
    /** @type {Declared[]} */
    const out = [];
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
            for (const t of text.matchAll(/<PackageReference\b[^>]*>/g))
            {
                const inc = /Include="([^"]+)"/.exec(t[0]);
                if (!inc) continue;
                const ver = /Version="([^"]+)"/.exec(t[0]);
                out.push({ pkg: /** @type {string} */ (inc[1]), rel, version: ver ? ver[1] : undefined });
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
/** @param {string} source @param {string} where @returns {RegExp | null} */
function safeRegex(source, where)
{
    try { return new RegExp(source); }
    catch (e) { console.error(`scan-evidence: skipping ${where} - invalid regex /${source}/ (${/** @type {Error} */ (e).message})`); return null; }
}

// `exclude`: folders (relative to root) whose files are dropped before anything is read - the projects below a root.
// `files`: absolute paths a caller already walked - read as they are, nothing walked again.
/** @param {string} root @param {Catalog} catalog @param {string[] | null} [nested] @param {{ exclude?: string[] | undefined, files?: string[] | null | undefined }} [options] @returns {Found} */
function scan(root, catalog, nested = null, { exclude = [], files: walked = null } = {})
{
    const files = walked || walk(root, nested, { exclude }).filter(f => !children.underAny(relPosix(root, f), exclude));
    const packages = collectPackages(root, files);
    const dotnetManifests = files.filter(isDotnetManifest);

    /** @type {Found} */
    const found = { skills: {}, mcps: {}, plugins: {} };
    for (const layer of LAYERS)
    {
        for (const [name, entry] of Object.entries(catalog[layer] || {}))
        {
            /** @type {string | null} */
            let hit = null;
            for (const signal of entry.packages || [])
            {
                const p = packages.find(x => matchesPackage(signal, x.pkg));
                if (p) { hit = `${p.pkg} in ${p.rel}`; break; }
            }
            if (!hit) for (const glob of entry.files || [])
            {
                const f = files.find(x => basenameMatches(glob, x));
                if (f) { hit = `${relPosix(root, f)} present`; break; }
            }
            if (!hit) for (const c of entry.csprojContent || [])
            {
                const re = safeRegex(c.regex, `${layer} ${name} csprojContent`);
                if (!re) continue;
                const f = dotnetManifests.find(x => { const t = readCapped(x); return t !== null && re.test(t); });
                if (f) { hit = `${c.label || c.regex} in ${relPosix(root, f)}`; break; }
            }
            if (!hit) for (const c of entry.content || [])
            {
                const re = safeRegex(c.regex, `${layer} ${name} content`);
                if (!re) continue;
                const f = files.find(x => basenameMatches(c.glob, x) && (t => t !== null && re.test(t))(readCapped(x)));
                if (f) { hit = `${c.label || c.regex} in ${relPosix(root, f)}`; break; }
            }
            if (hit) found[layer][name] = hit;
        }
    }
    return found;
}

// First integer in a version string ('^16.2.0' -> 16); null when none is parseable.
/** @param {unknown} version @returns {number | null} */
function majorOf(version)
{
    const m = /\d+/.exec(String(version || ''));
    return m ? parseInt(m[0], 10) : null;
}

// Component of the judgment catalog the scan can decide deterministically: an item whose
// guidance targets a newer major than the project runs. No version found = no claim.
/** @param {string} root @param {{ versionConflicts?: { item: string, package: string, below: string, conflict: unknown, survives: unknown }[] }} judgment @returns {{ item: string, package: string, version: unknown, below: string, conflict: unknown, survives: unknown, rel: string }[]} */
function findVersionConflicts(root, judgment)
{
    const packages = collectPackages(root, walk(root));
    /** @type {{ item: string, package: string, version: unknown, below: string, conflict: unknown, survives: unknown, rel: string }[]} */
    const out = [];
    for (const c of judgment.versionConflicts || [])
    {
        const p = packages.find(x => x.pkg === c.package && majorOf(x.version) !== null);
        // @ts-expect-error - the find above kept only a package whose majorOf is not null
        if (p && majorOf(p.version) < parseInt(c.below, 10))
        {
            out.push({ item: c.item, package: c.package, version: p.version, below: c.below, conflict: c.conflict, survives: c.survives, rel: p.rel });
        }
    }
    return out;
}

// ---- The first-look scan (--orientation) ----
// The same manifests, read for what a newcomer needs first: the stack, the modules, the build / test / run commands
// and the entry points - printed as a PROVISIONAL orientation block, so a project with no architecture capture still
// starts every session with a map, for the price of one script run instead of the capture's. Every row is read from
// a manifest or from a file a manifest names that exists on disk; a convention nothing declares is never guessed.
// The marker below is what the docs engine (stack/hooks/docs.js) keys on to treat the file as stale by definition.
const PROVISIONAL = 'provisional - replaced by the architecture capture';
const ORIENTATION_CAP = 4096;
const TEST_PACKAGE = /^(Microsoft\.NET\.Test\.Sdk|xunit(\.v3)?|NUnit|MSTest(\.TestFramework)?|TUnit)$/i;
const NPM_PLACEHOLDER_TEST = /no test specified/;

/** @param {string} tfm @returns {string} */
function tfmLabel(tfm)
{
    let m;
    if ((m = /^net(\d{2,})\.\d/.exec(tfm)) || (m = /^net([5-9])\.\d/.exec(tfm))) return `.NET ${m[1]}`;
    if ((m = /^netcoreapp(\d+\.\d+)/.exec(tfm))) return `.NET Core ${m[1]}`;
    if ((m = /^netstandard(\d+\.\d+)/.exec(tfm))) return `.NET Standard ${m[1]}`;
    if ((m = /^net(\d)(\d)(\d?)$/.exec(tfm))) return `.NET Framework ${m[1]}.${m[2]}${m[3] ? `.${m[3]}` : ''}`;
    return tfm;
}

/** @param {string} root @param {string[]} files */
function dotnetProjects(root, files)
{
    const props = files.filter(f => path.basename(f) === 'Directory.Build.props').map(readCapped).filter(Boolean).join('\n');
    const inherited = /<TargetFrameworks?>([^<]+)</.exec(props);
    return files.filter(f => f.endsWith('.csproj')).map(f =>
    {
        const text = readCapped(f) || '';
        const dir = relPosix(root, path.dirname(f)) || '.';
        const sdk = (/<Project[^>]*\bSdk="([^"]+)"/.exec(text) || [])[1] || '';
        const tfms = ((/<TargetFrameworks?>([^<]+)</.exec(text) || inherited || [])[1] || '').split(';').map(t => t.trim()).filter(Boolean);
        const refs = /** @type {string[]} */ ([...text.matchAll(/<PackageReference\b[^>]*\bInclude="([^"]+)"/g)].map(m => m[1]));
        const exe = /<OutputType>\s*(Win)?Exe\s*</i.test(text);
        /** @param {string} name @returns {boolean} */
        const flag = name => new RegExp(`<${name}>\\s*true\\s*<`, 'i').test(text);
        const test = flag('IsTestProject') || /^MSTest\.Sdk/i.test(sdk) || refs.some(r => TEST_PACKAGE.test(r));
        const aspire = flag('IsAspireHost') || /Aspire\.AppHost\.Sdk/.test(text);
        const kind = test ? 'test' : aspire ? 'aspire-host' : flag('UseWPF') ? 'wpf' : flag('UseWindowsForms') ? 'winforms'
            : /\.Sdk\.Web$/i.test(sdk) ? 'web' : /\.Sdk\.Worker$/i.test(sdk) ? 'worker' : /\.Sdk\.BlazorWebAssembly$/i.test(sdk) ? 'blazor' : exe ? 'exe' : 'library';
        const runnable = !test && (exe || ['aspire-host', 'web', 'worker', 'blazor'].includes(kind));
        const entry = runnable ? ['Program.cs', 'App.xaml'].map(n => path.join(path.dirname(f), n)).find(p => fs.existsSync(p)) : null;
        return { rel: relPosix(root, f), dir, kind, tfms, runnable, entry: entry ? relPosix(root, entry) : null };
    });
}

// The manager a package is run with: its own packageManager field, else the nearest lockfile up to the root.
/** @param {string} root @param {string} dir @param {{ packageManager?: unknown }} json @returns {string} */
function packageManager(root, dir, json)
{
    const declared = /^(npm|pnpm|yarn|bun)@/.exec(String(json.packageManager || ''));
    // @ts-expect-error - the pattern has a group, so declared[1] is a string once it matched
    if (declared) return declared[1];
    for (let d = dir; ; d = path.dirname(d))
    {
        for (const [file, pm] of /** @type {[string, string][]} */ ([['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm']]))
            if (fs.existsSync(path.join(d, file))) return pm;
        if (path.relative(root, d) === '' || path.dirname(d) === d) return 'npm';
    }
}

/** @param {string} root @param {string[]} files */
function nodePackages(root, files)
{
    return files.filter(f => path.basename(f) === 'package.json').map(f =>
    {
        let json;
        // @ts-expect-error - readCapped answers null for a file it cannot read; JSON.parse(null) reads 'null' and the check below returns
        try { json = JSON.parse(readCapped(f)); }
        catch { return null; }
        if (!json || typeof json !== 'object') return null;
        const abs = path.dirname(f);
        const dir = relPosix(root, abs);
        const deps = { ...(json.dependencies || {}), ...(json.devDependencies || {}) };
        /** @param {string} name @returns {string} */
        const major = name => { const v = majorOf(deps[name]); return v === null ? '' : ` ${v}`; };
        const frameworks = /** @type {[string, string][]} */ ([
            ['@angular/core', `Angular${major('@angular/core')}`], ['@ionic/angular', 'Ionic'], ['next', 'Next.js'],
            ['react', `React${major('react')}`], ['vue', 'Vue'], ['@nestjs/core', 'NestJS'], ['express', 'Express'], ['electron', 'Electron'],
        ]).filter(([pkg]) => pkg in deps).map(([, label]) => label);
        const ts = 'typescript' in deps || fs.existsSync(path.join(abs, 'tsconfig.json'));
        const scripts = json.scripts && typeof json.scripts === 'object' ? json.scripts : {};
        const pm = packageManager(root, abs, json);
        const at = dir ? ` in \`${dir}/\`` : '';
        /** @param {string} name @returns {string | null} */
        const cmd = name => (typeof scripts[name] === 'string' ? `\`${pm} run ${name}\`${at}` : null);
        const run = ['start', 'dev', 'serve'].find(n => typeof scripts[n] === 'string');
        /** @type {unknown[]} */
        const entries = [];
        let ng = null;
        // @ts-expect-error - readCapped answers null for a file it cannot read; JSON.parse(null) reads 'null', which the line below treats as no angular.json
        try { ng = JSON.parse(readCapped(path.join(abs, 'angular.json'))); }
        catch { ng = null; }
        for (const project of Object.values((ng && ng.projects) || {}))
        {
            const o = (((project || {}).architect || {}).build || {}).options || {};
            entries.push(o.browser || o.main);
        }
        entries.push(...(typeof json.bin === 'string' ? [json.bin] : Object.values(json.bin || {})), json.main);
        return {
            dir, label: [...frameworks, ts ? 'TypeScript' : 'JavaScript'].join(' + '),
            build: cmd('build'),
            test: typeof scripts.test === 'string' && !NPM_PLACEHOLDER_TEST.test(scripts.test) ? cmd('test') : null,
            run: run ? cmd(run) : null,
            // @ts-expect-error - the filter keeps strings only, which TypeScript cannot read from `typeof e === 'string' && e`
            entries: [...new Set(entries.filter(e => typeof e === 'string' && e).map(e => path.join(abs, e)).filter(p => fs.existsSync(p)).map(p => relPosix(root, p)))],
        };
    }).filter(p => p !== null);
}

// A browser extension declares its entries in manifest.json (manifest_version is what tells it from any other).
/** @param {string} root @param {string[]} files */
function extensions(root, files)
{
    return files.filter(f => path.basename(f) === 'manifest.json').map(f =>
    {
        let j;
        // @ts-expect-error - readCapped answers null for a file it cannot read; JSON.parse(null) reads 'null' and the check below returns
        try { j = JSON.parse(readCapped(f)); }
        catch { return null; }
        if (!j || typeof j.manifest_version !== 'number') return null;
        const abs = path.dirname(f);
        const bg = j.background || {};
        const popup = (j.action || j.browser_action || {}).default_popup;
        const content = ((j.content_scripts || [])[0] || {}).js || [];
        const entries = [bg.service_worker, ...(bg.scripts || []), popup, content[0]]
            .filter(e => typeof e === 'string' && e).map(e => path.join(abs, e)).filter(p => fs.existsSync(p)).map(p => relPosix(root, p));
        return { dir: relPosix(root, abs), version: j.manifest_version, entries };
    }).filter(p => p !== null);
}

// An Nx workspace (an `nx.json` at the root) declares its projects in `project.json` files: each one's own targets
// are its build / test / serve commands and its build options name the entry. A `project.json` with no `nx.json`, or
// a target only a plugin would infer, is not declared here and is never guessed.
/** @param {string} root @param {string[]} files */
function nxProjects(root, files)
{
    if (!files.includes(path.join(root, 'nx.json'))) return { runner: null, projects: [] };
    /** @type {{ packageManager?: unknown }} */
    let rootPkg = {};
    // @ts-expect-error - readCapped answers null for a file it cannot read; JSON.parse(null) reads 'null' and `|| {}` takes over
    try { rootPkg = JSON.parse(readCapped(path.join(root, 'package.json'))) || {}; }
    catch { rootPkg = {}; }
    const runner = /** @type {Record<string, string>} */ ({ npm: 'npx nx', pnpm: 'pnpm nx', yarn: 'yarn nx', bun: 'bunx nx' })[packageManager(root, root, rootPkg)] || 'npx nx';
    const projects = files.filter(f => path.basename(f) === 'project.json').map(f =>
    {
        let j;
        // @ts-expect-error - readCapped answers null for a file it cannot read; JSON.parse(null) reads 'null' and the check below returns
        try { j = JSON.parse(readCapped(f)); }
        catch { return null; }
        if (!j || typeof j !== 'object') return null;
        const abs = path.dirname(f);
        const dir = relPosix(root, abs) || '.';
        const targets = j.targets && typeof j.targets === 'object' ? j.targets : {};
        const o = ((targets.build || {}).options) || {};
        const entry = [o.browser, o.main].filter(e => typeof e === 'string' && e)
            .map(e => e.replace(/\{projectRoot\}/g, dir).replace(/\{workspaceRoot\}\/?/g, ''))
            .flatMap(e => [path.join(root, e), path.join(abs, e)]).find(p => fs.existsSync(p));
        return { dir, name: typeof j.name === 'string' && j.name ? j.name : path.basename(abs), type: j.projectType || 'project', targets: Object.keys(targets), entry: entry ? relPosix(root, entry) : null };
    }).filter(p => p !== null);
    // applications first, then by folder
    projects.sort((a, b) => (a.type === 'application' ? 0 : 1) - (b.type === 'application' ? 0 : 1) || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
    return { runner, projects };
}

// The capture stamp every doc under the docs root opens with, from git itself; a tree outside git says so.
/** @param {string} root @returns {string} */
function captureLine(root)
{
    /** @param {...string} args @returns {string | null} */
    const git = (...args) => { try { return rt.execCommand('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
    const d = new Date();
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (git('rev-parse', '--git-dir') === null) return `Captured: no git, ${date}`;
    // symbolic-ref, not rev-parse --abbrev-ref: a fresh repo has a branch before it has a commit to resolve.
    const b = git('symbolic-ref', '--short', '-q', 'HEAD');
    const sha = git('rev-parse', '--short', 'HEAD');
    const dirty = git('status', '--porcelain') ? '+dirty' : '';
    return `Captured: ${b || 'detached'}@${sha || 'no-commits'}${dirty}, ${date}`;
}

// The document, or null when no manifest here is one this scan reads. Each list is capped and the rest counted; the
// caps shrink until the whole file fits the 4096 bytes every session pays for.
/** @param {string} root @returns {string | null} */
function orientation(root)
{
    // Shallowest first: the top-level app leads its row, a nested tool or fixture package follows it.
    /** @param {string} a @param {string} b @returns {number} */
    const byDepth = (a, b) => a.split(path.sep).length - b.split(path.sep).length || (a < b ? -1 : a > b ? 1 : 0);
    const files = walk(root).sort(byDepth);
    const projects = dotnetProjects(root, files);
    const packages = nodePackages(root, files);
    const exts = extensions(root, files);
    const nx = nxProjects(root, files);
    if (!projects.length && !packages.length && !exts.length && !nx.projects.length) return null;
    /** @param {string} target @returns {string[]} */
    const nxRow = (target) =>
    {
        const has = nx.projects.filter(p => p.targets.includes(target));
        return [...(has.length > 1 ? [`\`${nx.runner} run-many -t ${target}\``] : []), ...has.map(p => `\`${nx.runner} ${target} ${p.name}\``)];
    };
    /** @param {string} f @returns {number} */
    const depth = f => relPosix(root, f).split('/').length;
    const slns = files.filter(f => /\.slnx?$/.test(f));
    const top = slns.filter(f => depth(f) === Math.min(...slns.map(depth))).map(f => relPosix(root, f));
    const tests = projects.filter(p => p.kind === 'test');
    const runnable = projects.filter(p => p.runnable);
    const tfms = [...new Set(projects.flatMap(p => p.tfms).map(tfmLabel))];
    const kinds = /** @type {Record<string, string>} */ ({ web: 'ASP.NET Core', worker: 'Worker service', wpf: 'WPF', winforms: 'WinForms', blazor: 'Blazor WebAssembly', 'aspire-host': 'Aspire' });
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
    /** @param {number} rowCap @param {number} moduleCap @returns {string} */
    const compose = (rowCap, moduleCap) =>
    {
        /** @param {(string | null)[]} list @param {number} n @returns {(string | null)[]} */
        const cap = (list, n) => (list.length > n ? [...list.slice(0, n), `(+${list.length - n} more)`] : list);
        /** @param {string} name @param {(string | null)[]} list @param {number} n @returns {string} */
        const row = (name, list, n) => `| ${name} | ${list.length ? cap(list, n).join('; ') : 'none declared'} |`;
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
    for (const [rowCap, moduleCap] of /** @type {[number, number][]} */ ([[4, 16], [3, 10], [2, 6], [1, 3], [1, 1]]))
    {
        const doc = compose(rowCap, moduleCap);
        if (Buffer.byteLength(doc) <= ORIENTATION_CAP) return doc;
    }
    return compose(1, 1).slice(0, ORIENTATION_CAP);
}

// --out is the file the session-start block pushes. A provisional file is refreshed; a file the capture wrote, or
// any file beside the capture's own map, is never replaced - the scan exists for a project with NO capture.
/** @param {string[]} argv @param {(name: string) => string | null | undefined} arg @returns {void} */
function orientationMain(argv, arg)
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
/** @param {string} p @returns {string} */
const realOf = (p) => { let r = p; try { r = fs.realpathSync.native(p); } catch { /* as given */ } return r; };
/** @param {string} a @param {string} b @returns {boolean} */
const samePath = (a, b) =>
{
    /** @param {string} p @returns {string} */
    const norm = (p) => { const r = realOf(p).split(path.sep).join('/').replace(/\/+$/, ''); return process.platform === 'win32' ? r.toLowerCase() : r; };
    return norm(a) === norm(b);
};
/** @param {string} root @returns {boolean} */
function isWorkspaceRoot(root)
{
    try
    {
        const { view } = require('./install/workspace.js').readWorkspace(root, { env: process.env });
        return view.role === 'root' || (view.children || []).length > 0;
    }
    catch { return false; }
}
// `role` is init's answer to the role ask (`--role root`): init writes the role at its install step, after this scan, so a
// first-time Root answer is not on disk yet (final review 2026-11-10, Important 2).
/** @param {string} root @param {string[]} nested @param {string} [role] @returns {string[]} */
function rootLines(root, nested, role = '')
{
    const real = realOf(root);
    const lines = [`root: ${real}`];
    const r = rt.spawnCommand('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const top = r && r.status === 0 ? String(r.stdout || '').trim() : '';
    if (top && !samePath(top, root)) lines.push(`!! scan-evidence: ${real} is below the repo ${top} - is --root the project?`);
    if (nested.length && role !== 'root' && !isWorkspaceRoot(root))
        lines.push(`!! scan-evidence: signals from nested repos ${nested.join(', ')} - each is its own project; check --root`);
    return lines;
}

/** @param {string[]} argv @returns {void} */
function main(argv)
{
    /** @param {string} name @returns {string | null | undefined} */
    const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
    if (argv.includes('--orientation')) return orientationMain(argv, arg);
    const root = arg('--root');
    const catalogPath = arg('--catalog');
    if (!root || !catalogPath) { console.error('usage: scan-evidence.js --root <project> --catalog <evidence.json> [--out <file>] [--role root] [--children <csv|none>] | --orientation --root <project> [--out <file>]'); process.exit(2); }
    let catalog;
    try { catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')); }
    catch (e) { console.error(`scan-evidence: cannot read catalog ${catalogPath}: ${/** @type {NodeJS.ErrnoException} */ (e).code || /** @type {Error} */ (e).message}`); process.exit(1); }
    if (!fs.existsSync(root)) { console.error(`scan-evidence: no such root ${root}`); process.exit(1); }

    /** @type {string[]} */
    const nested = [];
    let plan = null;
    if (argv.includes(childValues.FLAG_CHILDREN))
    {
        const value = arg(childValues.FLAG_CHILDREN);
        if (!value) { console.error(`usage: scan-evidence.js ${childValues.FLAG_CHILDREN} <csv|${childValues.NONE}> --root <project> --catalog <evidence.json>`); process.exit(2); }
        // @ts-expect-error - workspace.js is not type-checked, so subtree's `log` default infers a callback that returns a boolean
        plan = children.planChildren(value, require('./install/workspace.js').subtree(root, { log: (line) => console.error(line) }));
    }
    const own = scan(root, catalog, nested, { exclude: plan ? plan.rootExclude : [] });
    /** @type {{ found: unknown, judgment?: unknown }} */
    // @ts-expect-error - planChildren sets each read's root from a Map.get over the same rows, so it is a string
    const payload = { found: plan ? children.mergeFound(own, plan.reads.map(({ rel, root: childRoot, exclude }) => ({ rel, found: scan(childRoot, catalog, null, { exclude }) }))) : own };
    const said = rootLines(root, nested, arg('--role') || '');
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
        catch (e) { console.error(`scan-evidence: cannot read judgment catalog ${judgmentPath}: ${/** @type {NodeJS.ErrnoException} */ (e).code || /** @type {Error} */ (e).message}`); process.exit(1); }
        payload.judgment = { versionConflicts: findVersionConflicts(root, judgment) };
    }

    const result = JSON.stringify(payload, null, 2);
    const out = arg('--out');
    // With --out the JSON goes to the file and the root lines to stdout; without it stdout stays the JSON alone.
    if (out) { fs.writeFileSync(out, result); process.stdout.write(said.join('\n') + '\n'); }
    else { process.stdout.write(result + '\n'); process.stderr.write(said.join('\n') + '\n'); }
}

module.exports = { scan, walk, matchesPackage, basenameMatches, majorOf, findVersionConflicts, orientation, PROVISIONAL, SIGNAL_KINDS };

if (require.main === module)
{
    require('../stack/hooks/hook-prelude.js').blockingStdio();
    main(process.argv.slice(2));
}
