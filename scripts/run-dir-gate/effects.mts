// The run-dir gate's one touch of the outside world: it reads the setup bodies and the table, the run dirs, the marker and
// the git top, writes the table and the block row, and answers on stdout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { BODY_DIRS, TABLE_FILE, GENERATED_BY, TABLE_NOTE, SESSION_FILE, WIN32, EFFECTS, HOOK_FILE, EVENT, TOOL, BLOCK_BRANCH, BLOCK_REASON_MAX, VERDICT } from './constants.mts';
import { buildTable, type BodyFile, type Table } from './table.mts';
import { inlineSkillsIn, stackText } from './calls.mts';
import { findRunDirs, mapRunDir } from './dirs.mts';
import { markerName } from './marker.mts';
import { accountDirOf } from './account.mts';
import { decide, hookOutput, type RunDirInfo, type Verdict } from './verdict.mts';

type Env = Readonly<Record<string, string | undefined>>;
interface HookPayload
{
    tool_input?: { command?: unknown } | undefined;
    tool_name?: unknown;
    cwd?: string | undefined;
    session_id?: unknown;
}
interface AskOptions
{
    env: Env;
    guard: string;
    cls: string;
    route: string;
}
interface Prelude
{
    askOrBlock?: ((payload: HookPayload, reason: string | undefined, options: AskOptions) => void) | undefined;
    verdictFields?: (() => Record<string, unknown>) | undefined;
}
interface EmitOptions
{
    record: boolean;
    env: Env;
    prelude?: Prelude | null | undefined;
}
interface RunDirRead
{
    session: string;
    owned: boolean;
}
interface RunMarkerRead
{
    path: string;
    dir: string;
    realDir: string;
    session: string;
    owned: boolean;
}

// Every markdown body under the setup folders, in a stable order.
export function readBodies(root: string): BodyFile[]
{
    const files: BodyFile[] = [];
    const walk = (dir: string): void =>
    {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
        {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith(EFFECTS.markdownSuffix)) files.push({ file: path.relative(root, full).split(path.sep).join('/'), text: fs.readFileSync(full, EFFECTS.textEncoding) });
        }
    };
    for (const dir of BODY_DIRS) walk(path.join(root, dir));
    for (const skill of new Set(files.flatMap(({ text }) => inlineSkillsIn(text))))
    {
        try { files.push({ file: skill, text: stackText(fs.readFileSync(path.join(root, skill), EFFECTS.textEncoding)) }); } catch { /* a skill the bodies name but the tree lacks adds no calls */ }
    }
    return files;
}

const tableText = (table: Table): string => `${JSON.stringify({ generatedBy: GENERATED_BY, note: TABLE_NOTE, ...table }, null, 2)}\n`;

// Writes the table, or with `check` reports whether the file on disk is current. Returns { file, current }.
export function writeTable(root: string, { check = false }: { check?: boolean } = {}): { file: string; current: boolean }
{
    const file = path.join(root, TABLE_FILE);
    const want = tableText(buildTable(readBodies(root)));
    let have = '';
    try { have = fs.readFileSync(file, EFFECTS.textEncoding); } catch { have = ''; }
    if (!check && have !== want) fs.writeFileSync(file, want);
    return { file: TABLE_FILE, current: have === want };
}

function readTable(root: string): Table
{
    try { return JSON.parse(fs.readFileSync(path.join(root, TABLE_FILE), EFFECTS.textEncoding)); } catch { return { resolves: [], scripts: {} }; }
}

const ownedBy = (stat: fs.Stats): boolean => process.platform === WIN32 || typeof process.getuid !== 'function' || stat.uid === process.getuid();

// The session a run dir holds and whether this user owns it; null when the dir cannot be read.
export function readRunDir(dirPath: string): RunDirRead | null
{
    let stat: fs.Stats;
    try { stat = fs.statSync(dirPath); } catch { return null; }
    if (!stat.isDirectory()) return null;
    let session = '';
    try { session = fs.readFileSync(path.join(dirPath, SESSION_FILE), EFFECTS.textEncoding).trim(); } catch { session = ''; }
    return { session, owned: ownedBy(stat) };
}

const quiet = (command: string, args: readonly string[], options: SpawnSyncOptions = {}) => spawnSync(command, args, { encoding: EFFECTS.textEncoding, windowsHide: true, timeout: EFFECTS.toolTimeoutMs, ...options });

export function cygpathW(text: string): string | null
{
    try
    {
        const run = quiet(EFFECTS.cygpath.command, [EFFECTS.cygpath.flag, text]);
        const mapped = run.status === 0 ? String(run.stdout).trim() : '';
        return mapped || null;
    }
    catch { return null; }
}

// The project root the resolve block names its marker by: the git top of the cwd, else the cwd.
function markerRoot(cwd: string, env: Env): string
{
    try
    {
        const { command, args, noLocksKey, noLocks } = EFFECTS.git;
        const run = quiet(command, args, { cwd, env: { ...env, [noLocksKey]: noLocks } });
        const top = run.status === 0 ? String(run.stdout).replace(/\n+$/, '') : '';
        return top || cwd;
    }
    catch { return cwd; }
}

export function markerPathFor(cwd: string, env: Env): string
{
    const temp = String(env[EFFECTS.tempDirKey] || EFFECTS.tempFallback).replace(/\/$/, '');
    return `${temp}/${markerName(markerRoot(cwd, env))}`;
}

