// layout.mts - THE ONE HOME of the 2.8.0 data-root layout (the user's rulings of 2026-10-20). The data root holds
// three things, grouped by who writes them and whether they are committed:
//   <data root>/docs/         what the project is - committed when ALFRED_CODE_DOCS_VERSIONING is git
//   <data root>/state/        the hooks' live state - approvals/ (what the user said yes to), sessions/ (scratch
//                             for running sessions) and history/ (one record per session); never committed
//   <data root>/statistics/   the ledgers - hook-blocks/, tools-usage/, usage-report/, docs-log.jsonl; never committed
// Before 2.8.0 all of it sat under the docs root. The core plugin updates its hooks itself, while the folders move
// only when /alfred-code:update runs, so a hook WRITES the new path and READS the new path first, the old one second
// (findState / findStats / planDirs), while an install that was never updated still holds the old one. LAYOUT_MOVES is
// the move map the installer applies (scripts/install/docs-layout.mts migrateLayout). Only Node's own modules are imported (fs,
// path, os) plus the sibling parts below, which reach ./workspace-file.mts, the workspace record's one reader - itself an engine: the engines copy
// all of them beside themselves (HOOK_ENGINES) and load them with no prelude.
// The code sits in the sibling parts `layout-*.mts` (the 350-line cap), copied with it as engines too; this file keeps the state paths and
// settingFrom and re-exports what others read of the parts.
import fs, { type Dirent } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLAN_ID } from './layout-constants.mts';
import { dataRoot, docsRoot, envOf, exists, pick } from './layout-plans.mts';
import type { Env } from './layout-types.mts';

const STATE_KINDS = new Set(['approvals', 'sessions', 'history', 'handoff', 'quality-runs']);
const kindOf = (kind: string): string =>
{
    if (!STATE_KINDS.has(kind)) throw new Error(`layout: unknown state kind '${kind}'`);
    return kind;
};
export const statePath = (root: string, kind: string, name: string, env: Env = process.env): string => path.resolve(root, dataRoot(env), 'state', kindOf(kind), name);
// The wip route's two state files, both in sessions/ (stack-auto-run plan, task 4). Each id in a name is cut to letters, digits,
// dash and underscore - any other character becomes an underscore - so no id moves a file out of the folder, and a reader
// opens the exact name it computes, never a prefix scan. A name that joins ids joins them with a dot, which no id holds, so
// two sets of ids never make one name.
const nameId = (id: unknown): string => String(id).replace(/[^A-Za-z0-9_-]/g, '_') || '_';
// The branches a session's `plan-status.js fail --wip-branch` vouched for, one JSON line each: { branch, plan, task, at }.
export const wipBranchesFile = (root: string, sessionId: string, env: Env = process.env): string => statePath(root, 'sessions', `wip-branches-${nameId(sessionId)}.jsonl`, env);
// What the working tree held when a task started: { session, plan, task, at, head, dirty }.
export const taskStartFile = (root: string, sessionId: string, planId: string, taskId: string, env: Env = process.env): string =>
    statePath(root, 'sessions', `task-start-${nameId(sessionId)}.${nameId(planId)}.${nameId(taskId)}.json`, env);
export const legacyStatePath = (root: string, kind: string, name: string, env: Env = process.env): string =>
    path.resolve(root, docsRoot(env), kindOf(kind) === 'history' ? 'history' : 'flow', name);
export const findState = (root: string, kind: string, name: string, env: Env = process.env): string => pick(statePath(root, kind, name, env), legacyStatePath(root, kind, name, env));
export const approvalPath = (root: string, planId: unknown, env: Env = process.env): string =>
{
    if (planId === undefined || planId === null || planId === '') return statePath(root, 'approvals', 'APPROVAL', env);
    if (!PLAN_ID.test(String(planId))) throw new Error(`layout: '${planId}' is no plan id (${PLAN_ID.source})`);
    return statePath(root, 'approvals', path.join(String(planId), 'APPROVAL'), env);
};
// The root stamp and every plan's, the ones that exist, root first then by plan id.
export function approvalStamps(root: string, env: Env = process.env): string[]
{
    const dir = statePath(root, 'approvals', '', env);
    const out: string[] = [];
    if (exists(path.join(dir, 'APPROVAL'))) out.push(path.join(dir, 'APPROVAL'));
    let entries: Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return out; }
    for (const e of entries.filter((d) => d.isDirectory() && PLAN_ID.test(d.name)).map((d) => d.name).sort())
    {
        const file = path.join(dir, e, 'APPROVAL');
        if (exists(file)) out.push(file);
    }
    return out;
}
// ---- one setting read from outside a session --------------------------------------------------------------------------
// The workspace chain's hook-side twin of scripts/install/workspace-chain.mts chain() lives in layout-chain.mts: the hooks cannot require the
// installer, so the same files are read there with Node's own modules alone, and tests/layout-workspace.test.mts holds the two equal on
// every tree. The reader below is stack/mcp/data-root.mts's, copied but for the type of env (data-path-setting in meta/shared-rules.json).

