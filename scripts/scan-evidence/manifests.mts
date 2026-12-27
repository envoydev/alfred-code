// The manifests the first-look scan reads beside the csproj: package.json, a browser extension's manifest.json and an Nx
// workspace's project.json. Pure - the texts come through the `FileSource` a caller hands in.
import path from 'node:path';
import { relPosix } from '../core/paths.mts';
import { PACKAGE_FILE } from '../core/file-names.mts';
import { ANGULAR_JSON, EXTENSION_MANIFEST, ROOT_DIR } from '../scan-evidence-stacks/constants.mts';
import {
    DECLARED_MANAGER, DEFAULT_MANAGER, DEFAULT_NX_RUNNER, LOCKFILES, NODE_FRAMEWORKS, NPM_PLACEHOLDER_TEST, NX_APPLICATION, NX_CONFIG, NX_PROJECT, NX_RUNNERS,
    PROJECT_ROOT_TOKEN, RUN_SCRIPTS, SOLUTION_FILE, TSCONFIG, WORKSPACE_ROOT_TOKEN,
} from './constants.mts';
import { dotnetProjects } from './dotnet-projects.mts';
import { majorOf } from './signals.mts';
import type { BrowserExtension, FileSource, Manifests, NodePackage, NxProject } from './types.mts';

type Json = ReturnType<typeof JSON.parse>;

// A manifest's object, or null where the file is missing, over the cap, not JSON or no object.
function objectIn(file: string, source: FileSource): Json
{
    try
    {
        const value: Json = JSON.parse(source.read(file) ?? 'null');
        return value && typeof value === 'object' ? value : null;
    }
    catch { return null; }
}

const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';
const existing = (root: string, base: string, names: readonly unknown[], source: FileSource): string[] =>
    names.filter(isName).map(name => path.join(base, name)).filter(file => source.exists(file)).map(file => relPosix(root, file));

// The manager a package is run with: its own packageManager field, else the nearest lockfile up to the root.
function packageManager(root: string, dir: string, json: { packageManager?: unknown }, source: FileSource): string
{
    const declared = DECLARED_MANAGER.exec(String(json.packageManager || ''))?.[1];
    if (declared !== undefined) return declared;
    for (let at = dir; ; at = path.dirname(at))
    {
        const held = LOCKFILES.find(([file]) => source.exists(path.join(at, file)));
        if (held) return held[1];
        if (path.relative(root, at) === '' || path.dirname(at) === at) return DEFAULT_MANAGER;
    }
}

