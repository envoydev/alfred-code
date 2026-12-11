// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// THE SHELL-GUARD DISPATCHER. A Bash or PowerShell call used to spawn one node process per shell guard, and on a Windows
// guest a bare node start alone costs ~90-130ms, so one call paid 350-410ms in parallel (measured). This hook is the ONE
// process for all of them: it runs each guard IN-PROCESS and answers the way Claude Code merges the same guards wired as
// separate hooks.
//
// Each guard stays exactly what it was: its own thin entry, its own gates and its own tests, which spawn it standalone.
// `runGuard` gives it the process it expects - its `<guard>-command.mts` imported afresh with `process.argv[1]` set to its
// entry, so its IS_MAIN block runs, and its `ran` promise awaited (a plain script with no such module beside it is
// compiled from its source instead), the payload on fd 0, `process.exit` ending it where it stands, its stdout and stderr
// captured, and argv, env, exit code and its ledger detail (`global.BLOCK_DETAIL`) put back afterwards - so no guard
// carries a second code path to drift.
// Every gate therefore still runs PER GUARD, and so does the ledger: a guard that blocks writes its
// own hook-blocks row under its own name.
//
// The merge (code.claude.com/docs/en/hooks, PreToolUse decision control; measured on CLI 2.1.283
// with separate probe hooks): any block blocks - an exit 2, whose message is its stderr, or a JSON
// `permissionDecision: deny`. Separate hooks showed the model ONE blocking reason, picked
// non-deterministically; here every blocking guard's reason reaches it, in GUARDS order - except after a
// PROTECTIVE guard's deny (force-push, rm, secret, web command; an exit 2 or a JSON deny - an ask does not end the run, so every later guard
// judges the call and the one prompt names every harm), which is answered at once: the guards run one after
// another, so a later one stalling past the budget would drop it - a timed-out command hook has its output discarded
// (code.claude.com/docs/en/hooks, 'Timeouts'). This hook carries `onFailure: "block"` (scripts/install/settings.mts
// BLOCK_ON_FAILURE), so the call is then refused with the timeout notice and the guard's reason is lost; where the host
// drops that key, a timed-out PreToolUse hook 'doesn't block the tool call' and the call goes through the normal
// permission flow. The deny-on-timeout of the agent-sdk page is the SDK callback family. So the protective ones run first
// (RUN_ORDER). Context
// (`additionalContext`) is joined with a newline and delivered even beside a block, as separate
// hooks' was; `updatedInput` (a guard's rewrite of the command) applies only when nothing blocks, and every
// guard judged the ORIGINAL command, as it did beside the others in parallel. A guard that throws or
// exits non-zero without JSON fails open for ITSELF - the others' verdicts stand - and the user gets
// the same notice a separate hook's failure gave (a `systemMessage`, never seen by the model).
//
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them; each guard runs its own.
// The dispatcher's one is GATE 2 for itself: a project that wires the copied dispatcher (the hooks
// copy route) is judged by that copy, so the plugin's steps aside - yieldToCopiedTwin('shell-guards').
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync, type PathOrFileDescriptor, type ReadFileSyncOptions, type Stats } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
const ENTRY_FILE = fileURLToPath(new URL('./shell-guards.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

interface Verdict { decision: string; cls?: string | undefined; route: string }
interface GuardResult { guard: string; code: number; stdout: string; stderr: string; missing?: boolean; swallowed?: boolean; error?: unknown; verdict?: Verdict | null }
interface OwnChecks { stdin: Buffer; results: GuardResult[] }
interface Payload { tool_name?: string; tool_input?: Record<string, unknown> | null; cwd?: string; session_id?: string; hook_event_name?: string; agent_id?: string; agent_type?: string; tool_use_id?: string; permission_mode?: string; cursor_version?: string; [key: string]: unknown }
interface WiringRow { file?: unknown; matcher?: unknown; args?: unknown }
interface LedgerFields { mode?: string; kind?: string; reason?: string; agent?: string | null; tool_use_id?: string | null; detail?: Record<string, unknown> }
interface SeatWrite { what: string; matched: string }
type ShellWrites = typeof import('./shell-writes.mts');
type GitRead = NonNullable<ReturnType<ShellWrites['gitText']>>;
interface Word { name: string; argv: string[] }
interface Hso { permissionDecision?: string | undefined; permissionDecisionReason?: string | undefined; additionalContext?: string | undefined; updatedInput?: Record<string, unknown> | undefined; hookEventName?: string | undefined }
interface HookJson { hookSpecificOutput?: Hso; systemMessage?: string; decision?: string; reason?: string }
interface Context { text: string; asked: boolean }
interface Combined { code: number; stdout: string; stderr: string }
interface VerdictRecord { decision?: string; cls?: string; route?: unknown }
type Prelude = typeof import('./hook-prelude.mts');
// A parsed stdin is a payload when it is a plain object; each member is checked where it is read.
const isPayload = (value: unknown): value is Payload => value !== null && typeof value === 'object' && !Array.isArray(value);

// the process globals a guard's block leaves behind (hook-prelude.mts blockVerdict) and the dispatcher's own, typed as optional so each can be deleted
const globals: { BLOCK_DETAIL?: unknown; BLOCK_VERDICT?: VerdictRecord | undefined; PARK_ONCE?: Set<string>; GUARD_START?: number } = global;

// The guards a shell call runs, in the manifest's order. A guard joins when its verdict is a
// function of the payload and the files it reads - true of all eleven, docs-session's and
// preferences-session's state files and the post-compaction hold's marker included. instrument-tool-usage is not here: it is wired on every tool (`.*`), so it would fire
// for Bash as well.
export const GUARDS = [
    'guard-protected-force-push',
    'guard-catastrophic-rm',
    'guard-read-whole-file',
    'guard-secret-value',
    'guard-web-command',
    'guard-ungated-commit',
    'guard-fresh-session-start',
    'guard-config-protection',
    'guard-cross-project-write',
    'docs-session',
    'preferences-session',
];
export const SELF = 'shell-guards';
export const MATCHER = 'Bash|PowerShell|Monitor';
// The guards whose exit 2 ends the run where it stands (2.1.5 M2) - hook-prelude.mts PROTECTIVE's shell members,
// spelled here so a dispatcher running without the prelude keeps the rule.
export const PROTECTIVE = new Set(['guard-protected-force-push', 'guard-catastrophic-rm', 'guard-secret-value', 'guard-web-command']);
// The order the guards RUN in: the protective ones first, so a guard stalling past the budget can never drop their
// verdict (the secret guard ran after the read guard - the 2.1.5 hooks review), the rest in the manifest's order.
// The answer still lists every message in GUARDS order.
export const RUN_ORDER = [...GUARDS.filter((g) => PROTECTIVE.has(g)), ...GUARDS.filter((g) => !PROTECTIVE.has(g))];

// ---- the poll loop ------------------------------------------------------------------------------
// A `while` / `until` loop whose body sleeps: the keyword (at the text's start or after a space, `;`, `&`, `|`, `(`
// or `{`), then a `do`, a `sleep <n>[smh]` and a `done`, in that order. Each part is found at its first place after
// the one before, so the scan is linear: the one regex it replaced, with three lazy spans, took 28 s on a
// 49,515-character command (code audit 2026-12-07). The answers are the old pattern's, the read loop included: a
// keyword followed by one blank and `read` (or `IFS=<x> read`) is no poll loop.
const LOOP_KEYWORD = /(?:until|while)(\s+)/g;
const READ_LOOP = /(?:IFS=\S*\s+)?read\b/y;
const DO_WORD = /\bdo\b/g;
const SLEEP_WORD = /\bsleep\s+[\d.]+[smh]?\b/g;
const DONE_WORD = /\bdone\b/g;
const after = (re: RegExp, text: string, from: number): number => { re.lastIndex = from; const m = re.exec(text); return m ? m.index + m[0].length : -1; };
export function pollLoopIn(text: string): boolean
{
    LOOP_KEYWORD.lastIndex = 0;
    for (let m = LOOP_KEYWORD.exec(text); m; m = LOOP_KEYWORD.exec(text))
    {
        const before = m.index === 0 ? '' : text[m.index - 1];
        if (m.index > 0 && !/[\s;&|({]/.test(before ?? '')) { LOOP_KEYWORD.lastIndex = m.index + 1; continue; }
        const blanks = (m[1] ?? '').length;
        const rest = m.index + m[0].length - blanks + 1;
        READ_LOOP.lastIndex = rest;
        if (blanks === 1 && READ_LOOP.test(text)) { LOOP_KEYWORD.lastIndex = m.index + 1; continue; }
        const doEnd = after(DO_WORD, text, rest);
        if (doEnd < 0) return false;
        const sleepEnd = after(SLEEP_WORD, text, doEnd);
        if (sleepEnd < 0) return false;
        return after(DONE_WORD, text, sleepEnd) >= 0;
    }
    return false;
}

// ---- the wiring ---------------------------------------------------------------------------------
// The manifest keeps one `<guard>.js::Bash|PowerShell|Monitor` row per guard (the shell route: shell-writes.mts SHELL_TOOLS) - that is the catalog the walk
// selects from and the csv names. Both generators (the core entry's hooks block and the copy route's
// settings.json) fold those rows into ONE dispatcher row, at the place of the first. The copy route
// passes `listGuards`: a strict subset is named in the wiring's args, so a guard the selection left
// out is not run by the dispatcher even while an older install's copy of its file is still on disk.
export function wiringRows(rows: Array<string | WiringRow>, { listGuards = false }: { listGuards?: boolean } = {}): string[]
{
    const out: string[] = [];
    const picked = new Set<string>();
    let at = -1;
    for (const row of rows || [])
    {
        const fields: WiringRow = typeof row === 'string' ? {} : row;
        const [file = '', matcher = '', args = ''] = String(fields.file ?? row).split('::');
        const m = fields.matcher ?? matcher;
        const a = fields.args ?? args;
        const name = String(fields.file ?? file).replace(/\.js$/, '');
        if (m === MATCHER && !String(a || '').trim() && GUARDS.includes(name))
        {
            if (at < 0) at = out.length;
            picked.add(name);
            continue;
        }
        out.push(typeof row === 'string' ? row : `${row.file}::${m}${a ? `::${a}` : ''}`);
    }
    if (at < 0) return out;
    const names = GUARDS.filter((g) => picked.has(g));
    const list = listGuards && names.length < GUARDS.length ? `::${names.join(' ')}` : '';
    out.splice(at, 0, `${SELF}.js::${MATCHER}${list}`);
    return out;
}

// ---- one guard, in-process ----------------------------------------------------------------------
// A guard's exit, thrown through its own stack so nothing after `process.exit` runs. Not an Error: a
// guard's generic `catch (e)` has no message to act on, and whatever it tries after an exit is dropped.
class GuardExit
{
    code: number | null;
    constructor(code: number | null) { this.code = code; }
}

// ---- the compile cache ---------------------------------------------------------------------------
// A guard with no `<guard>-command.mts` beside it - a plain script, as the tests' stubs are - is compiled here. V8's cached
// data for its body is kept in the temp dir under a key of its source and this Node, so an edited guard or a new Node never
// reads a stale entry; a rejected or unreadable entry is a plain compile, and the entry is written once, after the guard
// ran, so it holds the functions the run compiled. A `-command.mts` and the helpers take Node's own compile cache, which
// the thin entry turns on. Any failure here is a plain compile: the cache only saves time.
const CACHE_PREFIX = 'alfred-v8-';
const GUARD_PARAMS = ['exports', 'require', 'module', '__filename', '__dirname'];
// An entry is code V8 runs after checking only the LENGTH of the source against it (replayed in the hooks audit of
// 2026-11-19: data built from another text of the same length ran in the guard's place), under a key any reader of the
// plugin can compute. So an entry is read only where this user owns it and no other account can write it - where every
// account shares the temp dir (Linux /tmp) another one could plant it first - and is written for its owner alone.
// Windows has no uid (`uid` undefined), and gives each user a temp dir of its own.
const CACHE_FILE_MODE = 0o600;
const WRITABLE_BY_OTHERS = 0o022;
// 'wx' creates the file or fails: a link or a file already at the save's tmp name is never written through (B11-C3).
const CREATE_ONLY = 'wx';
export function trustedCacheEntry(stat: Pick<Stats, 'isFile' | 'uid' | 'mode'>, uid: number | undefined): boolean
{
    if (!stat.isFile()) return false;
    return uid === undefined || (stat.uid === uid && (stat.mode & WRITABLE_BY_OTHERS) === 0);
}
function compileGuard(file: string, source: string): { fn: Function; save: () => void }
{
    const text = source.replace(/^#!/, '//');
    let entry: string | null = null;
    try { entry = path.join(os.tmpdir(), `${CACHE_PREFIX}${path.basename(file, '.js')}-${crypto.createHash('sha1').update(`${process.version}\0${text}`).digest('hex').slice(0, 16)}.bin`); }
    catch { entry = null; }
    let cachedData: Buffer | undefined;
    try { if (entry && trustedCacheEntry(fs.lstatSync(entry), process.getuid?.())) cachedData = fs.readFileSync(entry); }
    catch { cachedData = undefined; }
    try
    {
        // one line of wrapper, so every line number the guard reports is its own
        const script = new vm.Script(`(function (${GUARD_PARAMS.join(', ')}) {${text}\n})`, { filename: file, cachedData });
        const fn = script.runInThisContext();
        const fresh = !cachedData || script.cachedDataRejected;
        return { fn, save: () =>
        {
            if (!fresh || !entry) return;
            try
            {
                const tmp = `${entry}.${process.pid}.tmp`;
                fs.writeFileSync(tmp, script.createCachedData(), { mode: CACHE_FILE_MODE, flag: CREATE_ONLY });
                fs.renameSync(tmp, entry);
                const prelude = require('./hook-prelude.mts') as Prelude;
                if (typeof prelude.sweepStale === 'function') prelude.sweepStale(os.tmpdir(), CACHE_PREFIX);
            }
            // EEXIST lands here too - another account's link, or this pid's leftover from a crashed run until sweepStale
            // takes it - and is a skipped save, like any cache that cannot be written: it costs only the next compile
            catch { /* the save is skipped */ }
        } };
    }
    catch
    {
        return { fn: vm.compileFunction(text, GUARD_PARAMS, { filename: file }), save: () => {} };
    }
}

function restoreEnv(snapshot: NodeJS.ProcessEnv)
{
    for (const key of Object.keys(process.env)) if (!Object.hasOwn(snapshot, key)) delete process.env[key];
    for (const [key, value] of Object.entries(snapshot)) if (process.env[key] !== value) process.env[key] = value;
}

const GUARD_NESTED_ENV = 'ALFRED_CODE_GUARD_NESTED';
// The class and route a guard's block left on `global.BLOCK_VERDICT`; null where it wrote none.
function verdictOf(record: VerdictRecord | null | undefined): Verdict | null
{
    if (!record || typeof record !== 'object' || !record.decision) return null;
    return { decision: record.decision, cls: record.cls, route: typeof record.route === 'string' ? record.route : '' };
}

let guardRuns = 0;
// Runs one guard file against the payload as its own process would, and returns what that process
// would have produced: { guard, code, stdout, stderr }, plus `error` when it threw and `swallowed` when
// its code visibly ran on past an exit - it wrote, exited again with another code, or fell off the end.
// That is a catch around process.exit, which a process never reaches and this runner cannot stop; the
// first exit stays the verdict either way, and the suites fail on the flag. (A catch whose body only
// exits with the same code, like the commit gate's size check, is the process's own answer.)
// `result.verdict` is the block the guard wrote through the prelude, { decision, cls, route }, or null where it wrote none; with
// `{ nested: true }` the guard runs as the dispatcher's own step (ALFRED_CODE_GUARD_NESTED=1 for the call): it writes no parked
// row and plain text, and the dispatcher parks once.
export async function runGuard(file: string, stdin: Buffer, { nested = false }: { nested?: boolean } = {}): Promise<GuardResult>
{
    const guard = path.basename(file);
    const result: GuardResult = { guard, code: 0, stdout: '', stderr: '' };
    let source: string;
    try { source = fs.readFileSync(file, 'utf8'); }
    catch { result.missing = true; return result; }

    const saved = {
        exit: process.exit, out: process.stdout.write, err: process.stderr.write, read: fs.readFileSync,
        argv: process.argv, exitCode: process.exitCode, env: { ...process.env },
    };
    let exited: number | null = null;
    let stdinRead = false;
    const sink = (key: 'stdout' | 'stderr') => function write(chunk: unknown, encoding?: unknown): boolean
    {
        if (exited === null) result[key] += Buffer.isBuffer(chunk) ? chunk.toString(typeof encoding === 'string' ? encoding as BufferEncoding : 'utf8') : String(chunk);
        else result.swallowed = true;
        return true;
    };
    if (nested) process.env[GUARD_NESTED_ENV] = '1';
    process.stdout.write = sink('stdout');
    process.stderr.write = sink('stderr');
    process.exit = function exit(code)
    {
        const asked = code === undefined || code === null ? Number(process.exitCode) || 0 : Number(code) || 0;
        if (exited === null) exited = asked;
        else if (asked !== exited) result.swallowed = true;
        throw new GuardExit(exited);
    };
    // fd 0 is the payload, read once as a process reads its stdin; every other read is the real one.
    // The stand-in states the overloads it serves - a Buffer, or a string where an encoding is given. The real one has a
    // fourth, which reads into a buffer the caller passes; the stand-in serves no read of that kind, so it is put in place
    // with defineProperty, which asks no assignability of the real signature.
    function readFileSync(target: PathOrFileDescriptor, options?: { encoding?: null | undefined; flag?: ReadFileSyncOptions['flag'] } | null): NonSharedBuffer;
    function readFileSync(target: PathOrFileDescriptor, options: { encoding: BufferEncoding; flag?: ReadFileSyncOptions['flag'] } | BufferEncoding): string;
    function readFileSync(target: PathOrFileDescriptor, options?: ReadFileSyncOptions | BufferEncoding | null): string | NonSharedBuffer;
    function readFileSync(target: PathOrFileDescriptor, options?: ReadFileSyncOptions | BufferEncoding | null): string | NonSharedBuffer
    {
        if (target !== 0 && target !== '/dev/stdin')
        {
            if (typeof options === 'string') return saved.read(target, options);
            return options ? saved.read(target, options) : saved.read(target);
        }
        const buf = stdinRead ? Buffer.alloc(0) : stdin;
        stdinRead = true;
        const encoding = typeof options === 'string' ? options : options && options.encoding;
        return encoding ? buf.toString(encoding) : Buffer.from(buf);
    }
    Object.defineProperty(fs, 'readFileSync', { value: readFileSync, writable: true, enumerable: true, configurable: true });
    process.argv = [saved.argv[0] ?? process.execPath, file];
    // A guard's ledger detail is a process GLOBAL: a separate process starts without one, so each guard
    // does here, and none survives it - a staged-scan detail used to ride the next guard's row.
    delete globals.BLOCK_DETAIL;
    delete globals.BLOCK_VERDICT;
    // Where this guard's own run begins: the commit gate counts its git budget from here, not from the dispatcher's process start,
    // which its boot and the guards ahead of it have already spent.
    globals.GUARD_START = Date.now();

    const base = createRequire(file);
    const mod: { id: string; filename: string; path: string; exports: object; loaded: boolean; children: unknown[]; paths: string[]; require?: unknown } = { id: file, filename: file, path: path.dirname(file), exports: {}, loaded: false, children: [], paths: [] };
    const req = Object.assign((id: string) => base(id), { resolve: base.resolve, cache: base.cache, extensions: base.extensions, main: mod });
    mod.require = req;
    let compiled: ReturnType<typeof compileGuard> | null = null;
    try
    {
        // A guard whose code lives in an ES module (`<guard>-command.mts` beside its thin entry) is imported afresh, once per
        // run: the query makes a new module each time, as the compile did, while the helpers it loads stay in the module caches.
        const code = file.endsWith('.mts') ? file : (fs.existsSync(file.replace(/\.js$/, '-command.mts')) ? file.replace(/\.js$/, '-command.mts') : null);
        // A PROTECTIVE guard whose command file does not load (a syntax error, say) runs its thin entry by the compile route
        // instead: that entry asks for a risky command where nothing could read it, and an import error would end the run
        // as a non-blocking message with the call let through. Another guard keeps the failure as it was.
        let loaded: { ran?: Promise<unknown> } | null = null;
        if (code)
        {
            try { loaded = await import(pathToFileURL(code).href + '?run=' + (++guardRuns)); }
            catch (importError)
            {
                if (file.endsWith('.mts') || !PROTECTIVE.has(path.basename(file).replace(/(?:-command\.mts|\.js|\.mts)$/, ''))) throw importError;
            }
        }
        if (loaded)
        {
            if (loaded.ran) await loaded.ran;
        }
        else
        {
            compiled = compileGuard(file, source);
            compiled.fn.call(mod.exports, mod.exports, req, mod, file, path.dirname(file));
        }
        // Fell off the end: the process would exit with whatever exitCode it set.
        if (exited === null) exited = Number(process.exitCode) || 0;
        else result.swallowed = true;
    }
    catch (err)
    {
        if (!(err instanceof GuardExit))
        {
            if (exited === null)
            {
                // An uncaught throw ends a node process with 1 and the stack on stderr.
                result.error = err;
                const stack = typeof err === 'object' && err !== null && 'stack' in err ? err.stack : undefined;
                result.stderr += `${stack || err}\n`;
                exited = 1;
            }
            else result.swallowed = true;
        }
    }
    finally
    {
        process.exit = saved.exit;
        process.stdout.write = saved.out;
        process.stderr.write = saved.err;
        fs.readFileSync = saved.read;
        process.argv = saved.argv;
        process.exitCode = saved.exitCode;
        restoreEnv(saved.env);
        result.verdict = verdictOf(globals.BLOCK_VERDICT);
        delete globals.BLOCK_DETAIL;
        delete globals.BLOCK_VERDICT;
        delete globals.GUARD_START;
    }
    if (compiled) compiled.save();
    result.code = exited ?? 0;
    return result;
}

// ---- the merge ----------------------------------------------------------------------------------
// Claude Code reads a hook's stdout as JSON only when, trimmed, it starts with `{` and ends with `}`
// (hooks reference, 'Exit code 0'); anything else is plain text, which PreToolUse sends to the debug log.
export function parseOut(stdout: unknown): { json: HookJson | null; invalid: boolean }
{
    const text = String(stdout || '').trim();
    if (!(text.startsWith('{') && text.endsWith('}'))) return { json: null, invalid: false };
    try
    {
        const json = JSON.parse(text);
        return json && typeof json === 'object' && !Array.isArray(json) ? { json, invalid: false } : { json: null, invalid: true };
    }
    catch { return { json: null, invalid: true }; }
}

// deny > defer > ask > allow (code.claude.com/docs/en/agent-sdk/hooks, 'Register multiple hooks').
const RANK: Record<string, number> = { allow: 1, ask: 2, defer: 3, deny: 4 };
const firstLine = (text: unknown): string => String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
const joinBlocks = (texts: string[]): string => (texts.length === 1 ? (texts[0] ?? '') : texts.map((t) => String(t).replace(/\s+$/, '')).join('\n\n'));

// A block of the dispatcher's own (B3-B6), built the way a guard's block is: through the prelude's blockVerdict, so it asks where a
// person can answer and denies where nobody can. A Cursor deny is exit 2 with the text on stderr. With no prelude (a copy set
// without it) the block is today's exit 2. `guard` is the result's guard file name; the prompt names it without `.js`.
// `cls` and `route` are the block's class and route (guard prompt classes), which decide ask, deny or park; with no class the
// prelude asks or denies and never parks (hook-prelude.mts deliverVerdict).
export function blockResult(payload: Payload, text: string, guard: string, cls?: string, route?: string)
{
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude;
        const verdict = prelude.blockVerdict(payload, text, { guard: String(guard).replace(/\.js$/, ''), cls, route });
        const code = prelude.blockExitCode(payload, verdict.decision);
        return { guard, code, stdout: JSON.stringify({ hookSpecificOutput: verdict.hookSpecificOutput }), stderr: code === 2 ? text : '' };
    }
    catch { return { guard, code: 2, stdout: '', stderr: text }; } // guard-ask fallback: no prelude
}

// A PROTECTIVE guard that gave no answer - its entry missing, or it threw, or it ended with a code other than 0 and 2 - judged nothing,
// and a call nobody judged is no pass: the answer is an ask (a deny where nobody can answer), naming the guard. Another guard
// keeps its failure as a non-blocking note. Returns null where the guard answered, or is no protective one, or the call is no PreToolUse.
export function unjudged(stdin: Buffer, result: GuardResult, protective: ReadonlySet<string>): GuardResult | null
{
    const name = result.guard.replace(/\.js$/, '');
    if (!protective.has(name)) return null;
    if (!(result.missing || result.error !== undefined || (result.code !== 0 && result.code !== 2))) return null;
    try { if (preludeOf()?.standDown(name)) return null; } catch { /* the guard stays on */ } // the user switched this guard off: its failure asks nothing
    const payload = payloadOf(stdin);
    if (payload && typeof payload.hook_event_name === 'string' && payload.hook_event_name !== 'PreToolUse') return null;
    return blockResult(payload ?? {}, `${name} could not finish its check (its file is missing or it failed), so this call was not judged.`, result.guard, 'critical');
}

// Whether a guard's answer is a deny - an exit 2 or a JSON `permissionDecision: deny`. An ask is no deny: the protective
// run goes on, so every later guard judges the call and the one prompt names every harm.
export function isDenied(result: GuardResult | null | undefined): boolean
{
    if (!result) return false;
    if (result.code === 2) return true;
    const { json } = parseOut(result.stdout);
    const hso: Hso = json && json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput : {};
    return hso.permissionDecision === 'deny';
}

// The prelude beside this file, or null where a copy set has none (a block ask then reads as any other context).
function preludeOf(): Prelude | null
{
    try { return require('./hook-prelude.mts') as Prelude; }
    catch { return null; }
}

// The helper's recommendation line ends each of its prompts (hook-prelude.mts ASK_RECOMMENDATION). Joined prompts keep it once,
// after the last text, so the user reads one recommendation and never a copy beside each harm.
const RECOMMENDED_LINE_RE = /\nRecommended: [^\n]*$/; // its own line only: a missing-helper ask's mid-line advice stays
function joinPrompts(reasons: string[]): string
{
    let recommended = '';
    const texts = reasons.map((reason) =>
    {
        const m = RECOMMENDED_LINE_RE.exec(reason);
        if (!m) return reason;
        recommended = recommended || m[0].replace(/^\n/, '');
        return reason.slice(0, m.index);
    });
    return [texts.join('\n\n'), recommended].filter(Boolean).join('\n');
}

export function combine(results: GuardResult[]): Combined
{
    const blocks: Array<{ text: string; exit: boolean }> = [];
    const contexts: Context[] = [];
    const notes: string[] = [];
    const inputs: Array<Record<string, unknown>> = [];
    const asks: string[] = [];
    let decision: { value: string | undefined; reason: string | undefined; reasons: Array<string | undefined> } | null = null;
    for (const r of results)
    {
        if (!r || r.missing) continue;
        const { json, invalid } = parseOut(r.stdout);
        const hso: Hso = json && json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput : {};
        const asked = askedReason(hso, preludeOf());
        if (typeof hso.additionalContext === 'string' && hso.additionalContext) contexts.push({ text: hso.additionalContext, asked: asked !== null });
        if (json && typeof json.systemMessage === 'string' && json.systemMessage) notes.push(json.systemMessage);
        const reason = hso.permissionDecision === 'deny' ? String(hso.permissionDecisionReason || '')
            : json && json.decision === 'block' ? String(json.reason || '') : null;
        // Exit 2 blocks whatever the JSON says; its message is the JSON's blocking reason, else stderr.
        if (r.code === 2) { blocks.push({ text: reason || r.stderr, exit: true }); continue; }
        if (invalid || (!json && r.code !== 0))
        {
            notes.push(`${r.guard} hook error (non-blocking): ${firstLine(r.stderr) || (invalid ? 'its output is not valid JSON' : `exit ${r.code}`)}`);
            continue;
        }
        if (reason !== null) { blocks.push({ text: reason, exit: false }); continue; }
        if (hso.updatedInput && typeof hso.updatedInput === 'object' && !Array.isArray(hso.updatedInput)) inputs.push(hso.updatedInput);
        // beside a block, an ask rides as the full reason the model would get on a decline, when the ask is a block ask
        if (hso.permissionDecision === 'ask' && hso.permissionDecisionReason) asks.push(asked !== null ? asked : String(hso.permissionDecisionReason));
        // two guards that both ask: the prompt names every reason, a blank line between, so no harm is hidden behind another (spec D2)
        if (decision && hso.permissionDecision === 'ask' && decision.value === 'ask' && hso.permissionDecisionReason)
        {
            decision.reasons.push(hso.permissionDecisionReason);
            decision.reason = joinPrompts(decision.reasons.filter((reason): reason is string => Boolean(reason)));
        }
        else if ((RANK[hso.permissionDecision ?? ''] ?? 0) > (decision ? (RANK[decision.value ?? ''] ?? 0) : 0))
            decision = { value: hso.permissionDecision, reason: hso.permissionDecisionReason, reasons: [hso.permissionDecisionReason] };
    }

    const out = (code: number, hso: Hso, stderr = ''): Combined =>
    {
        const body: { systemMessage?: string; hookSpecificOutput?: Hso } = {};
        if (notes.length) body.systemMessage = notes.join('\n');
        if (Object.keys(hso).length) body.hookSpecificOutput = { hookEventName: 'PreToolUse', ...hso };
        return { code, stdout: Object.keys(body).length ? JSON.stringify(body) : '', stderr };
    };
    // A block ends the call and nobody was asked, so a block ask's 'A guard asked the user' context does not ride beside it: its
    // full reason is already in the `Also:` line. Any other context rides as before.
    // A plain note joins the next with a line break; a block ask's model text is a paragraph, so it is set apart by a blank line.
    const contextOf = (list: Context[]) => (list.length
        ? { additionalContext: list.reduce((all, c, k) => (k ? `${all}${c.asked || list[k - 1]?.asked ? '\n\n' : '\n'}${c.text}` : c.text), '') }
        : {});
    const context = blocks.length ? contextOf(contexts.filter((c) => !c.asked)) : contextOf(contexts);
    // A block ends the call, so an ask beside it would be lost: its reason rides after the block's (2026-11-21).
    const withAsks = (text: string) => (asks.length
        ? `${text.replace(/\s+$/, '')}\n\n${asks.map((a) => `Also: ${a}`).join('\n\n')}${/\n$/.test(text) ? '\n' : ''}`
        : text);
    if (blocks.length)
    {
        // Every block an exit-2 guard would have raised stays an exit 2, so the model reads it the way it
        // read that guard; a set of JSON denies alone stays one JSON deny (measured on CLI 2.1.283: an
        // exit 2 beside a JSON deny shows the exit-2 text, bracketed with the command; a JSON deny, without).
        if (blocks.some((b) => b.exit))
            return out(2, context, withAsks(blocks.length === 1 ? (blocks[0]?.text ?? '') : `${joinBlocks(blocks.map((b) => b.text))}\n`));
        return out(0, { permissionDecision: 'deny', permissionDecisionReason: withAsks(joinBlocks(blocks.map((b) => b.text))), ...context }); // guard-ask: combine re-emits a deny
    }
    const hso: Hso = {};
    if (decision)
    {
        hso.permissionDecision = decision.value;
        if (decision.reason !== undefined) hso.permissionDecisionReason = decision.reason;
    }
    if (inputs.length) hso.updatedInput = Object.assign({}, ...inputs);
    return out(0, { ...hso, ...context });
}

// ---- the dispatcher's own checks (audit 2026-10-10) ---------------------------------------------
// Three habits the rules state and no guard held, judged once here on the shell route - never per guard - and only where
// the stack runs its non-protective hooks (hook-prelude.mts standDown: the csv, `minimal`, a repo never set up, a Cursor
// payload):
//   - zsh (the Bash tool's shell, as bashToolShell reads it) aborts the WHOLE command on a bare glob it cannot match and on a bare
//     word opening with `=` (`=====` looks up a command `====`); a tool-owned glob (`--include=*.ts`, `-name *.md`) and
//     a `=word` are quoted before any guard reads the command, so every guard judges what runs (sessions 5e550118: 25
//     aborted steps; 5e550039: 44; 5e550032, 5e550034, 5e550137: `echo =====`). A brace list after `--include=` is
//     expanded the way the shell would have, one quoted word per alternative.
//   - a FOREGROUND `until` / `while` loop that sleeps holds the turn and every queued message until it ends (5e550063:
//     a question waited 6m58s; 5e550043: a sentinel that never matched ran the full 600s): blocked, naming
//     run_in_background and the Monitor tool. A `while read` loop reads input and is no poll; the command's `timeout`s
//     summing to 120s or less bound it. A foreground `tail -f` is the same wait (deep hooks review 2026-10-16). On the
//     PowerShell tool a `while` / `do` loop that runs `Start-Sleep` and a `Get-Content -Wait` are the same waits, and no
//     bound is read there (hooks audit 2026-11-29 B13-RG1, `powershellWait`).
//   - an unaddressed `sed -i` `s///` whose pattern matches more than one line of its file gets a note naming the lines
//     (5e550033: both task cards flipped).
// What the first background call of an actor is told (RU04): the watch mechanics the quality-gates rule used to carry.
export const BACKGROUND_NOTE = 'Background wait (alfred-quality-gates.md): one command whose end is all that matters needs nothing more - its exit '
    + 're-invokes you. A suite of unknown length (failures show long before its end), a condition inside a run or across several '
    + 'arms takes the `Monitor` tool when you start it - on the failure lines plus an alert when the output goes quiet (deferred: '
    + '`ToolSearch select:Monitor` first). Poll it through `Monitor` or its new lines, never a whole-log re-read. A \'what is '
    + 'running\' check keys on a specific PID, marker file or output sentinel, never a bare process-name grep; task lists track '
    + 'tasks, not shells. Tell the user ONE start line - what runs and when it should finish - then nothing until the result or a '
    + 'failure: one watch whose command ends on either (an `until` on the result line or a crash signature), never a reply per '
    + 'sample, never silence past the finish time you gave.';
// What the first Monitor call of an actor is told (audit 2026-10-20 C32, 5e550011 / 5e550087): the note above rode only a
// background Bash call, 1.5h before the Monitor whose per-sample lines woke 12 turns (2.8M) - every printed line is a wake.
export const MONITOR_NOTE = 'Monitor watch: every line this command prints wakes a turn. Print only on a change, a threshold, the result or a '
    + 'failure signature - never a line per sample or per loop pass (`while true; do echo ...; sleep 30; done` wakes you every 30s) - '
    + 'and end the command on the result or a crash. Tell the user ONE start line - what runs and when it should finish - then '
    + 'nothing until the result or a failure: never a reply per wake, never silence past the finish time you gave.';
// The foreground-wait denial, on the Bash tool (audit 2026-10-10 C25) and the PowerShell tool (hooks audit 2026-11-29 B13-RG1).
const FOREGROUND_WAIT = 'Blocked: a FOREGROUND wait - nothing ran. Wait in the background instead:\n'
    + '  - the same command with `run_in_background: true` - its exit re-invokes you, and you keep working meanwhile;\n'
    + '  - or the `Monitor` tool on the condition or the log line (deferred: `ToolSearch select:Monitor` first).\n'
    + 'A sleeping `until` / `while` loop, a `tail -f` or a chain of bounded waits - in PowerShell a `while` / `do` loop that runs\n'
    + '`Start-Sleep`, or a `Get-Content -Wait` - holds this turn and every message the user queues until it ends (measured: a\n'
    + 'question waited 6m58s; a sentinel that never matched ran the full 600s).';

// THE POWERSHELL WAIT (hooks audit 2026-11-29 B13-RG1): a foreground PowerShell call holds the turn as a Bash one does, so
// its two shapes are read as the Bash ones are - a `while` / `do` loop whose body runs `Start-Sleep` (or its `sleep`
// alias), and a `Get-Content` (`gc`, `cat`, `type`) with `-Wait`, the `tail -f` twin. Strings, here-strings and comments
// are blanked first, newlines kept, and each search runs forward once, so the work stays linear in the command. PowerShell
// reads its words in any case. No bound is read: PowerShell has no `timeout` command that wraps a call.
const PS_LOOP_HEAD = /(?:^|[\s;|({}])(?:while|do)(?=$|[\s({])/gi;
const PS_SLEEP = /(?:^|[\s;|({}])(?:start-sleep|sleep)(?=$|[\s;|)}])/gi;
const PS_FOLLOW = /^[\s(&.]*(?:get-content|gc|cat|type)(?=\s)[\s\S]*\s-wait(?=$|[\s)])/i;
const PS_COMMENT_AT = /[\s;|(){}]/;
function powershellCode(text: string): string
{
    const out = text.split('');
    let i = 0;
    while (i < text.length)
    {
        const c = text[i];
        let end = -1;
        if (c === '`') { i += 2; continue; }
        if (c === '@' && (text[i + 1] === "'" || text[i + 1] === '"') && /^\r?\n/.test(text.slice(i + 2, i + 4)))
        {
            const close = text.indexOf(`\n${text[i + 1]}@`, i + 2);
            end = close < 0 ? text.length : close + 3;
        }
        else if (c === '<' && text[i + 1] === '#') { const close = text.indexOf('#>', i + 2); end = close < 0 ? text.length : close + 2; }
        else if (c === '#' && (i === 0 || PS_COMMENT_AT.test(text.charAt(i - 1)))) { const close = text.indexOf('\n', i); end = close < 0 ? text.length : close; }
        else if (c === "'" || c === '"')
        {
            // a doubled quote is one quote inside its string; in a double-quoted one a backtick escapes the next character
            let k = i + 1;
            while (k < text.length && !(text[k] === c && text[k + 1] !== c)) k += text[k] === c || (c === '"' && text[k] === '`') ? 2 : 1;
            end = k + 1;
        }
        if (end < 0) { i++; continue; }
        for (let k = i; k < end && k < out.length; k++) if (out[k] !== '\n') out[k] = ' ';
        i = end;
    }
    return out.join('');
}
function powershellWait(command: unknown): boolean
{
    const code = powershellCode(String(command || ''));
    if (code.length > 50000) return false;   // the bound the Bash loop reading keeps
    if (code.split(/[;|\n{}]/).some((statement) => PS_FOLLOW.test(statement))) return true;
    PS_LOOP_HEAD.lastIndex = 0;
    const head = PS_LOOP_HEAD.exec(code);
    if (!head) return false;
    PS_SLEEP.lastIndex = head.index + head[0].length;
    return PS_SLEEP.test(code);
}

// THE READ-ONLY SEATS (audit 2026-10-20 A-T1): a seat whose brief says it only observes - a verifier, a solution designer,
// an analyzer, the integration reviewer, the security auditor, the evidence gatherer, an issue diagnoser - still carries
// Bash, and a verifier's `git reset -q` unstaged a user's `git rm` (audit 2026-10-10). Keyed on the payload's
// `agent_type`, bare or the house's own prefix (another plugin's seat of that name is not ours); implementers and
// resolvers stay free. Each literal write target (shell-writes.mts scanShell: a redirect, tee, cp / mv, rm, an in-place
// edit, a PowerShell write cmdlet, a runtime's literal write) outside the OS temp dirs and `/dev`, and each git call that
// moves the index, the working tree, a ref or a stash (gitMutates, plus the plumbing that does), is the seat's write.
// A target the shell expands at run time (`> "$OUT"`, a computed interpreter path) cannot be judged and passes.
const READ_ONLY_SEAT = /^(?:alfred-code:)?(?:[a-z][\w-]*-verifier|[a-z][\w-]*-solution-designer|integration-reviewer|security-auditor|evidence-gatherer|[a-z][\w-]*-analyzer|issue-diagnoser-[a-z][\w-]*)$/;
const SEAT_GIT_WRITES = new Set(['update-index', 'update-ref', 'symbolic-ref', 'worktree', 'gc', 'prune', 'notes', 'replace', 'filter-branch', 'read-tree', 'checkout-index']);
function readOnlySeatWrite(payload: Payload, command: string, cwd: string, sw: ShellWrites): SeatWrite | null
{
    if (!READ_ONLY_SEAT.test(String(payload.agent_type || ''))) return null;
    const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    const scratch = [os.tmpdir(), process.env.TMPDIR, process.env.TEMP, process.env.TMP, '/tmp', '/private/tmp', '/var/tmp']
        .filter((d): d is string => Boolean(d)).map((d) => real(d));
    const inside = (p: string, d: string): boolean => p === d || p.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
    // The project is never scratch, wherever it lives: a checkout under /tmp (a CI runner's, a throwaway clone) left every
    // write in it exempt as a temp-dir write (found by the gate's Linux leg, 2026-10-20).
    const project = real(process.env.CLAUDE_PROJECT_DIR || payload.cwd || cwd);
    const isScratch = (p: string): boolean => !inside(p, project) && scratch.some((d) => inside(p, d));
    let scan: ReturnType<ShellWrites['scanShell']> | null;
    try { scan = sw.scanShell(command, { cwd }); }
    catch { scan = null; }
    if (scan)
    {
        const norm = (t: string): string => sw.nativePath(sw.unquote(t).replace(/^~(?=$|[\\/])/, os.homedir()));
        for (const t of scan.targets)
        {
            const raw = scan.expandVars(t.raw);
            if (!raw || sw.isVar(raw) || raw === sw.UNKNOWN_WRITE) continue;
            if (/^\/dev(?:\/|$)/.test(raw) || /^(?:nul|NUL|\$null)$/.test(raw)) continue;
            const base = sw.anchorAt(scan.cds, t.index, cwd, norm) || cwd;
            const name = norm(raw);
            let abs = path.isAbsolute(name) ? name : path.resolve(base, name);
            const dir = real(path.dirname(abs));
            abs = path.join(dir, path.basename(abs));
            if (isScratch(abs)) continue;
            return { what: `writes ${raw} (${t.what || 'a write'})`, matched: raw };
        }
    }
    // A git call in a repository of its own under the OS temp dir (a scratch clone, a temp export) is scratch: the
    // nearest `.git` is a directory there. A `.git` file - a worktree, a submodule - may share the project's refs, so it
    // is never scratch.
    const ownScratchRepo = (d: string | null | undefined): boolean =>
    {
        if (!d || !isScratch(d)) return false;
        for (let at = d; ; at = path.dirname(at))
        {
            let st: Stats | null = null;
            try { st = fs.statSync(path.join(at, '.git')); } catch { /* keep climbing */ }
            if (st) return st.isDirectory() && isScratch(at);
            if (path.dirname(at) === at) return true;
        }
    };
    let read: GitRead | null;
    try { read = sw.gitText(command, cwd); }
    catch { read = null; }
    for (const call of (read && read.calls) || [])
    {
        const sub = call.sub;
        const argv = (call.argv || []).map(String);
        if (!sub) continue;
        let writes = sw.gitMutates(sub, argv) || SEAT_GIT_WRITES.has(sub) || (sub === 'reflog' && /^(?:expire|delete)$/.test(argv[0] || ''));
        if (sub === 'clean' && argv.some((a) => a === '--dry-run' || /^-[A-Za-z]*n[A-Za-z]*$/.test(a))) writes = false;
        if (sub === 'apply' && argv.some((a) => /^--(?:check|stat|numstat|summary)$/.test(a)) && !argv.some((a) => /^--(?:apply|index|cached)$/.test(a))) writes = false;
        if (sub === 'worktree' && /^(?:list)$/.test(argv[0] || '')) writes = false;
        // bisect moves HEAD and the tree; its log, visualize / view and terms only read (audit 2026-10-21 agents T1-2)
        if (sub === 'bisect') writes = !/^(?:log|visualize|view|terms|help)$/.test(argv[0] || '');
        if (writes && read && ownScratchRepo(read.callDir ? read.callDir(call) : cwd)) writes = false;
        if (writes) return { what: `runs \`git ${[sub, ...argv].join(' ').slice(0, 80)}\`, which changes the repository`, matched: `git ${sub}` };
    }
    return null;
}

// The shell the Bash tool runs a command in (code.claude.com/docs/en/env-vars, CLAUDE_CODE_SHELL): that variable where it
// names a bash or a zsh, else $SHELL where it does. Where neither does, Claude Code takes the first zsh, then bash, it finds,
// which this hook does not look for: '' leaves the command as written.
const BASH_TOOL_SHELLS = new Set(['bash', 'zsh']);
function bashToolShell(env: NodeJS.ProcessEnv): string
{
    for (const value of [env.CLAUDE_CODE_SHELL, env.SHELL])
    {
        const name = path.basename(String(value || ''));
        if (BASH_TOOL_SHELLS.has(name)) return name;
    }
    return '';
}

export function ownChecks(stdin: Buffer): OwnChecks
{
    const out: OwnChecks = { stdin, results: [] };
    let parsed: unknown;
    try { parsed = JSON.parse(stdin.toString('utf8')); }
    catch { return out; }
    if (!isPayload(parsed)) return out;
    const payload: Payload = parsed;
    const tool = String(payload.tool_name || '');
    const input: Record<string, unknown> = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
    const command = typeof input.command === 'string' ? input.command : '';
    if (!command || !/^(?:Bash|PowerShell|Monitor)$/.test(tool)) return out;
    let prelude: Prelude | null = null;
    try { prelude = require('./hook-prelude.mts') as Prelude; }
    catch { prelude = null; }
    try { if (prelude && (prelude.standDown(SELF) || prelude.cursorStandDown(payload, import.meta.filename))) return out; }
    catch { /* gates unreadable: judged */ }
    let sw: ShellWrites;
    try { sw = require('./shell-writes.mts') as ShellWrites; }
    catch { return out; }
    const root = process.env.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : root;
    const row = (fields: LedgerFields) => ledgerRow(payload, prelude, fields);

    // -- a read-only seat's shell write (audit 2026-10-20 A-T1) --
    const seatWrite = readOnlySeatWrite(payload, command, cwd, sw);
    if (seatWrite)
    {
        const seat = String(payload.agent_type);
        const text = `Blocked: ${seat} is a read-only seat, and this command ${seatWrite.what} - nothing ran.\n`
            + 'A read-only seat observes and reports: no file write outside the OS temp dir, and no git command that moves the\n'
            + 'index, the working tree, a branch or a stash (a verifier\'s `git reset -q` unstaged a user\'s `git rm` - audit\n'
            + '2026-10-10). Run the read form instead (`git diff`, `git status`, `git stash list`, a dry run), write scratch output\n'
            + 'under the OS temp dir, or put the change you would make in your report for the caller to apply.';
        out.results.push(blockResult(payload, text, `${SELF}.js`, 'route', SEAT_WRITE_ROUTE));
        row({ reason: firstLine(text).slice(0, 200), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null, detail: { branch: 'read-only-seat', seat, matched: seatWrite.matched.slice(0, 120) } });
        return out;
    }
    // -- the poll loop on the PowerShell tool (hooks audit 2026-11-29 B13-RG1): the same foreground wait, in its own words --
    if (tool === 'PowerShell')
    {
        if (input.run_in_background !== true && powershellWait(command))
        {
            out.results.push(blockResult(payload, FOREGROUND_WAIT, `${SELF}.js`, 'route', FOREGROUND_WAIT_ROUTE));
            row({ reason: firstLine(FOREGROUND_WAIT).slice(0, 200), detail: { branch: 'poll-loop' } });
        }
        return out;
    }
    if (!/^(?:Bash|Monitor)$/.test(tool)) return out;
    let masked = command;
    try { masked = sw.blankComments(sw.blankHeredocs(command)); }
    catch { masked = command; }
    let spans: Array<[number, number]> = [];
    try { spans = sw.quotedSpans(masked); }
    catch { spans = []; }
    const quoted = (i: number) => spans.some(([a, b]) => i >= a && i < b);

    // -- the poll loop (the Bash tool here, the PowerShell tool above: a Monitor command IS the background watch) --
    let words: Word[] = [];
    try { words = sw.commandWords(command); }
    catch { words = []; }
    // timeout's DURATION: its first operand past the options (-s / -k take a value; --signal= and --kill-after= carry one),
    // with an s / m / h / d suffix (hooks review 2026-10-16: `timeout 2m` and `timeout -s KILL 60` read as unbounded).
    const timeoutSeconds = (argv: string[]): number =>
    {
        let k = 0;
        while (k < argv.length && /^-/.test(argv[k] ?? '')) k += /^(?:-s|-k|--signal|--kill-after)$/.test(argv[k] ?? '') ? 2 : 1;
        const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(String(argv[k] || ''));
        const secondsPerUnit: Record<string, number> = { '': 1, s: 1, m: 60, h: 3600, d: 86400 };
        return m ? Number(m[1]) * (secondsPerUnit[m[2] ?? ''] ?? NaN) : NaN;
    };
    // Bounded means every wait in the command together stays inside 120s: told to bound one loop, the model chained 110s
    // loops instead, and the turn stayed held in 9 of 11 episodes (deep hooks review 2026-10-16).
    const limits = words.filter((w) => w.name === 'timeout').map((w) => timeoutSeconds(w.argv));
    const bounded = limits.length > 0 && limits.every(Number.isFinite) && limits.reduce((a, b) => a + b, 0) <= 120;
    // ... or swapped the loop for `timeout 280 tail -f` - a follow is the same wait
    const follows = words.some((w) => w.name === 'tail' && w.argv.some((a) => /^-[A-Za-z0-9]*[fF][A-Za-z0-9]*$|^--follow(?:=|$)/.test(a)));
    const chars = masked.split('');
    for (const [a, b] of spans) for (let i = a; i < b && i < chars.length; i++) if (chars[i] !== '\n') chars[i] = ' ';
    const blankQuotes = chars.join('');
    // a command past 50,000 characters is not judged for a loop, as before the linear scan
    const loopIn = (t: string): boolean => t.length <= 50000 && pollLoopIn(t);
    const shellScript = words.filter((w) => /^(?:ba|z|da|k)?sh$/.test(w.name)).map((w) => w.argv[w.argv.indexOf('-c') + 1] || '').filter(Boolean);
    if (tool === 'Bash' && input.run_in_background !== true && !bounded && (follows || loopIn(blankQuotes) || shellScript.some(loopIn)))
    {
        const text = FOREGROUND_WAIT;
        out.results.push(blockResult(payload, text, `${SELF}.js`, 'route', FOREGROUND_WAIT_ROUTE));
        row({ reason: firstLine(text).slice(0, 200), detail: { branch: 'poll-loop' } });
    }

    // -- the first background call: how to watch it (audit 2026-10-14 RU04) --
    // The always-on quality-gates rule keeps 'a wait measured in minutes runs in the background'; these mechanics ride
    // the first run_in_background Bash call of each actor (the main session or one seat), once - an exclusive marker -
    // where they apply, instead of every session's context (533 chars there; a background call in 24.8% of sessions).
    // The first Monitor call of each actor gets its own note under its own marker (audit 2026-10-20 C32): a session whose
    // background Bash heard the note an hour earlier still hears the per-wake rule where the watch starts.
    const watch = tool === 'Bash' && input.run_in_background === true ? { kind: '', branch: 'bg-note', note: BACKGROUND_NOTE }
        : tool === 'Monitor' ? { kind: 'mon-', branch: 'monitor-note', note: MONITOR_NOTE } : null;
    if (watch)
    {
        let first = false;
        try
        {
            const dir = (prelude && typeof prelude.envOf === 'function' && prelude.envOf(process.env, 'HOOK_LOG_DIR')) || os.tmpdir();
            const part = (v: unknown): string => String(v || '').replace(/[^\w.-]/g, '_').slice(-80);
            fs.writeFileSync(path.join(dir, `alfred-bg-note-${watch.kind}${part(payload.session_id || 'nosession')}-${part(payload.agent_id || 'main')}`), new Date().toISOString(), { flag: 'wx' });
            first = true;
            if (prelude && typeof prelude.sweepStale === 'function') prelude.sweepStale(dir, 'alfred-bg-note-');
        }
        catch { first = false; }
        if (first)
        {
            row({ mode: 'probe', kind: watch.branch, reason: `probe: ${watch.branch}`, detail: { branch: watch.branch } });
            out.results.push({ guard: `${SELF}.js`, code: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: watch.note } }) });
        }
    }

    // -- the zsh traps: quote what zsh would expand and abort on --
    const edits: Array<[number, number, string]> = [];
    if (bashToolShell(process.env) === 'zsh')
    {
        const tests: Array<[number, number]> = [];
        // `[[ ... ]]` and `(( ... ))` read their own operators: `==` there is no command lookup, and quoting it breaks them
        // each opener to the first closer after it - an opener with no closer left in the text is skipped at once, where a
        // lazy match from every opener to the end was quadratic (audit 2026-10-21 H5: 12.8 s at 320,000 openers)
        const CLOSER: Record<string, string> = { '[[': ']]', '((': '))' };
        const lastClose: Record<string, number> = { ']]': masked.lastIndexOf(']]'), '))': masked.lastIndexOf('))') };
        for (let i = 0; i < masked.length - 1; i++)
        {
            const close = CLOSER[masked.slice(i, i + 2)];
            if (!close || (lastClose[close] ?? -1) < i + 2) continue;
            const end = masked.indexOf(close, i + 2) + 2;
            if (!quoted(i)) tests.push([i, end]);
            i = end - 1;
        }
        const inTest = (i: number): boolean => tests.some(([a, b]) => i >= a && i < b);
        const END = '(?=$|[\\s;|&()<>])';
        const BARE = "[^\\s;|&()<>'\"`\\\\$]*";
        const braces = (v: string): string[] => { const g = /\{([^{}]*,[^{}]*)\}/.exec(v); return g ? (g[1] ?? '').split(',').flatMap((alt) => braces(v.slice(0, g.index) + alt + v.slice(g.index + g[0].length))) : [v]; };
        for (const m of masked.matchAll(new RegExp(`(^|[\\s;|&(])(--(?:include|exclude|exclude-dir)=)(${BARE}[*?[]${BARE})${END}`, 'g')))
        {
            const [, lead = '', option = '', glob = ''] = m;
            const at = m.index + lead.length;
            if (quoted(at) || inTest(at)) continue;
            edits.push([at, at + option.length + glob.length, braces(glob).map((v) => `${option}'${v}'`).join(' ')]);
        }
        for (const m of masked.matchAll(new RegExp(`(^|[\\s;|&(])(-(?:i?name|i?path|i?wholename))(\\s+)(${BARE}[*?[]${BARE})${END}`, 'g')))
        {
            const [, lead = '', option = '', space = '', glob = ''] = m;
            const at = m.index + lead.length + option.length + space.length;
            if (quoted(at) || inTest(at) || glob.includes('{')) continue;
            edits.push([at, at + glob.length, `'${glob}'`]);
        }
        for (const m of masked.matchAll(new RegExp(`(^|[\\s;|&(])(=${BARE})${END}`, 'g')))
        {
            const [, lead = '', word = ''] = m;
            const at = m.index + lead.length;
            if (word.length < 2 || quoted(at) || inTest(at)) continue;
            edits.push([at, at + word.length, `'${word}'`]);
        }
    }
    if (edits.length)
    {
        let fixed = command;
        for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) fixed = fixed.slice(0, a) + rep + fixed.slice(b);
        const pm = typeof payload.permission_mode === 'string' && payload.permission_mode ? { permissionMode: payload.permission_mode } : {};
        row({ mode: 'rewrite', reason: 'rewrite: zsh-quote', detail: { branch: 'zsh-quote', fixes: edits.length, ...pm } });
        const next = { ...payload, tool_input: { ...input, command: fixed } };
        out.stdin = Buffer.from(JSON.stringify(next));
        out.results.push({ guard: `${SELF}.js`, code: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...input, command: fixed } } }) });
    }

    // -- an unaddressed sed -i s/// over several lines --
    const notes: string[] = [];
    for (const w of words)
    {
        if (w.name !== 'sed' || !w.argv.some((a) => /^(?:-[A-Za-z]*i|--in-place)/.test(a)) || notes.length) continue;
        const scripts: string[] = [];
        const files: string[] = [];
        let ere = false;
        let scriptFile = false;
        const explicit = w.argv.some((a) => a === '-e' || a === '--expression');
        for (let k = 0; k < w.argv.length; k++)
        {
            const a = w.argv[k] ?? '';
            if (a === '-e' || a === '--expression') { scripts.push(w.argv[++k] || ''); continue; }
            if (a === '-i' && w.argv[k + 1] === '') { k++; continue; }
            if (/^(?:-f|--file)$/.test(a)) { scriptFile = true; break; }
            if (/^-[A-Za-z]*[Er]/.test(a)) ere = true;
            if (a.startsWith('-')) continue;
            if (!explicit && !scripts.length) scripts.push(a); else files.push(a);
        }
        if (scriptFile || files.length > 4) continue;
        for (const script of scripts)
        {
            for (const cmd of script.split(/[;\n]/).map((x) => x.trim()))
            {
                const s = /^s(.)((?:(?!\1)[^\\]|\\.)*)\1((?:(?!\1)[^\\]|\\.)*)\1([gIi0-9]*)$/.exec(cmd);
                if (!s || !s[2]) continue;
                let re: RegExp;
                try
                {
                    const src = ere ? s[2] : s[2].replace(/\\([(){}+?|])|([(){}+?|])/g, (_all: string, esc: string | undefined, lit: string | undefined) => (esc ? esc : `\\${lit}`));
                    re = new RegExp(src, /[Ii]/.test(s[4] ?? '') ? 'i' : '');
                }
                catch { continue; }
                for (const f of files)
                {
                    let text = '';
                    try
                    {
                        const abs = path.resolve(cwd, f);
                        if (fs.statSync(abs).size > 2 * 1024 * 1024) continue;
                        text = fs.readFileSync(abs, 'utf8');
                    }
                    catch { continue; }
                    const lines = text.split('\n').map((l, i) => (re.test(l) ? i + 1 : 0)).filter(Boolean);
                    if (lines.length > 1)
                    {
                        notes.push(`sed -i: \`${cmd.slice(0, 60)}\` has no address and its pattern matches ${lines.length} lines of ${f} (line${lines.length > 1 ? 's' : ''} ${lines.slice(0, 6).join(', ')}${lines.length > 6 ? ', ...' : ''}) - every one changes. If one line was meant, address it (\`${lines[0]}s/.../.../\`) or anchor the pattern on text only that line holds.`);
                        break;
                    }
                }
                if (notes.length) break;
            }
            if (notes.length) break;
        }
    }
    if (notes.length)
    {
        row({ mode: 'probe', kind: 'sed-multi-match', reason: 'probe: sed-multi-match', detail: { branch: 'sed-multi-match' } });
        out.results.push({ guard: `${SELF}.js`, code: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: notes.join('\n') } }) });
    }
    return out;
}

