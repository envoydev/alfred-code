// The one file of the AGENTS.md check that touches the disk, git and the machine (scripts/agents-md-check/).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../install/runtime.mts';
import { resolveDocsRoot } from '../install/copy.mts';
import { LEGACY_DOCS_ROOT } from '../install/docs.mts';
import { parseJson } from '../install/json-file.mts';
import { checkFile } from './check-text.mts';
import { CLAUDE_DIR, GIT_OUTPUT_MAX, INSTRUCTION_FILES, LINKED_BINS, PACKAGE_FILE, SKIP_DIRS, TOOL_MANIFEST, USER_MEMORY_FILE } from './constants.mts';
import { packageNames, programNames } from './manifests.mts';
import { isAgentsFile, letsAgentsLoad, shadowedRow, shadowingFiles } from './shadow.mts';
import type { CheckInput, ProjectTree, ReportedFinding, TreeIndex } from './types.mts';
import { isFile, entriesOf } from '../core/disk-reads.mts';

export const TEMPLATE_DEFAULT = path.join(import.meta.dirname, '..', '..', 'stack', 'AGENTS.template.md');

const exists = (file: string): boolean => fs.existsSync(file);
export const readFileOrNull = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// The text of a file the run was asked to check, or why it could not be read: its error code, else the message.
export function readTarget(file: string): { text: string } | { problem: string }
{
    try { return { text: fs.readFileSync(file, 'utf8') }; }
    catch (error)
    {
        if (!(error instanceof Error)) throw error;
        return { problem: 'code' in error && typeof error.code === 'string' ? error.code : error.message };
    }
}

// Every file and folder on disk under the root (ignored ones included - `.claude/settings.local.json` is
// real), the vendored and build folders and nested repositories left out. A path an instruction file names without
// an anchor - `appsettings.json`, `install/docs.mts` - is a name, not a location: it exists when some
// file or folder here ends with it. A link is listed and never followed, so a linked circle ends.
function walkProject(root: string): TreeIndex
{
    const index: TreeIndex = { files: [], dirs: [] };
    const walk = (dir: string, rel: string): void =>
    {
        for (const entry of entriesOf(dir))
        {
            const inProject = rel ? `${rel}/${entry.name}` : entry.name;
            if (!entry.isDirectory()) { index.files.push(inProject); continue; }
            const full = path.join(dir, entry.name);
            if (SKIP_DIRS.has(entry.name) || exists(path.join(full, '.git'))) continue;
            index.dirs.push(inProject);
            walk(full, inProject);
        }
    };
    walk(root, '');
    return index;
}

// A manifest that does not parse names no package and no tool.
function readManifests(root: string, files: readonly string[], name: string): { rel: string; manifest: unknown }[]
{
    return files.filter((rel) => path.posix.basename(rel) === name).map((rel) =>
    {
        const text = readFileOrNull(path.join(root, rel));
        try { return { rel, manifest: text === null ? null : parseJson(text) as unknown }; }
        catch { return { rel, manifest: null }; }
    });
}

function once<T>(compute: () => T): () => T
{
    let held: { value: T } | null = null;
    return () => (held ??= { value: compute() }).value;
}

// The project as the check asks about it; each walk and each manifest is read once, on the first question that needs it.
export function projectTree(root: string): ProjectTree
{
    const index = once(() => walkProject(root));
    const packages = once(() => readManifests(root, index().files, PACKAGE_FILE));
    const manifests = once(() => packages().map(({ manifest }) => manifest));
    return {
        exists,
        isFile,
        index,
        packages: once(() => packageNames(manifests())),
        programs: once(() =>
        {
            const homes = ['', ...packages().map(({ rel }) => path.dirname(rel))];
            const linked = homes.flatMap((home) => entriesOf(path.join(root, home, ...LINKED_BINS)).map((entry) => entry.name));
            return programNames(manifests(), readManifests(root, index().files, TOOL_MANIFEST).map(({ manifest }) => manifest), linked);
        }),
        isIgnored: (rel) => runtime.spawnCommand('git', ['-C', root, 'check-ignore', '-q', '--no-index', '--', rel], { stdio: 'ignore' }).status === 0,
        locate: (command) => runtime.locate(command),
    };
}

export function checkText({
    root, file, text, template = null, docsRoot = resolveDocsRoot(root), tree = projectTree(root), locate = tree.locate, isIgnored = tree.isIgnored,
}: CheckInput): ReportedFinding[]
{
    const input = { root, file, text, template, seedTemplate: template ?? readFileOrNull(TEMPLATE_DEFAULT), docsRoot, legacyDocsRoot: LEGACY_DOCS_ROOT };
    return checkFile(input, { ...tree, locate, isIgnored });
}

const isInstructionFile = (rel: string): boolean => INSTRUCTION_FILES.includes(path.posix.basename(rel));

// The project's files as git sees them (tracked, plus untracked it does not ignore), else a walk that
// skips the vendored and build folders by name and reads no folder inside a `.claude/`.
function listFiles(root: string): string[]
{
    const listed = runtime.spawnCommand('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: GIT_OUTPUT_MAX });
    if (listed.status === 0) return listed.stdout.split('\0').filter((rel) => rel && !rel.split('/').some((segment) => SKIP_DIRS.has(segment)));
    return walkProject(root).files.filter((rel) => !rel.split('/').slice(0, -2).includes(CLAUDE_DIR));
}

// The instruction files to check: the root ones and .claude/'s even where git ignores them (they load all the same), plus
// every part's own. One git still tracks and the disk no longer holds - moved or deleted, not committed yet - is none.
export function findFiles(root: string): string[]
{
    const own = ['', `${CLAUDE_DIR}/`].flatMap((dir) => INSTRUCTION_FILES.map((name) => `${dir}${name}`));
    const parts = listFiles(root).filter((rel) => isInstructionFile(rel) && !rel.startsWith(`${CLAUDE_DIR}/`));
    return [...new Set([...own, ...parts])].filter((rel) => exists(path.join(root, rel))).sort();
}

function isSameFile(one: string, other: string): boolean
{
    return exists(one) && exists(other) && fs.realpathSync(one) === fs.realpathSync(other);
}

// An AGENTS.md a CLAUDE.md keeps from loading. The user's own ~/.claude/CLAUDE.md does not count, though a project under the
// home folder has it on its path, and neither does a CLAUDE.md linked to the AGENTS.md itself
// (code.claude.com/docs/en/memory, 'When Claude Code reads AGENTS.md').
export function shadowedRows(root: string, targets: readonly string[]): ReportedFinding[]
{
    const top = path.resolve(root);
    const userMemory = path.join(os.homedir(), CLAUDE_DIR, USER_MEMORY_FILE);
    return targets.filter(isAgentsFile).flatMap((target) =>
    {
        const agents = path.join(top, target);
        return shadowingFiles(top, target)
            .filter((file) => isFile(file) && !isSameFile(file, userMemory) && !isSameFile(file, agents) && !letsAgentsLoad(readFileOrNull(file) ?? '', file, agents))
            .map((file) => shadowedRow(top, target, file));
    });
}