function nodePackage(root: string, file: string, source: FileSource): NodePackage | null
{
    const json = objectIn(file, source);
    if (json === null) return null;
    const abs = path.dirname(file);
    const dir = relPosix(root, abs);
    const deps = { ...(json.dependencies || {}), ...(json.devDependencies || {}) };
    const frameworks = NODE_FRAMEWORKS.filter(([pkg]) => pkg in deps).map(([pkg, label, versioned]) =>
    {
        const major = versioned ? majorOf(deps[pkg]) : null;
        return major === null ? label : `${label} ${major}`;
    });
    const typed = 'typescript' in deps || source.exists(path.join(abs, TSCONFIG));
    const scripts = json.scripts && typeof json.scripts === 'object' ? json.scripts : {};
    const manager = packageManager(root, abs, json, source);
    const command = (name: string | undefined): string | null => (name !== undefined && typeof scripts[name] === 'string' ? `\`${manager} run ${name}\`${dir ? ` in \`${dir}/\`` : ''}` : null);
    const built = Object.values<Json>(objectIn(path.join(abs, ANGULAR_JSON), source)?.projects || {}).map(project =>
    {
        const options = project?.architect?.build?.options || {};
        return options.browser || options.main;
    });
    const bins = typeof json.bin === 'string' ? [json.bin] : Object.values(json.bin || {});
    return {
        dir, label: [...frameworks, typed ? 'TypeScript' : 'JavaScript'].join(' + '),
        build: command('build'),
        test: typeof scripts.test === 'string' && !NPM_PLACEHOLDER_TEST.test(scripts.test) ? command('test') : null,
        run: command(RUN_SCRIPTS.find(name => typeof scripts[name] === 'string')),
        entries: [...new Set(existing(root, abs, [...built, ...bins, json.main], source))],
    };
}

// A browser extension declares its entries in manifest.json (manifest_version is what tells it from any other).
function browserExtension(root: string, file: string, source: FileSource): BrowserExtension | null
{
    const manifest = objectIn(file, source);
    if (typeof manifest?.manifest_version !== 'number') return null;
    const abs = path.dirname(file);
    const background = manifest.background || {};
    const popup = (manifest.action || manifest.browser_action || {}).default_popup;
    const content = ((manifest.content_scripts || [])[0] || {}).js || [];
    const entries = existing(root, abs, [background.service_worker, ...(background.scripts || []), popup, content[0]], source);
    return { dir: relPosix(root, abs), version: manifest.manifest_version, entries };
}

function nxProject(root: string, file: string, source: FileSource): NxProject | null
{
    const project = objectIn(file, source);
    if (project === null) return null;
    const abs = path.dirname(file);
    const dir = relPosix(root, abs) || ROOT_DIR;
    const targets = project.targets && typeof project.targets === 'object' ? project.targets : {};
    const options = targets.build?.options || {};
    const entry = [options.browser, options.main].filter(isName)
        .map(name => name.replace(PROJECT_ROOT_TOKEN, dir).replace(WORKSPACE_ROOT_TOKEN, ''))
        .flatMap(name => [path.join(root, name), path.join(abs, name)]).find(candidate => source.exists(candidate));
    return { dir, name: isName(project.name) ? project.name : path.basename(abs), type: project.projectType || 'project', targets: Object.keys(targets), entry: entry ? relPosix(root, entry) : null };
}

// An Nx workspace (an `nx.json` at the root) declares its projects in `project.json` files: each one's own targets
// are its build / test / serve commands and its build options name the entry. A `project.json` with no `nx.json`, or
// a target only a plugin would infer, is not declared here and is never guessed.
function nxWorkspace(root: string, files: readonly string[], source: FileSource): Manifests['nx']
{
    if (!files.includes(path.join(root, NX_CONFIG))) return { runner: DEFAULT_NX_RUNNER, projects: [] };
    const runner = NX_RUNNERS[packageManager(root, root, objectIn(path.join(root, PACKAGE_FILE), source) ?? {}, source)] || DEFAULT_NX_RUNNER;
    const projects = files.filter(file => path.basename(file) === NX_PROJECT).map(file => nxProject(root, file, source)).filter(project => project !== null);
    const rank = (project: NxProject): number => (project.type === NX_APPLICATION ? 0 : 1);
    projects.sort((a, b) => rank(a) - rank(b) || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
    return { runner, projects };
}

/**
 * Reads every manifest the first-look scan knows.
 * @param root - The scanned root.
 * @param files - The walked files as absolute paths, the shallowest first: that order is the rows' order.
 * @param source - The reader of their texts.
 * @returns The manifests, or null when no manifest here is one this scan reads.
 */
export function readManifests(root: string, files: readonly string[], source: FileSource): Manifests | null
{
    const named = (name: string): string[] => files.filter(file => path.basename(file) === name);
    const projects = dotnetProjects(root, files, source);
    const packages = named(PACKAGE_FILE).map(file => nodePackage(root, file, source)).filter(row => row !== null);
    const extensions = named(EXTENSION_MANIFEST).map(file => browserExtension(root, file, source)).filter(row => row !== null);
    const nx = nxWorkspace(root, files, source);
    if (!projects.length && !packages.length && !extensions.length && !nx.projects.length) return null;
    const solutions = files.filter(file => SOLUTION_FILE.test(file)).map(file => relPosix(root, file));
    const depth = (rel: string): number => rel.split('/').length;
    const top = Math.min(...solutions.map(depth));
    return { projects, packages, extensions, nx, solutions: solutions.filter(rel => depth(rel) === top) };
}