// The decision, class and run of the block the dispatcher just answered; {} where the prelude is missing or no verdict was set.
function verdictFieldsOf(prelude: Prelude | null): object
{
    try { return prelude && typeof prelude.verdictFields === 'function' ? prelude.verdictFields() : {}; }
    catch { return {}; }
}

// One row in the session's hook-blocks ledger under the dispatcher's own name - its own checks' rows and the slow probe. A block
// row is written AFTER its blockResult, so it carries the verdict's fields; a row naming a `mode` is a measurement and carries none.
// A repo never set up writes none (GATE 4); telemetry never changes a verdict.
function ledgerRow(payload: Payload, prelude: Prelude | null, fields: LedgerFields): void
{
    try
    {
        if (prelude && prelude.neverSetUp && prelude.neverSetUp()) return;
        const envOf = prelude && prelude.envOf ? prelude.envOf : (env: Record<string, string | undefined>, k: string) => env[`ALFRED_CODE_${k}`];
        const root = process.env.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
        const dir = (() => { try { const layout = require('./layout.mts') as typeof import('./layout.mts'); return layout.statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, envOf(process.env, 'DOCS_PATH') || '.alfred/docs', 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
            ts: new Date().toISOString(), hook: `${SELF}.js`, event: payload.hook_event_name || '', tool: String(payload.tool_name || ''), ...fields,
            ...(fields.mode ? {} : verdictFieldsOf(prelude)),
        }) + '\n');
    }
    catch { /* telemetry never changes a verdict */ }
}

