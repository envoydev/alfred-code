import fs from 'node:fs';
import path from 'node:path';
import * as rt from '../install/runtime.mts';
import * as jsonFile from '../install/json-file.mts';

const { parseJson } = jsonFile;

// What the check reads and reports: a finding with the column it sits at, the project's file and folder index, the
// JSON a package.json or a dotnet tool manifest holds, and the places the output goes.
export interface Finding
{
    file: string;
    line: number;
    col: number;
    kind: string;
    what: string;
    why: string;
}
export type ReportedFinding = Omit<Finding, 'col'>;
export interface TreeIndex
{
    files: string[];
    dirs: string[];
}
export interface Span
{
    text: string;
    col: number;
}
export interface PathRead
{
    path: string;
    anchored: boolean;
}
export type DependencyField = 'dependencies' | 'devDependencies' | 'optionalDependencies' | 'peerDependencies';
export type PackageJson = { name?: string; bin?: string | Record<string, unknown>; tools?: Record<string, { commands?: unknown } | null> } & Partial<Record<DependencyField, Record<string, unknown>>>;
export interface CheckInput
{
    root: string;
    file: string;
    text: string;
    template?: string | null;
    locate?: (command: string) => unknown;
    isIgnored?: (rel: string) => boolean;
    index?: TreeIndex;
    docsRoot?: string;
}
export type Writer = (text: string) => unknown;
export interface Output
{
    out?: Writer;
    err?: Writer;
}

export const TEMPLATE_DEFAULT = path.join(import.meta.dirname, '..', '..', 'stack', 'AGENTS.template.md');
// The seeded file is AGENTS.md; a project that already keeps a CLAUDE.md keeps it checked all the same.
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'];

