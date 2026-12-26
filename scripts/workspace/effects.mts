// The workspace verbs and the outside world: the environment, the folders they read, the answers file and the installer runs they start.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeJson } from '../core/json-write.mts';
import { BRAND } from '../install/brand.mts';
import * as rt from '../install/runtime.mts';
import * as stamp from '../install/stamp-command.mts';
import * as ws from '../install/workspace.mts';
import { arg, bad } from './arguments.mts';
import { ASK_LINES, PLAN_TIMEOUT_MS, PREFLIGHT_TIMEOUT_MS, UPDATE_TIMEOUT_MS } from './constants.mts';
import type { BackRead, TreeRow, UpdateRun } from './types.mts';
import { nativeRealPath, readJsonOrNull } from '../core/disk-reads.mts';

export const env = process.env;
export const exec = rt.execCommand;
/** The snapshot this CLI runs from. */
export const SNAPSHOT_ROOT = path.join(import.meta.dirname, '..', '..');
const PREFLIGHT = path.join(SNAPSHOT_ROOT, 'scripts', 'update-preflight.js');
const WORKSPACE = path.join(SNAPSHOT_ROOT, 'scripts', 'workspace.js');

// Loaded only where a verb needs them, never at the top: install/nested.mts and install/alfred-code-command.mts reach
// stack/hooks/hook-prelude.mts, whose load applies the cwd project's variables to `process.env`, which `role --answer
// leave` then reads (AC15, AC24 of install-workspace-child.test.mts).
export const loadNested = () => import('../install/nested.mts');
export const loadInstaller = () => import('../install/alfred-code-command.mts');

export const exists = (place: string): boolean => fs.existsSync(place);

// The run's --root, checked and resolved once; a later call returns the first answer.
let rootMemo: string | null = null;
export function rootArg(): string
{
    if (rootMemo !== null) return rootMemo;
    const root = arg('--root');
    if (!root) throw bad('--root <dir> is required');
    if (!exists(root)) throw bad(`--root ${root} does not exist`);
    rootMemo = nativeRealPath(root);
    return rootMemo;
}

const installerOf = (source: string): string => path.join(source, 'scripts', 'install', 'alfred-code.js');
export function sourceArg(): string
{
    const source = arg('--source');
    if (!source) throw bad('--source <repo> is required');
    if (!exists(installerOf(source))) throw bad(`--source ${source} holds no scripts/install/alfred-code.js`);
    return path.resolve(source);
}

/** The release `source` holds, or '?'. */
export function versionOf(source: string): string
{
    const manifest = readJsonOrNull(path.join(source, 'setup-plugin', '.claude-plugin', 'plugin.json'));
    return manifest && typeof manifest === 'object' && 'version' in manifest && manifest.version ? String(manifest.version) : '?';
}

/** A project row below the top that sits in the top's own git repository: the cascade would resolve it to the top. */
export const isSameRepoChild = (row: TreeRow, top: string): boolean => row.depth > 0 && row.state === 'ok' && ws.sameRepo(row.root, top, { exec });

/** Runs `body` with a temp folder of its own, taken away when it ends. */
export function withTempFolder(prefix: string, body: (folder: string) => void): void
{
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    try { body(folder); }
    finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

// One `node` run in a project, its output captured.
function runNode(argv: string[], options: { cwd?: string; timeout: number; env?: NodeJS.ProcessEnv }): UpdateRun
{
    const got = rt.spawnCommand(process.execPath, argv, { ...options, encoding: 'utf8', stdio: 'pipe' });
    return { error: got.error, status: got.status, said: String(got.stdout || '') };
}

// The installer's update of the project at `root` for what it holds already.
const runInstaller = (root: string, source: string, timeout: number, more: string[]): UpdateRun =>
    runNode([installerOf(source), 'update', '--source', source, '--scope', stamp.installScope(root), '--installed-only', ...more], { cwd: root, timeout });

/** A project's own update, its pins kept. */
export const runUpdate = (root: string, source: string, more: string[] = []): UpdateRun => runInstaller(root, source, UPDATE_TIMEOUT_MS, ['--keep-pins', ...more]);

/** The cascade of the projects below `root`, as a run of its own. */
export const runCascade = (root: string, source: string): UpdateRun => runNode([WORKSPACE, 'cascade', '--root', root, '--source', source], { timeout: UPDATE_TIMEOUT_MS, env });

/** A project's read-back through the installer's own --print-plan, from `parentPlan` when it is a child: { file, plan }
 *  or { why } - Task 9's checks (failures, an unreadable settings file, a blind listing) included. */
export function readBack(root: string, source: string, file: string, parentPlan: string | null): BackRead
{
    const run = runInstaller(root, source, PLAN_TIMEOUT_MS, ['--print-plan', '--plan-out', file, ...(parentPlan ? ['--parent-plan', parentPlan] : [])]);
    if (run.error || run.status !== 0) return { why: run.error ? run.error.message : `the read-back exited ${run.status}` };
    const read = ws.readPlan(file);
    return read.plan ? { file, plan: read.plan } : { why: read.why };
}

/** The project's own asks, as update-preflight prints them for it. */
export const asksOf = (root: string): string[] => runNode([PREFLIGHT, '--asks', '--root', root], { cwd: root, timeout: PREFLIGHT_TIMEOUT_MS }).said
    .split('\n').filter((line) => ASK_LINES.some((re) => re.test(line)));

/** The answers file as a map by project. An absent file is a walk that answered nothing; any other fault leaves the file as it is. */
export function readAnswers(file: string): Record<string, unknown>
{
    let text;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return {}; throw bad(`the answers file ${file} could not be read`); }
    let data;
    try { data = JSON.parse(text); }
    catch { throw bad(`the answers file ${file} does not parse - left as it is`); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad(`the answers file ${file} is not a { "<project>": [...] } map - left as it is`);
    return data;
}
export const writeAnswers = (file: string, answers: Record<string, unknown>): void => writeJson(file, answers);

// What a run changed: every file under .claude/ and the workspace file, by path, size and sha256 - the stamp read
// without its two run times, which every run rewrites.
export function treeHash(root: string)
{
    const rows: string[] = [];
    const add = (file: string, label: string) =>
    {
        let body;
        try { body = fs.readFileSync(file); }
        catch { return; }
        if (path.basename(file) === BRAND.stamp) body = Buffer.from(String(body).replace(/^installed(?:-ms)?:.*$/gm, ''));
        rows.push(`${label} ${body.length} ${crypto.createHash('sha256').update(body).digest('hex')}`);
    };
    const walk = (dir: string, rel: string): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const e of entries.sort((a, b) => a.name.localeCompare(b.name)))
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory() && !e.isSymbolicLink()) walk(p, `${rel}/${e.name}`);
            else add(p, `${rel}/${e.name}`);
        }
    };
    walk(path.join(root, '.claude'), '.claude');
    const own = ws.readWorkspace(root, { env }).file;
    if (own) add(own, path.basename(own));
    return rows.join('\n');
}
