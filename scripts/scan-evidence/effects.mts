// What the scans read of the disk and of git: the walk, the file texts, the capture stamp and the root's own facts.
import fs from 'node:fs';
import path from 'node:path';
import { relPosix } from '../core/paths.mts';
import { readCapped } from '../core/text-files.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { readWorkspace } from '../install/workspace.mts';
import { underAny } from '../scan-evidence-children/merge.mts';
import { BUILD_PROPS } from '../scan-evidence-stacks/constants.mts';
import { testRelsOf } from '../scan-evidence-stacks/csproj.mts';
import { detectStacks } from '../scan-evidence-stacks/detect.mts';
import { readStackFacts } from '../scan-evidence-stacks/effects.mts';
import type { StackReport } from '../scan-evidence-stacks/types.mts';
import { GIT_LIST_BYTES, MAP_HOMES, MAP_NAMES, MAX_DEPTH, PROVISIONAL, ROOT_ROLE, SKIP_DIRS } from './constants.mts';
import { dotnetProjects } from './dotnet-projects.mts';
import { readManifests } from './manifests.mts';
import { orientationText } from './orientation.mts';
import { collectPackages, findSignals, versionConflicts } from './signals.mts';
import type { Catalog, FileSource, Found, Judgment, ScanOptions, VersionConflict, WalkOptions, WalkReport } from './types.mts';
import { isFile, entriesOf } from '../core/disk-reads.mts';
import { GIT_ENTRY } from '../install/links-constants.mts';

const DISK: FileSource = { read: readCapped, exists: (file) => fs.existsSync(file) };

const holdsRepo = (entries: readonly fs.Dirent[]): boolean => entries.some(entry => entry.name === GIT_ENTRY);

// A folder the cap leaves out holds something the scan would read: an entry that is no skip-listed folder, and, under
// `pruneRepos`, no `.git` (a repository of its own is left out by choice, not by the cap).
function leavesOut(dir: string, pruneRepos: boolean): boolean
{
    const entries = entriesOf(dir);
    if (pruneRepos && holdsRepo(entries)) return false;
    return entries.some(entry => !(entry.isDirectory() && SKIP_DIRS.has(entry.name)));
}

