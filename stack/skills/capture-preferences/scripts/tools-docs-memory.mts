// tools-docs-memory.mts - docs memory: the place, its state, its leak rows and the memory lines of the plan and the start line.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import type { DocsState, Env, MemorySetting, Refusal, SecretChain, Share } from './tools-types.mts';
import { engine, hookEngine, loader, readText } from './tools-base.mts';
import { readJsonFile } from './tools-registrations.mts';
import { jobOrder } from './tools-order.mts';
import { memoryMode, memorySetting, stackSwitchOff, teamSwitchOff } from './tools-memory.mts';

// ---------------------------------------------------------------- docs memory (memory P3)
// The place, the setting and the refusal come from layout.mts (docsMemoryDir, memoryDirSetting, docsMemoryRefusal,
// docsMemoryShare), the installer's rule, so the lines here never disagree with what an update writes.

// A folder as the memory lines show it: project-relative, `~/`-relative, or in full.
function placeShown(projectRoot: string, abs: string, home: string = os.homedir()): string
{
    const real = (p: string): string => (loader && loader.realpathOrSelf ? loader.realpathOrSelf(p) : path.resolve(p));
    const at = real(abs);
    const under = (dir: string): string | null =>
    {
        const rel = path.relative(real(dir), at);
        return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null;
    };
    const inProject = under(projectRoot);
    if (inProject !== null) return inProject;
    const inHome = under(home);
    return inHome !== null ? `~/${inHome}` : at.split(path.sep).join('/');
}
const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');
// Whether a value is the one the stamp's row vouches for: through the loader's place-under-the-project match, else (a
// loader too old to know it) the row as an absolute value.
const rowMatches = (value: unknown, hash: string | null): boolean => (typeof engine().memoryRowMatches === 'function' ? (engine().memoryRowMatches as (value: unknown, hash: string | null) => boolean)(value, hash)
    : hash !== null && sha256(JSON.stringify(value)) === hash);