// One ALFRED_CODE_<suffix> setting as a script outside a session sees it: the shell env, then this machine's file before
// the shared one, then the account's.
export function settingFrom({ env, projectDir, suffix }: { env: Record<string, string | undefined>, projectDir?: string | undefined, suffix: string }): string
{
    const read = (e: Record<string, string | undefined>) => envOf(e, suffix);
    const own = String(read(env) || '').trim();
    if (own || !projectDir) return own;
    const account = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    for (const file of [
        path.join(projectDir, '.claude', 'settings.local.json'),
        path.join(projectDir, '.claude', 'settings.json'),
        path.join(account, 'settings.json'),
    ])
    {
        try
        {
            const value = String(read((JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) || {}).env || {}) || '').trim();
            if (value) return value;
        }
        catch { /* absent, unreadable or malformed: the next file answers */ }
    }
    return '';
}

// The module's face: its callers name this file, whichever part holds the name.
export { DOCS_MEMORY_REFUSAL, MEMORY_NAME_MAX, PLAN_DEVICE, PLAN_ID } from './layout-constants.mts';
export { dataRoot, docsRoot, flowKind, underDataRoot, underStateOnly, statsPath, legacyStatsPath, findStats, planDirs, planIdOf, planFolderId,
    planFiles, planOf, ARCH_RENAME, runBookKey, LAYOUT_MOVES } from './layout-plans.mts';
export { holdsRecord, sessionRoot, realpathOrSelf, dirKey, worktreeMain, gitTopOf, projectRootOf } from './layout-roots.mts';
export { dataRootOf, pathKey, ownWorkspace, workspaceChain } from './layout-chain.mts';
export { AGENTS_DEFAULT, AGENTS_KEY, ALLOW_OUTSIDE_ENV, ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE, ALLOW_OUTSIDE_KEY, ALLOW_OUTSIDE_MAX, ALLOW_OUTSIDE_NOREPO_NOTE,
    ALLOW_OUTSIDE_TRACKED_NOTE, ALLOW_REFUSED_ACCOUNT, ALLOW_REFUSED_FORM, ALLOW_REFUSED_HOME, ALLOW_REFUSED_PLUGINS, ALLOW_REFUSED_PROJECT, ALLOW_REFUSED_ROOT,
    AUTO_RUN_KEY, AUTO_RUN_PRESENCE_KEY, CHAIN_PRUNE_NEVER, CLAUDE_NOT_SERVED, COMMENT_LINE, CURSOR_NOT_SERVED, DOTENV_LINE, EXPERIENCE_KEYS, EXPERIENCE_MAX, LIST_KEYS, MEMBER_NEVER,
    MODE_KEYS, OLD_KEYS,
    VARIABLE_JSON_NAMES, VARIABLE_KEYS } from './layout-variables-constants.mts';
export { OLD_VARIABLES_FILE, OLD_VARIABLES_LEDGER, VARIABLES_FILE, VARIABLES_LEDGER, envNameOf, jsonNameOf, listOf, parseVariablesJson, readDotenv, readText,
    readVariables, splitList, unquote, variablesFileOf, variablesName } from './layout-variables-json.mts';
export { agentsLine, experienceProblem, experienceShown, parseAgents, shownAgents } from './layout-agents.mts';
export { allowOutsideOfParsed, allowOutsideRefusal } from './layout-allow-outside.mts';
export { workspaceOn, valueIn, mainCounterpart, variablesOf, hooksOffOf, inheritedModes, launchEnv, applyVariables, planPageOn, allowOutsideOf, ownVariablesFiles,
    agentsOf, claudeServed, variablesUnread, heldUnread } from './layout-variables.mts';
export { managedSettingsFile, memoryDirNamed, memoryDirSetting, memoryDirsOf, defaultMemoryDirs, localSettingsFile, modeFile, staleLocalMemory, staleLocalMemoryFiles,
    trustedMemoryDir, trustedAdditionalDirs, docsRootOf } from './layout-memory.mts';
export { unsafeLinkPath, unsafeLinkWalk } from './layout-links.mts';
export { docsMemoryDir, docsMemoryRefusal, memoryRowHash, memoryRowMatches, memoryFiles, docsMemoryShare, chainProjectOf, memberOf, hasMembers, enterMember,
    ancestorPrefsDirs, topMember, workspaceMemoryOf } from './layout-docs-memory.mts';
export type { AgentsRead, AllowOutsideRead, AllowRefusalContext, EmptyMove, FlowMove, FolderMove, LayoutMove, UnreadVariables, VariablesPos, VariablesRead } from './layout-types.mts';