// THE SLOW-RUN PROBE (audit 2026-10-14 HK15): 86 dispatcher runs took 1s or more in one week (max 12,086ms) and no row
// named the guard that spent it. A run past SLOW_MS - timed from the process's own start, so a slow node boot counts -
// writes one `mode: probe`, `kind: slow` row with each guard's ms, its own checks' and the boot's. Log only: the budget
// a guard gets is tuned on a week of these rows, never on one.
export const SLOW_MS = 1000;
export function slowProbe(timings: Record<string, unknown>, totalMs: number): LedgerFields | null
{
    if (!(totalMs > SLOW_MS)) return null;
    return { mode: 'probe', kind: 'slow', reason: `probe: slow - the dispatcher ran ${totalMs}ms`, detail: { branch: 'slow', total_ms: totalMs, ...timings } };
}

// ---- the sensitive runner's line (audit 2026-10-30 HK-01, the BLOCKER) ---------------------------------------------
// `node <guard> --with-sensitive -- "<command line>"` runs its line through a shell with the store's values in its
// environment, masking only those values' exact text in the output. shell-writes.mts carries the line like `sh -c`, so
// every guard reading through it judges the line already; the guards that keep a reader of their own - the secret guard
// (`cat .env` raw: the masker knows only the store's values) and the read guard - judge each line here, as the command
// it is. Their block, deny or rewrite of the line blocks the whole call: a rewrite cannot be spliced into the runner's
// quoted argument, and a line that needs one would print what the runner does not mask.
// At most RUNNER_LINES_MAX lines are judged (each is two guard runs); a command handing the runner more, or one naming it
// where the reader stopped (past the carried-script depth or the scan budget), blocks - judged conservatively past a cap,
// never let through (final review 2026-10-30, FB: four `-- "true"` calls then `-- "cat .env"` passed).
// The reason an inner guard's block ask carries for the model: after ASKED_PREFIX its additionalContext ends with
// 'If the user declined: <the full reason>'. Any other ask (a guard's own question, no block) gives null and is ignored.
const DECLINED_MARK = 'If the user declined: ';
function askedReason(hso: Hso, prelude: Prelude | null): string | null
{
    if (hso.permissionDecision !== 'ask' || !prelude || typeof prelude.ASKED_PREFIX !== 'string') return null;
    const context = String(hso.additionalContext || '');
    if (!context.startsWith(prelude.ASKED_PREFIX)) return null;
    const at = context.indexOf(DECLINED_MARK);
    return at < 0 ? null : context.slice(at + DECLINED_MARK.length);
}

