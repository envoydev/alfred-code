// What init's plan reads from the machine: the tools on it, git, the project's folders and the installer's own state.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { dataRootOf } from '../../stack/mcp/data-root.mts';
import { planHud, resolveConfigDir } from '../hud-statusline-command.mts';
import { resolveDocsRoot } from '../install/copy.mts';
import { autoUpdateState } from '../install/marketplace-autoupdate-command.mts';
import { spawnCommand, which } from '../install/runtime.mts';
import { stampFiles } from '../install/stamp-command.mts';
import { accountPaths, instructionsBothState, roleOf } from '../install/workspace.mts';
import { probeTsServer } from '../ts-server/effects.mts';
import { captureRows } from './captures.mts';
import { DEFAULT_MODES, MEMORY_COPY, MEMORY_DOCS_OUT_OF_GIT, MEMORY_DOCS_WRITABLE, NO_LEFTOVERS, WORKSPACE_CHILDREN } from './constants.mts';
import { hudRow, serverRows } from './machine.mts';
import type { Inventory, Modes, Planned, PlanInput, Probes } from './types.mts';

const require = createRequire(import.meta.url);
const REPO = path.join(import.meta.dirname, '..', '..');

const PROBES: Probes = { has: (bin, env = process.env) => which(bin, { env }), file: fs.existsSync, tsServer: (env = process.env) => probeTsServer(env) };

const homeOf = (env: NodeJS.ProcessEnv): string => env.HOME || env.USERPROFILE || os.homedir();

/** The repository `dir` is in: its top folder, `null` for none, `undefined` where git cannot answer. */
function repositoryOf(dir: string, env: NodeJS.ProcessEnv): string | null | undefined
{
    const answer = spawnCommand('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] });
    if (!answer || answer.error || typeof answer.status !== 'number') return undefined;
    return answer.status === 0 ? String(answer.stdout || '').trim() : null;
}

// One spelling per folder, its links followed; Windows compares without case.
function realPath(file: string): string
{
    let real: string;
    try { real = fs.realpathSync.native(file); } catch { real = path.resolve(file); }
    return process.platform === 'win32' ? real.toLowerCase() : real;
}

function isWorkspaceRecordRoot(root: string, env: NodeJS.ProcessEnv): boolean
{
    try { return roleOf(root, { env, log: () => false }).kind === 'root'; } catch { return false; }
}

// How many folders right under `root`, linked ones included, are repositories.
function childRepositories(root: string): number
{
    let names: string[];
    try { names = fs.readdirSync(root); } catch { return 0; }
    return names.filter((name) => fs.existsSync(path.join(root, name, '.git'))).length;
}

// A root in no repository that its workspace record, or its child repositories, name a workspace: it has no code of its own for the
// architecture and code-style seats. A repository at HOME, a dotfiles checkout, is not the root's own. Where git cannot answer
// nothing is known, so the root plans as any other.
function isBareWorkspaceRoot(root: string, env: NodeJS.ProcessEnv): boolean
{
    const repository = repositoryOf(root, env);
    if (repository === undefined) return false;
    if (repository !== null && realPath(repository) !== realPath(homeOf(env))) return false;
    return isWorkspaceRecordRoot(root, env) || childRepositories(root) >= WORKSPACE_CHILDREN;
}

/**
 * What init does in this project, nothing written.
 * @param input - `probe` answers for this machine's tools, `pluginRoot` is the installed plugin's folder where init runs from one,
 *   `managedFile` another managed settings file than the machine's.
 */
export function plan({ inv, root, platform = process.platform, env = process.env, probe = PROBES, pluginRoot = '', managedFile }: PlanInput): Planned
{
    // A caller that answers for some tools only leaves the TypeScript server's own files unknown, never probed.
    const probes: Probes = { has: probe.has, file: probe.file ?? fs.existsSync, tsServer: probe.tsServer ?? (() => 'unknown') };
    const configDir = resolveConfigDir({ env });
    const hudCommand = `node "${path.join(REPO, 'scripts', 'hud-statusline.js')}" --config-dir "${configDir}" --project "${root}"`;
    // The project's library copy of a skill wins over the plugin's.
    const skillFile = (skill: string): string | undefined => [path.join(root, '.claude'), ...(pluginRoot ? [path.join(pluginRoot, 'stack')] : []), path.join(REPO, 'stack')]
        .map((dir) => path.join(dir, 'skills', skill, 'SKILL.md'))
        .find((file) => fs.existsSync(file));
    return {
        machine: [...serverRows({ inv, home: homeOf(env), isWindows: platform === 'win32', env, probe: probes }),
            hudRow(planHud({ configDir, project: root, platform, env }).item, hudCommand)],
        captures: captureRows({ inv, root, docs: resolveDocsRoot(root).replace(/[\\/]+$/, ''), isBareWorkspace: isBareWorkspaceRoot(root, env), exists: fs.existsSync, skillFile }),
        instructionsBoth: instructionsBothState({ projectRoot: root, env, ...accountPaths(env) }),
        autoUpdate: autoUpdateState({ projectRoot: root, env, managedFile }),
    };
}

/** The modes and the memory facts step 4 of init asks from; the defaults where they cannot be read. */
export function modesOf(root: string): Modes
{
    try
    {
        // Required here, not imported: tools-command.mts applies the project's variables as it loads, and only an unattended run reads it.
        const tools = require('../../stack/skills/capture-preferences/scripts/tools-command.mts') as typeof import('../../stack/skills/capture-preferences/scripts/tools-command.mts');
        const lines = tools.memoryPlanLines({ projectRoot: root, target: 'docs' });
        return {
            memory: tools.memoryMode({ projectRoot: root }),
            ownNavigation: tools.jobOrder({ projectRoot: root, job: 'navigation' }).own,
            docsWritable: lines.some((line) => line.startsWith(MEMORY_DOCS_WRITABLE)),
            copyCount: Number(lines.map((line) => MEMORY_COPY.exec(line)?.[1]).find(Boolean) ?? 0),
            docsCommitted: !lines.some((line) => MEMORY_DOCS_OUT_OF_GIT.test(line)),
        };
    }
    catch { return DEFAULT_MODES; }
}

/**
 * What an earlier install left in the project of `cwd`: its data folder with the names in it, where it holds anything and no stamp
 * says an install is here; else 'none'.
 */
export function leftovers(cwd: string = process.cwd()): string
{
    try
    {
        const projectRoot = repositoryOf(cwd, process.env) || cwd;
        if (stampFiles({ projectRoot }).read) return NO_LEFTOVERS;
        const { root } = dataRootOf({ projectDir: projectRoot });
        const names = fs.readdirSync(path.join(projectRoot, ...root.split('/'))).sort();
        return names.length ? `${root}/ (${names.join(', ')})` : NO_LEFTOVERS;
    }
    catch { return NO_LEFTOVERS; }
}

/** @throws An Error on a file that cannot be read or holds no JSON object. */
export function readInventory(file: string | undefined): Inventory
{
    if (file === undefined) throw new Error('no file named');
    const inventory = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!inventory || typeof inventory !== 'object') throw new Error('not an object');
    return inventory;
}
