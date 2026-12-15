import fs from 'node:fs';
import path from 'node:path';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { dotnetProjects, majorOf, readCapped, relPosix, walk } from './scan.mts';

// ---- The first-look scan (--orientation) ----
// The same manifests, read for what a newcomer needs first: the stack, the modules, the build / test / run commands
// and the entry points - printed as a PROVISIONAL orientation block, so a project with no architecture capture still
// starts every session with a map, for the price of one script run instead of the capture's. Every row is read from
// a manifest or from a file a manifest names that exists on disk; a convention nothing declares is never guessed.
// The marker below is what the docs engine (stack/hooks/docs-command.mts, its PROVISIONAL pattern) keys on to treat the file as stale by definition.
export const PROVISIONAL = 'provisional - replaced by the architecture capture';
const ORIENTATION_CAP = 4096;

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