// Folders that hold someone else's files or a build's output - never an AGENTS.md or CLAUDE.md of the project's own. The
// data root's default (`.alfred`: the stack's docs and its servers' data) and the 2.0.0 server folders too.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'bin', 'obj', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.serena', '.playwright', '.memory-mcp', '.alfred', '.alfred-memory']);
// What the installer leaves in a file it seeded (scripts/install/seeds.mts stamps the H1 with the folder
// name, so no placeholder is left to find): the template's fill-in block, no live section of the
// project's own - only the H1, and an older seed's `## Rules` - and no live line outside those the template does
// not carry itself (the seed's AGENTS import aside). A line of the user's own under the H1 makes it the
// project's file: Create mode would write over it with no diff shown. An older seed's `## Rules` section is not
// read line by line - its table changed between releases, so its rows are no user text.
const FILL_IN = '<!-- Fill-in block - delete once done.';
const SEED_IMPORT = '@../AGENTS.md';
export const readFileOrNull = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
export const readTemplate = () => readFileOrNull(TEMPLATE_DEFAULT);
export function unfilledSeed(text: string, template: string | null): boolean
{
    const t = normalize(text);
    const { live } = stripComments(t);
    if (!t.includes(FILL_IN) && !/^#\s+__PROJECT_NAME__\s*$/m.test(live)) return false;
    const heads = [...live.matchAll(/^\s{0,3}(#{1,6})\s+(.*)$/gm)];
    if (heads.some((m) => m[1] !== '#' && m[2]?.trim() !== 'Rules') || heads.filter((m) => m[1] === '#').length > 1) return false;
    const seeded = new Set<string>(template ? stripComments(normalize(template)).live.split('\n').map((l) => l.trim()).filter(Boolean) : []);
    seeded.add(SEED_IMPORT);
    let rules = false;
    for (const line of live.split('\n'))
    {
        const h = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
        if (h) { rules = h[1] === '##'; continue; }
        if (!rules && line.trim() && !seeded.has(line.trim())) return false;
    }
    return true;
}

export const posix = (p: string): string => p.split(path.sep).join('/');
export const exists = (p: string): boolean => { try { fs.statSync(p); return true; } catch { return false; } };
export const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
export const normalize = (text: unknown): string => String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

// The comments blanked out, every newline kept, so a line number means the same in both.
export function stripComments(text: string): { live: string; comments: string[] }
{
    const comments: string[] = [];
    const live = text.replace(/<!--[\s\S]*?-->/g, (m) => { comments.push(m.slice(4, -3)); return m.replace(/[^\n]/g, ' '); });
    return { live, comments };
}

// The folder a file's relative paths are read from: its own, except `.claude/AGENTS.md` and
// `.claude/CLAUDE.md`, which are the project's own file and names paths from the project root.
export function baseOf(root: string, file: string): string
{
    const dir = path.dirname(path.join(root, file));
    return path.basename(dir) === '.claude' ? path.dirname(dir) : dir;
}

// Every file and folder on disk under the root (ignored ones included - `.claude/settings.local.json` is
// real), the vendored and build folders and nested repositories left out. A path an instruction file names without
// an anchor - `appsettings.json`, `install/docs.mts` - is a name, not a location: it exists when some
// file or folder here ends with it.
export function projectIndex(root: string): TreeIndex
{
    const files: string[] = [];
    const dirs: string[] = [];
    const walk = (dir: string, rel: string): void =>
    {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const e of entries)
        {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory())
            {
                if (SKIP_DIRS.has(e.name) || exists(path.join(dir, e.name, '.git'))) continue;
                dirs.push(r);
                walk(path.join(dir, e.name), r);
            }
            else files.push(r);
        }
    };
    walk(root, '');
    return { files, dirs };
}

// The programs the project brings with it: every package.json's dependencies and bins (a package's bin
// is usually its own name, the scope dropped), what npm linked into node_modules/.bin beside it, and
// every command a dotnet tool manifest (.config/dotnet-tools.json) declares.
export function localPrograms(root: string, tree: TreeIndex): Set<string>
{
    const found = new Set<string>();
    const addDir = (dir: string): void => { try { for (const n of fs.readdirSync(dir)) found.add(n.replace(/\.(cmd|ps1)$/i, '')); } catch { /* none installed */ } };
    const json = (rel: string): PackageJson | null => { try { return parseJson(fs.readFileSync(path.join(root, rel), 'utf8')); } catch { return null; } };
    const bare = (name: unknown): string => String(name).split('/').pop() ?? '';
    addDir(path.join(root, 'node_modules', '.bin'));
    for (const rel of tree.files)
    {
        const name = rel.split('/').pop();
        if (name === 'package.json')
        {
            addDir(path.join(root, path.dirname(rel), 'node_modules', '.bin'));
            const pkg = json(rel);
            if (!pkg || typeof pkg !== 'object') continue;
            for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const)
                for (const dep of Object.keys(pkg[field] || {})) found.add(bare(dep));
            if (typeof pkg.bin === 'string' && pkg.name) found.add(bare(pkg.name));
            else if (pkg.bin && typeof pkg.bin === 'object') for (const b of Object.keys(pkg.bin)) found.add(b);
        }
        else if (name === 'dotnet-tools.json')
        {
            const manifest = json(rel);
            for (const tool of Object.values((manifest && manifest.tools) || {}))
                for (const cmd of (tool && Array.isArray(tool.commands) ? tool.commands : [])) found.add(String(cmd));
        }
    }
    return found;
}

// Every package name the project's package.json files depend on: a backticked `driver.js` is that package,
// not a file (audit 2026-10-10 C24).
export function dependencyNames(root: string, tree: TreeIndex): Set<string>
{
    const names = new Set<string>();
    for (const rel of tree.files)
    {
        if (rel.split('/').pop() !== 'package.json') continue;
        let pkg: PackageJson | null;
        try { pkg = parseJson(fs.readFileSync(path.join(root, rel), 'utf8')); } catch { continue; }
        if (!pkg || typeof pkg !== 'object') continue;
        for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const)
            for (const dep of Object.keys(pkg[field] || {})) names.add(dep);
    }
    return names;
}

// The project's files as git sees them (tracked, plus untracked it does not ignore), else a walk that
// skips the vendored and build folders by name.
function listFiles(root: string): string[]
{
    const r = rt.spawnCommand('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status === 0) return String(r.stdout).split('\0').filter(Boolean).filter((rel) => !rel.split('/').some((seg) => SKIP_DIRS.has(seg)));
    const out: string[] = [];
    const walk = (dir: string, rel: string): void =>
    {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const e of entries)
        {
            const r2 = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory())
            {
                if (SKIP_DIRS.has(e.name) || exists(path.join(dir, e.name, '.git'))) continue;
                if (e.name === '.claude') { for (const f of INSTRUCTION_FILES) if (exists(path.join(dir, e.name, f))) out.push(`${r2}/${f}`); continue; }
                walk(path.join(dir, e.name), r2);
            }
            else out.push(r2);
        }
    };
    walk(root, '');
    return out;
}

// The instruction files to check: the root ones and .claude/'s even where git ignores them (they load all
// the same), plus every part's own.
export function findFiles(root: string): string[]
{
    const found = new Set(listFiles(root).filter((rel) => INSTRUCTION_FILES.includes(rel.split('/').pop() ?? '')));
    for (const dir of ['', '.claude/']) for (const f of INSTRUCTION_FILES) if (exists(path.join(root, dir + f))) found.add(dir + f);
    return [...found].filter((rel) => !rel.startsWith('.claude/') || INSTRUCTION_FILES.some((f) => rel === `.claude/${f}`)).sort();
}