const OWN_READERS = ['guard-secret-value', 'guard-read-whole-file'];
// The routes of the dispatcher's own blocks, each the step that gets the work done where the block stopped it.
const SEAT_WRITE_ROUTE = 'run the read form of the command (git diff, git status, a dry run), or put the change in your report for the caller to apply';
const FOREGROUND_WAIT_ROUTE = 'run the same command with run_in_background: true, or watch the condition with the Monitor tool';
const RUNNER_CAP_ROUTE = 'run at most 4 runner calls per command, each at the top level or inside one shell';
const RUNNER_LINE_ROUTE = "run the line's safe form instead, outside the runner or inside it";
const CHILD_CLASSES: string[] = ['route', 'critical', 'routine'];
// The wrap of a block an inner guard raised on a runner line: the inner guard's own class (a missing one reads as routine),
// and for a route the inner guard's own route, else the line's safe form. The inner guard ran nested, so it parked nothing.
function childBlockResult(payload: Payload, text: string, guard: string, cls: string | null | undefined, route: string | null | undefined)
{
    return blockResult(payload, text, guard, typeof cls === 'string' && CHILD_CLASSES.includes(cls) ? cls : 'routine', route || RUNNER_LINE_ROUTE);
}
const RUNNER_LINES_MAX = 4;
async function runnerResults(stdin: Buffer, guards: string[]): Promise<GuardResult[]>
{
    let parsed: unknown;
    try { parsed = JSON.parse(stdin.toString('utf8')); }
    catch { return []; }
    if (!isPayload(parsed)) return [];
    const payload: Payload = parsed;
    const toolInput = payload.tool_input;
    if (!toolInput || typeof toolInput.command !== 'string') return [];
    const command = toolInput.command;
    if (!/with-sensitive/.test(command)) return [];
    let sw: ShellWrites;
    try { sw = require('./shell-writes.mts') as ShellWrites; }
    catch { return []; }
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : (process.env.CLAUDE_PROJECT_DIR || process.cwd());
    let lines: ReturnType<ShellWrites['sensitiveRuns']> = [];
    try { lines = sw.sensitiveRuns(command, { cwd }); }
    catch { lines = []; }
    const out: GuardResult[] = [];
    let prelude: Prelude | null = null;
    try { prelude = require('./hook-prelude.mts') as Prelude; }
    catch { prelude = null; }
    const guarded = OWN_READERS.filter((name) => guards.includes(name));
    if (guarded.length && (lines.length > RUNNER_LINES_MAX || lines.unread))
    {
        const why = lines.unread ? 'names the --with-sensitive runner where the reader stopped (a shell nested more than three deep, or past the scan budget)'
            : `hands the --with-sensitive runner ${lines.length} command lines, more than ${RUNNER_LINES_MAX} judged in one call`;
        const text = `Blocked: this command ${why}, so a line would run unjudged - the runner masks only the stored values' exact text, never makes a line safe.\n`
            + `Run at most ${RUNNER_LINES_MAX} runner calls per command, each at the top level or inside one shell; nothing ran.`;
        const blocked = blockResult(payload, `${text}\n`, `${guarded[0]}.js`, 'route', RUNNER_CAP_ROUTE);
        ledgerRow(payload, prelude, { reason: firstLine(text).slice(0, 200), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null,
            detail: { branch: 'sensitive-runner-cap', lines: lines.length, unread: Boolean(lines.unread) } });
        return [blocked];
    }
    for (const line of lines)
    {
        const inner = Buffer.from(JSON.stringify({ ...payload, cwd: line.cwd || payload.cwd, tool_input: { ...toolInput, command: line.text } }));
        for (const g of OWN_READERS.filter((name) => guards.includes(name)))
        {
            const r = await runGuard(path.join(import.meta.dirname, `${g}.js`), inner, { nested: true });
            const { json } = parseOut(r.stdout);
            const hso: Hso = json && json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput : {};
            const asked = askedReason(hso, prelude);
            const why = r.code === 2 ? r.stderr : hso.permissionDecision === 'deny' ? String(hso.permissionDecisionReason || '')
                : asked !== null ? asked
                : hso.updatedInput ? `${String(hso.additionalContext || '')}\nRewritten outside the runner, it would run as: ${String(hso.updatedInput.command || '').slice(0, 400)}` : null;
            if (why === null) continue;
            const text = `Blocked: the --with-sensitive runner runs \`${line.text.slice(0, 120)}\` through a shell, and that line is judged as the command it is - `
                + 'the runner masks only the stored values\' exact text in its output, so it never makes a line safe.\n'
                + `${g}.js on the line:\n${String(why).trim()}\n`
                + 'Run the line\'s safe form instead, outside the runner or inside it; nothing ran.';
            out.push(childBlockResult(payload, text, `${g}.js`, r.verdict && r.verdict.cls, r.verdict && r.verdict.route));
            ledgerRow(payload, prelude, { reason: firstLine(text).slice(0, 200), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null,
                detail: { branch: 'sensitive-runner', guard: g, matched: line.text.slice(0, 120) } });
        }
    }
    return out;
}