// The project's run marker: its path, the dir it names (and that dir's real path), that dir's session, and whether this user owns both. Null when the
// marker is absent, empty or unreadable.
export function findMarker(cwd: string, env: Env): RunMarkerRead | null
{
    const markerPath = markerPathFor(cwd, env);
    let stat: fs.Stats;
    let dir: string;
    try
    {
        stat = fs.statSync(markerPath);
        dir = fs.readFileSync(markerPath, EFFECTS.textEncoding).split('\n')[0]?.trim() ?? '';
    }
    catch { return null; }
    if (!dir) return null;
    const mapped = mapRunDir(dir, process.platform, cygpathW);
    const info = mapped ? readRunDir(mapped) : null;
    return { path: markerPath, dir, realDir: mapped ? realOf(mapped) : dir, session: info ? info.session : '', owned: info !== null && info.owned && ownedBy(stat) };
}

// The real path of a text, falling back to the text itself when it cannot be resolved.
function realOf(text: string): string
{
    try { return fs.realpathSync.native(text); } catch { return text; }
}

const foldOnWindows = (text: string): string => (process.platform === WIN32 ? text.toLowerCase() : text);

// Whether a dir's real parent is the hook's own temp dir: the real path of TMPDIR, else the OS's temp dir.
const sitsInTemp = (mapped: string, env: Env): boolean => foldOnWindows(realOf(path.dirname(mapped))) === foldOnWindows(realOf(env[EFFECTS.tempDirKey] || os.tmpdir()));

const dirInfo = (raw: string, env: Env): RunDirInfo =>
{
    const mapped = mapRunDir(raw, process.platform, cygpathW);
    const info = mapped ? readRunDir(mapped) : null;
    return { raw, path: mapped, real: mapped ? realOf(mapped) : null, inTemp: mapped !== null && info !== null && sitsInTemp(mapped, env), session: info ? info.session : '', owned: info ? info.owned : false };
};

// The verdict for one Bash payload: gathers the dirs, the marker and the table, then asks `decide`.
export function judge(payload: HookPayload, env: Env, pluginRoot: string): Verdict
{
    const command = payload && payload.tool_input && payload.tool_input.command;
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
    const dirs = findRunDirs(command).map((raw) => dirInfo(raw, env));
    const table = readTable(pluginRoot);
    const account = dirs.length ? accountDirOf(env, process.platform) : null;
    const accountPath = account ? mapRunDir(account, process.platform, cygpathW) : null;
    const ctx = { runDir: dirs.length ? dirs[0]?.path || '' : '', cwd, pluginRoot, scripts: table.scripts, markerPath: dirs.length ? markerPathFor(cwd, env) : null, platform: process.platform, accountDir: account, accountDirReal: accountPath ? realOf(accountPath) : null };
    const marker = dirs.length ? findMarker(cwd, env) : null;
    return decide({ command, table, sessionId: typeof payload.session_id === 'string' ? payload.session_id : '', dirs, marker, ctx });
}

const dataRootOf = (env: Env): string =>
{
    const raw = String(env[EFFECTS.dataPathKey] || '').trim().replace(/\\/g, '/');
    return EFFECTS.absoluteDataPath.test(raw) ? raw.replace(/\/+$/, '') || EFFECTS.dataRoot : EFFECTS.dataRoot;
};

// One block row in the hook-blocks ledger, in the shape guard-layer-table.js writes. Best-effort: telemetry never breaks the gate.
export function appendBlockRow(payload: HookPayload, reason: string, env: Env, fields: Record<string, unknown> = {}): void
{
    try
    {
        const project = path.resolve(env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd(), dataRootOf(env), EFFECTS.statisticsDir, EFFECTS.blocksDir);
        const session = String(payload.session_id || EFFECTS.noSession).replace(EFFECTS.unsafeSessionChar, '_');
        fs.mkdirSync(project, { recursive: true });
        const row = { ts: new Date().toISOString(), hook: HOOK_FILE, event: EVENT, tool: payload.tool_name || TOOL, reason: reason.slice(0, BLOCK_REASON_MAX), detail: { branch: BLOCK_BRANCH }, ...fields };
        fs.appendFileSync(path.join(project, `${session}.jsonl`), `${JSON.stringify(row)}\n`);
    }
    catch { /* telemetry never breaks the gate */ }
}

// The decision, class and run of the verdict the prelude just wrote; {} where it holds none.
function verdictFieldsOf(prelude: Prelude): Record<string, unknown>
{
    try { return typeof prelude.verdictFields === 'function' ? prelude.verdictFields() : {}; }
    catch { return {}; }
}

// Answers on stdout for a verdict; a deny also leaves its block row where the repo is set up (`record`). A deny goes through
// the prelude's askOrBlock when the caller hands it over (guards ask instead of block, final review 2026-11-26): the user's
// prompt where a person can answer, the plain deny where nobody can.
export function emit(verdict: Verdict, payload: HookPayload, { record, env, prelude }: EmitOptions): void
{
    const output = hookOutput(verdict);
    if (!output) return;
    if (verdict.decision === VERDICT.deny && prelude && typeof prelude.askOrBlock === 'function') // guard-ask: run-dir verdict, asked below
    {
        prelude.askOrBlock(payload, verdict.reason, { env, guard: 'run-dir-gate', cls: 'route', route: 'run the resolve block again and use the run dir its newest RESOLVED or REUSING line prints' });
        if (record) appendBlockRow(payload, verdict.reason ?? '', env, verdictFieldsOf(prelude));
        return;
    }
    if (verdict.decision === VERDICT.deny && record) appendBlockRow(payload, verdict.reason ?? '', env); // guard-ask: run-dir verdict, asked below
    process.stdout.write(JSON.stringify(output)); // no prelude handed over: the verdict as it stands
}