// The stamp's hash of the stack's own autoMemoryDirectory (the installer's ledger row, memory-dir.mts), or null.
function stackMemoryRow(projectRoot: string): string | null
{
    const text = readText(path.join(projectRoot, '.claude', 'alfred-code.stamp')) || '';
    const field = (text.match(/^managed-settings: *(.*)$/m) || [])[1] || '';
    const row = field.split(',').map((s) => s.trim()).find((s) => s.startsWith('settings.local.json:autoMemoryDirectory='));
    return row ? row.slice(row.indexOf('=') + 1) : null;
}
// git's own answer whether a file is tracked; a failed or missing git says no.
function gitTracked(file: string): boolean
{
    try
    {
        return spawnSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', path.basename(file)],
            { cwd: path.dirname(file), stdio: 'ignore', timeout: 5000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).status === 0;
    }
    catch { return false; }
}
// Docs mode's state here: { dir, shown, versioning, refusal, setting, share }, or null when the loader beside this file is
// too old to know docs mode. `tracked` is git's check; the session start passes () => false, spawning nothing (D6).
function docsMemoryState({ projectRoot, env = process.env, tracked = gitTracked, home = os.homedir() }: { projectRoot: string; env?: Env; tracked?: (file: string) => boolean; home?: string }): DocsState | null
{
    if (!loader || typeof loader.docsMemoryDir !== 'function') return null;
    const dir = loader.docsMemoryDir(projectRoot, { env });
    const hash = stackMemoryRow(projectRoot);
    const ours = (value: unknown): boolean => hash !== null && rowMatches(value, hash);
    const versioning = loader.variablesOf(projectRoot, { env }).values.ALFRED_CODE_DOCS_VERSIONING === 'local' ? 'local' : 'git';
    return {
        dir, shown: placeShown(projectRoot, dir, home), versioning,
        refusal: loader.docsMemoryRefusal(projectRoot, { wanted: dir, tracked, ours, home }),
        setting: loader.memoryDirSetting(projectRoot, { env, home }),
        share: loader.docsMemoryShare(projectRoot, { env, home }),
    };
}
const keptBy = (state: DocsState): string => (state.versioning === 'local' ? 'kept out of git' : 'committed with the docs');
// Where docs mode stands: 'share', 'refused', 'unset', 'stale' or 'in place'.
function docsStanding(state: DocsState): string
{
    if (state.share) return 'share';
    if (state.refusal) return 'refused';
    if (!state.setting) return 'unset';
    return engine().dirKey(state.setting) === engine().dirKey(state.dir) ? 'in place' : 'stale';
}
function docsLines(projectRoot: string, state: DocsState): string[]
{
    switch (docsStanding(state))
    {
        case 'share': return [`memory: docs - shares ${(state.share as Share).member}'s docs memory, in ${placeShown(projectRoot, (state.share as Share).dir)}/`];
        case 'refused': return [`memory: docs, but ${(state.refusal as Refusal).text} - Claude's own memory stays at its default place`];
        case 'unset': return ['memory: docs, but no autoMemoryDirectory is set here - /alfred-code:update writes it'];
        case 'stale': return [`memory: docs, but autoMemoryDirectory points at ${placeShown(projectRoot, state.setting as string)}, not ${state.shown}/ - /alfred-code:update re-points it`];
        default: return [`memory: docs - Claude Code's own memory, in ${state.shown}/ (${keptBy(state)})`];
    }
}
// The lines init and configure ask from, after the memory lines: whether docs mode can be written here, and - for a
// `target` native place other than the current one - how many memory files the copy offer would carry (R5).
export function memoryPlanLines({ projectRoot, env = process.env, target = null }: { projectRoot: string; env?: Env; target?: string | null }): string[]
{
    const state = docsMemoryState({ projectRoot, env });
    if (!state) return [];
    if (state.share) return [`memory-docs: shares ${state.share.member}'s docs memory - nothing to write here`];
    if (state.refusal) return [`memory-docs: cannot be written - ${state.refusal.text}`];
    const lines = [`memory-docs: can be written - ${state.shown}/, ${keptBy(state)}`];
    if (target !== 'docs' && target !== 'default') return lines;
    const from = engine().memoryDirsOf(projectRoot, { env });
    const to = target === 'docs' ? [state.dir] : engine().defaultMemoryDirs(projectRoot, { env });
    const index = (dir: string): boolean => fs.existsSync(path.join(dir, 'MEMORY.md'));
    const [fromDir, toDir] = [from[0] as string, to[0] as string];
    if (from.length === 1 && to.length === 1 && engine().dirKey(fromDir) !== engine().dirKey(toDir) && index(fromDir) && !index(toDir))
        lines.push(`memory-copy: ${engine().memoryFiles(fromDir).length} memory files at ${placeShown(projectRoot, fromDir)}/, none at ${placeShown(projectRoot, toDir)}/`);
    return lines;
}
// The main session's start line when docs mode is not in effect here (R6, and a value the folder's move left stale), else
// ''. Files only, never a spawn (D6): a settings.local.json git tracks reads like any other, and validate names it. A
// same-repo child sharing its member's docs memory is in effect (OD5). `<docs-path>` is shown from the main checkout.
export function memoryStartLine({ projectRoot, env = process.env, platform = process.platform, home = os.homedir(), managed = undefined }: { projectRoot: string; env?: Env; platform?: string; home?: string; managed?: unknown }): string
{
    try
    {
        if (!loader || typeof loader.docsMemoryDir !== 'function' || memoryMode({ projectRoot, env }) !== 'docs') return '';
        const docsMemoryDir = loader.docsMemoryDir;
        if (loader.docsMemoryShare(projectRoot, { env, home, platform, ...(managed ? { managed } : {}) })) return '';
        const dir = docsMemoryDir(projectRoot, { env });
        const setting = loader.memoryDirSetting(projectRoot, { env, home, platform, ...(managed ? { managed } : {}) });
        if (setting && loader.dirKey(setting) === loader.dirKey(dir)) return '';
        const docs = `${placeShown(loader.mainCounterpart(projectRoot) || projectRoot, dir, home)}/`;
        const top = loader.gitTopOf(projectRoot, { home });
        if (!setting && top && loader.worktreeMain(top))
            return `Memory: this worktree has no autoMemoryDirectory, so Claude's own memory reads and saves at its default place this session, not ${docs}.`;
        // The update cannot change a value that is the user's own (P3 review finding 4): the line names the cause instead.
        const refusal = loader.docsMemoryRefusal(projectRoot, { wanted: dir, ours: (v: unknown) => rowMatches(v, stackMemoryRow(projectRoot)), home, platform });
        if (refusal) return `Memory: docs mode, but Claude's own memory is not in ${docs} this session: ${refusal.text}.`;
        // Nor one a higher setting puts over the stack's row in place.
        const read = loader.localSettingsFile(projectRoot, { home, platform });
        const local = read ? readJsonFile<{ autoMemoryDirectory?: unknown }>(read) : null;
        const row = local && typeof local === 'object' && typeof local.autoMemoryDirectory === 'string' ? local.autoMemoryDirectory.trim() : '';
        const rowDir = /^~[\\/]/.test(row) ? path.join(home, row.slice(2)) : path.isAbsolute(row) ? path.resolve(row) : null;
        if (setting && rowDir && loader.dirKey(rowDir) === loader.dirKey(dir))
            return `Memory: docs mode, but autoMemoryDirectory points at ${placeShown(projectRoot, setting, home)} from a setting that outranks .claude/settings.local.json, so Claude's own memory is not in ${docs} this session.`;
        const value = setting ? `points at ${placeShown(projectRoot, setting, home)}` : 'is not set';
        return `Memory: docs mode, but autoMemoryDirectory ${value} here, so Claude's own memory is not in ${docs} this session - /alfred-code:update re-points it.`;
    }
    catch { return ''; }
}
// R7 (D7): a docs memory committed with the docs is read for what must not be committed - an absolute local path (the
// project root, the home folder, or a /Users/ /home/ C:\Users\ path) and a secrets-store value of 8 characters or more,
// named by file:line and key, never the value. Ten rows, then a count.
const LOCAL_PATH = /(?:^|[\s(`'"=:])(?:\/(?:Users|home)\/[^\s/`'")]+|[A-Za-z]:\\Users\\[^\s\\`'")]+)/;
const SECRET_MIN = 8;
const LEAK_ROWS = 10;
function memoryLeakRows(projectRoot: string, state: DocsState, env: Env = process.env): string[]
{
    let chain: SecretChain | null = null;
    try { chain = hookEngine<SecretChain>('secret-chain.mts', projectRoot); }
    catch { /* no store reader beside the loader: paths alone */ }
    let values: [string, string][] = [];
    try { values = chain ? Object.entries(chain.chainOf(projectRoot, { env }).values).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length >= SECRET_MIN) : []; }
    catch { values = []; }
    const real = engine().realpathOrSelf || ((p: string) => p);
    const home = os.homedir();
    const roots = [...new Set([projectRoot, real(projectRoot), home].filter((p) => typeof p === 'string' && p.length > 1))];
    const found: string[] = [];
    for (const name of engine().memoryFiles(state.dir))
    {
        (readText(path.join(state.dir, name)) || '').split(/\r?\n/).forEach((line, i) =>
        {
            const at = `${state.shown}/${name}:${i + 1}`;
            if (roots.some((r) => line.includes(r)) || LOCAL_PATH.test(line)) found.push(`!! memory: ${at} holds an absolute local path - it is committed with the docs; make it project-relative`);
            for (const [key, value] of values) if (line.includes(value)) found.push(`!! memory: ${at} holds the value of ${key} from the secrets store - it is committed with the docs; remove it`);
        });
    }
    if (found.length <= LEAK_ROWS) return found;
    return [...found.slice(0, LEAK_ROWS), `!! memory: ${found.length - LEAK_ROWS} more in ${state.shown}/ - fix the ten above, then run /alfred-code:validate again`];
}
export function docsValidateRows(projectRoot: string, env: Env): string[]
{
    const state = docsMemoryState({ projectRoot, env });
    if (!state || state.share) return [];
    const rows: string[] = [];
    const standing = docsStanding(state);
    if (standing === 'refused') rows.push(`!! memory: ALFRED_CODE_MEMORY is docs, but ${(state.refusal as Refusal).text} - Claude's own memory stays at its default place`);
    else if (standing === 'unset') rows.push('!! memory: ALFRED_CODE_MEMORY is docs, but no autoMemoryDirectory is set here - run /alfred-code:update to write it');
    else if (standing === 'stale') rows.push(`!! memory: ALFRED_CODE_MEMORY is docs, but autoMemoryDirectory points at ${placeShown(projectRoot, state.setting as string)}, not ${state.shown}/ - run /alfred-code:update to re-point it`);
    if (state.versioning === 'git') rows.push(...memoryLeakRows(projectRoot, state, env));
    return rows;
}
// R160 (burn-down 2026-11-04): a docs memory left committed after a switch away from docs is still read for leaks.
export function leftDocsLeakRows(projectRoot: string, env: Env): string[]
{
    const state = docsMemoryState({ projectRoot, env });
    if (!state || state.share || state.versioning !== 'git' || !engine().memoryFiles(state.dir).length) return [];
    return memoryLeakRows(projectRoot, state, env);
}
// The stack's docs row still in settings.local.json after a switch away from docs (the update removes it).
export function staleDocsRow(projectRoot: string, mode: string): string[]
{
    const hash = stackMemoryRow(projectRoot);
    const local = readJsonFile<{ autoMemoryDirectory?: unknown }>(path.join(projectRoot, '.claude', 'settings.local.json'));
    if (!hash || !local || typeof local !== 'object' || !Object.hasOwn(local, 'autoMemoryDirectory') || !rowMatches(local.autoMemoryDirectory, hash)) return [];
    return [`!! memory: ALFRED_CODE_MEMORY is ${mode}, but the stack's autoMemoryDirectory is still in .claude/settings.local.json - run /alfred-code:update to remove it`];
}

// What memory this project uses and where Claude's own memory stands, the lines modeLines leads with. `preview: 'custom'`
// says what custom would use while the mode on disk is still default - init and configure ask before the installer
// writes it (final review C1).
export function memoryLines({ projectRoot, env = process.env, preview = null }: { projectRoot: string; env?: Env; preview?: string | null }): string[]
{
    const setting = memorySetting({ projectRoot, env });
    const off = setting && setting.value === false ? [setting.file] : [];
    const mode = memoryMode({ projectRoot, env });
    if (preview === 'custom' && mode !== 'custom')
    {
        const ranks = jobOrder({ projectRoot, env, job: 'memory' }).ranks;
        return [ranks.length ? `memory: custom (preview) - ${ranks.join(' > ')}; Claude's own memory goes off`
            : 'memory: custom (preview) - no memory tool is reachable here, so nothing would be stored; rank one with /capture-preferences tools'];
    }
    const docs = mode === 'docs' || preview === 'docs' ? docsMemoryState({ projectRoot, env }) : null;
    if (preview === 'docs' && mode !== 'docs' && docs)
        return [docs.refusal ? `memory: docs (preview) - cannot be written here: ${docs.refusal.text}` : `memory: docs (preview) - Claude Code's own memory, in ${docs.shown}/ (${keptBy(docs)})`];
    if (preview === 'default' && mode === 'docs') return ["memory: default (preview) - Claude Code's own memory, at its default place"];
    if (mode !== 'custom')
    {
        const first = mode === 'docs' && docs ? docsLines(projectRoot, docs) : ["memory: default - Claude Code's own memory, at its default place"];
        if (teamSwitchOff(projectRoot, setting, env))
            return [...first, `memory: autoMemoryEnabled is false in ${(setting as MemorySetting).file} - the team's custom memory switch-off, which every update keeps; set autoMemoryEnabled: true in .claude/settings.local.json to turn it on for you`];
        const whose = stackSwitchOff(projectRoot, setting);
        return [...first, ...off.map((f) => (whose
            ? `memory: autoMemoryEnabled is false in ${f} - ${whose}, which the next /alfred-code:update removes`
            : `memory: autoMemoryEnabled is false in ${f} - yours; native memory stays off until you remove it`))];
    }
    const ranks = jobOrder({ projectRoot, env, job: 'memory' }).ranks;
    const own = off.length ? "Claude's own memory is off" : "Claude's own memory is still on (autoMemoryEnabled is not false here)";
    if (ranks.length) return [`memory: custom - ${ranks.join(' > ')}; ${own}`];
    return [off.length ? 'memory: custom - no memory tool is reachable here, so nothing is stored; rank one with /capture-preferences tools'
        : `memory: custom - no memory tool is reachable here; ${own}; rank one with /capture-preferences tools`];
}