// The payload a stdin holds, or null where it is no JSON object.
function payloadOf(stdin: Buffer): Payload | null
{
    try
    {
        const parsed: unknown = JSON.parse(stdin.toString('utf8'));
        return isPayload(parsed) ? parsed : null;
    }
    catch { return null; }
}

// ---- the hook -----------------------------------------------------------------------------------
async function main(): Promise<void>
{
    let stdin: Buffer;
    try { stdin = fs.readFileSync(0); }
    catch { stdin = Buffer.alloc(0); }
    // E1-3: the session this call belongs to narrows every twin check in this process - the dispatcher's and each
    // in-process guard's - to the twins wired when that session began (hook-prelude.mts useSession).
    let session: string | undefined;
    try { const id = (JSON.parse(stdin.toString('utf8')) || {}).session_id; session = typeof id === 'string' && id ? id : undefined; } catch { session = undefined; }
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude;
        if (prelude.useSession) prelude.useSession(session);
        if (prelude.yieldToCopiedTwin(SELF, undefined, { session })) process.exit(0);
    }
    catch { /* an install without the prelude runs every guard */ }
    // the dispatcher's own checks first: a zsh fix hands every guard the command that will run
    const started = performance.now();
    globals.PARK_ONCE = new Set(); // hook-prelude.mts parkAct: this call's act is listed once, whichever guard parks it
    let own: OwnChecks = { stdin, results: [] };
    // a throw here fails open like a crashed guard's: the guards still judge, and the user gets the same notice
    try { own = ownChecks(stdin); }
    catch (err) { own.results.push({ guard: `${SELF}.js`, code: 1, stdout: '', stderr: `${err instanceof Error ? err.stack : String(err)}\n` }); }
    stdin = own.stdin;
    const ownMs = performance.now() - started;
    const named = process.argv.slice(2).filter((a) => GUARDS.includes(a));
    const guards = named.length ? RUN_ORDER.filter((g) => named.includes(g)) : RUN_ORDER;
    const results = [...own.results];
    const spent: Record<string, number> = {};
    let protectiveBlock = false;
    for (const g of guards)
    {
        const at = performance.now();
        const ran = await runGuard(path.join(import.meta.dirname, `${g}.js`), stdin);
        const r = unjudged(stdin, ran, PROTECTIVE) ?? ran;
        spent[g] = Math.round(performance.now() - at);
        results.push(r);
        // A protective deny is a correct answer alone, so it is answered now: a guard still to run that
        // stalls past the budget would otherwise drop it - a timed-out command hook's output is discarded, so the call is
        // refused with the timeout notice alone, or runs where the host drops onFailure (code.claude.com/docs/en/hooks, 'Timeouts').
        if (PROTECTIVE.has(g) && isDenied(r)) { protectiveBlock = true; break; }
    }
    // the sensitive runner's line, judged by the guards with a reader of their own (HK-01)
    if (!protectiveBlock && stdin.includes('with-sensitive'))
    {
        const at = performance.now();
        try { results.push(...await runnerResults(stdin, guards)); }
        catch { /* a runner read that fails leaves the guards' own verdicts */ }
        spent['sensitive-runner'] = Math.round(performance.now() - at);
    }
    try
    {
        const slow = slowProbe({ startup_ms: Math.round(started), own_ms: Math.round(ownMs), guards: spent }, Math.round(performance.now()));
        if (slow)
        {
            const payload: Payload | null = JSON.parse(stdin.toString('utf8'));
            let prelude: Prelude | null = null;
            try { prelude = require('./hook-prelude.mts') as Prelude; }
            catch { prelude = null; }
            if (payload && typeof payload === 'object' && !(prelude && (prelude.standDown(SELF) || prelude.cursorStandDown(payload, import.meta.filename))))
                ledgerRow(payload, prelude, slow);
        }
    }
    catch { /* telemetry never changes a verdict */ }
    exitWithVerdict(combine(results.sort((a, b) => GUARDS.indexOf(a.guard.replace(/\.js$/, '')) - GUARDS.indexOf(b.guard.replace(/\.js$/, '')))));
}

// Writes a dispatcher's combined answer and exits with its code once both streams have flushed: a pipe write can still be
// pending on macOS. The file dispatcher ends through it too.
export function exitWithVerdict(verdict: Combined): void
{
    let pending = 0;
    const done = () => { if (--pending <= 0) process.exit(verdict.code); };
    const outputs: Array<[NodeJS.WriteStream, string]> = [[process.stdout, verdict.stdout], [process.stderr, verdict.stderr]];
    for (const [stream, text] of outputs)
        if (text) { pending++; stream.write(text, done); }
    if (!pending) process.exit(verdict.code);
}

// main starts after the thin entry has set module.exports: hook-prelude.mts reads require.main.exports.MATCHER while a guard runs.
if (IS_MAIN) Promise.resolve().then(main).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