function gitListing(root: string): string[]
{
    const listing = rt.spawnCommand('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_LIST_BYTES });
    return listing.status === 0 ? String(listing.stdout || '').split('\0').filter(Boolean) : [];
}

function listedFiles(root: string, listed: readonly string[], exclude: string[], report: WalkReport | null): string[]
{
    return listed.filter(rel =>
    {
        const parts = rel.split('/');
        if (parts.slice(0, -1).some(dir => SKIP_DIRS.has(dir)) || underAny(rel, exclude)) return false;
        if (parts.length <= MAX_DEPTH + 1) return true;
        if (report) report.capped = true;
        return false;
    }).map(rel => path.join(root, rel)).filter(isFile);
}

// The depth cap ends it, on a circle of linked folders too: a link is no directory entry, so none is entered.
function folderFiles(root: string, nested: string[] | null, { exclude, report, pruneRepos }: { exclude: string[]; report: WalkReport | null; pruneRepos: boolean }): string[]
{
    const files: string[] = [];
    const visit = (dir: string, depth: number): void =>
    {
        if (depth > MAX_DEPTH) return;
        const entries = entriesOf(dir);
        const ownRepo = depth > 0 && holdsRepo(entries);
        if (nested && ownRepo) nested.push(relPosix(root, dir));
        if (ownRepo && pruneRepos) return;
        for (const entry of entries)
        {
            const below = path.join(dir, entry.name);
            if (!entry.isDirectory()) { files.push(below); continue; }
            if (SKIP_DIRS.has(entry.name)) continue;
            if (underAny(relPosix(root, below), exclude))
            {
                if (nested && fs.existsSync(path.join(below, GIT_ENTRY))) nested.push(relPosix(root, below));
                continue;
            }
            if (depth === MAX_DEPTH && report && leavesOut(below, pruneRepos)) report.capped = true;
            visit(below, depth + 1);
        }
    };
    visit(root, 0);
    return files;
}

/**
 * Lists a project's files. Inside git, the files git keeps - tracked, plus untracked it does not ignore - so an ignored tool
 * cache (a mutation-test sandbox, a CLI build cache, a browser profile) is never read as a module (audit 2026-10-10); the
 * skip-list and the depth cap hold either way. Outside git, or where git lists nothing (an ignored root), the folder walk.
 * @param root - The project folder.
 * @param nested - Collects each folder below the root that holds a `.git` entry (a repo of its own, file or folder) the
 * folder walk read into; git's own listing never enters one.
 * @param options - `exclude` (root-relative posix folders) drops a path under one on the git branch and is not entered on
 * the folder branch (its own `.git` still lands in `nested`). `pruneRepos` stops the folder branch at a folder below the root
 * that holds a `.git` entry: a repository of its own, joined, ignored or unrelated. `report` gets `capped = true` when a file
 * or folder past the depth cap was left out, so a caller can tell a cut tree from a whole one.
 * @returns The absolute paths, sorted.
 */
export function walk(root: string, nested: string[] | null = null, { exclude = [], report = null, pruneRepos = false }: WalkOptions = {}): string[]
{
    const listed = gitListing(root);
    const files = listed.length ? listedFiles(root, listed, exclude, report) : folderFiles(root, nested, { exclude, report, pruneRepos });
    return files.sort();
}

/**
 * Walks a project and leaves out every file under an excluded folder, on either branch of the walk.
 * @param root - The project folder.
 * @param exclude - Root-relative posix folders.
 * @param nested - As `walk` takes it.
 * @returns The absolute paths, sorted.
 */
export function walkOutside(root: string, exclude: string[], nested: string[] | null = null): string[]
{
    return walk(root, nested, { exclude }).filter(file => !underAny(relPosix(root, file), exclude));
}

/**
 * Matches a project's files against the evidence catalog.
 * @param root - The project folder.
 * @param catalog - The signal definitions of meta/evidence.json.
 * @param nested - As `walk` takes it.
 * @param options - `exclude`: folders whose files are dropped before anything is read, the projects below a root. `files`:
 * absolute paths a caller already walked, read as they are with nothing walked again.
 * @returns The first hit per entry; a pattern that does not compile is named on stderr and skipped.
 */
export function scan(root: string, catalog: Catalog, nested: string[] | null = null, { exclude = [], files: walked = null }: ScanOptions = {}): Found
{
    const files = walked || walkOutside(root, exclude, nested);
    const props = files.filter(file => path.basename(file) === BUILD_PROPS).map(file => relPosix(root, file));
    const testRels = testRelsOf(dotnetProjects(root, files, DISK), props);
    return findSignals(catalog, { root, files, testRels }, DISK, (line) => console.error(line));
}

/**
 * Names the stacks a project's files show: the one stack list (`scan-evidence-stacks/`), built on `dotnetProjects`' own reading
 * of each csproj, so a test project is told from an app.
 * @param root - The project folder.
 * @param options - As `scan` takes them.
 * @returns The stacks, the folders each was found in and whether every .NET project is a library.
 */
export function detectedStacks(root: string, { exclude = [], files: walked = null }: ScanOptions = {}): StackReport
{
    const files = walked || walkOutside(root, exclude);
    return detectStacks(readStackFacts(root, files, dotnetProjects(root, files, DISK)));
}

/**
 * Finds the judgment catalog's items whose guidance targets a newer major than the project runs.
 * @param root - The project folder.
 * @param judgment - The judgment catalog.
 * @returns One row per item in conflict.
 */
export function findVersionConflicts(root: string, judgment: Judgment): VersionConflict[]
{
    return versionConflicts(collectPackages(root, walk(root), DISK), judgment);
}

// The capture stamp every doc under the docs root opens with, from git itself; a tree outside git says so.
function captureLine(root: string): string
{
    const git = (...args: string[]): string | null =>
    {
        try { return rt.execCommand('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
        catch { return null; }
    };
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (git('rev-parse', '--git-dir') === null) return `Captured: no git, ${date}`;
    // symbolic-ref, not rev-parse --abbrev-ref: a fresh repo has a branch before it has a commit to resolve.
    const branch = git('symbolic-ref', '--short', '-q', 'HEAD');
    const sha = git('rev-parse', '--short', 'HEAD');
    const dirty = git('status', '--porcelain') ? '+dirty' : '';
    return `Captured: ${branch || 'detached'}@${sha || 'no-commits'}${dirty}, ${date}`;
}

/**
 * Writes the first-look document of a project.
 * @param root - The project folder.
 * @returns The document, or null when no manifest here is one the scan reads.
 */
export function orientation(root: string): string | null
{
    // Shallowest first: the top-level app leads its row, a nested tool or fixture package follows it.
    const byDepth = (a: string, b: string): number => a.split(path.sep).length - b.split(path.sep).length || (a < b ? -1 : a > b ? 1 : 0);
    const manifests = readManifests(root, walk(root).sort(byDepth), DISK);
    return manifests && orientationText(manifests, captureLine(root));
}

/**
 * Says why the first-look document may not be written to a file. A provisional file is refreshed; a file the capture wrote, or
 * any file beside the capture's own map, is never replaced: the scan exists for a project with NO capture.
 * @param out - The file asked for.
 * @returns The reason, or null where the file may be written.
 */
export function captureInTheWay(out: string): string | null
{
    const existing = readCapped(out);
    if (existing !== null && !existing.includes(PROVISIONAL)) return `${out} is not provisional - the architecture capture wrote it; nothing replaced`;
    const folder = path.dirname(out);
    const maps = [...MAP_NAMES.map(name => path.join(folder, name)), ...MAP_HOMES.map(parts => path.join(path.dirname(folder), ...parts))];
    const map = maps.find(file => fs.existsSync(file));
    return map === undefined ? null : `${map} exists - the architecture capture already ran here; nothing written`;
}

function realOf(file: string): string
{
    try { return fs.realpathSync.native(file); }
    catch { return file; }
}

// Both paths are compared real and '/'-separated, case-folded on Windows - Git for Windows prints `C:/...`.
function samePath(a: string, b: string): boolean
{
    const comparable = (file: string): string =>
    {
        const text = realOf(file).split(path.sep).join('/').replace(/\/+$/, '');
        return process.platform === 'win32' ? text.toLowerCase() : text;
    };
    return comparable(a) === comparable(b);
}

function isWorkspaceRoot(root: string): boolean
{
    try
    {
        const { view } = readWorkspace(root, { env: process.env });
        return view.role === ROOT_ROLE || (view.children || []).length > 0;
    }
    catch { return false; }
}

/**
 * Names the root the scan read, and warns when it sits below a repo's top or read into a nested repo (not in a workspace root,
 * whose child projects are its own to read). A shell cwd that drifted above the project made `--root .` read another project's
 * manifests with no word of it (the user's report on 3.9.2, 2026-11-10).
 * @param root - The scanned root.
 * @param nested - The nested repos the walk read into.
 * @param role - init's answer to the role ask (`--role root`): init writes the role at its install step, after this scan, so a
 * first-time Root answer is not on disk yet.
 * @returns The `root:` line, then a line per warning.
 */
export function rootLines(root: string, nested: readonly string[], role: string = ''): string[]
{
    const real = realOf(root);
    const lines = [`root: ${real}`];
    const topLevel = rt.spawnCommand('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const top = topLevel.status === 0 ? String(topLevel.stdout || '').trim() : '';
    if (top && !samePath(top, root)) lines.push(`!! scan-evidence: ${real} is below the repo ${top} - is --root the project?`);
    if (nested.length && role !== ROOT_ROLE && !isWorkspaceRoot(root))
        lines.push(`!! scan-evidence: signals from nested repos ${nested.join(', ')} - each is its own project; check --root`);
    return lines;
}
