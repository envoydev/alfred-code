// shell-guards-runner.mts - how the dispatcher runs one guard in-process: the compiled-code cache, the guard's own environment and exit, and runGuard with its run counter.
// A part of the dispatcher shell-guards-command.mts, which loads once per process: its one module binding is `guardRuns`, the run counter that only runGuard writes.
import crypto from 'node:crypto';
import fs, { type PathOrFileDescriptor, type ReadFileSyncOptions, type Stats } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import type { GuardResult, Prelude, Verdict, VerdictRecord } from './shell-guards-types.mts';
const require = createRequire(import.meta.url);

// the process globals a guard's block leaves behind (hook-prelude.mts blockVerdict) and the dispatcher's own, typed as optional so each can be deleted
export const globals: { BLOCK_DETAIL?: unknown; BLOCK_VERDICT?: VerdictRecord | undefined; PARK_ONCE?: Set<string>; GUARD_START?: number } = global;
// The guards whose exit 2 ends the run where it stands (2.1.5 M2) - hook-prelude.mts PROTECTIVE's shell members,
// spelled here so a dispatcher running without the prelude keeps the rule.
export const PROTECTIVE = new Set(['guard-protected-force-push', 'guard-catastrophic-rm', 'guard-secret-value', 'guard-web-command']);

// ---- one guard, in-process ----------------------------------------------------------------------
// A guard whose command runs as it loads and ends there: a load that comes back judged nothing, and its thin entry asks.
const ENDS_AT_LOAD = new Set(['guard-cross-project-write']);
const guardOf = (file: string): string => path.basename(file).replace(/(?:-command\.mts|\.js|\.mts)$/, '');
// Such a command also goes on without a shared reader that does not load, so its entry is what runs then: it asks.
function readersLoad(file: string): boolean
{
    try
    {
        const beside = createRequire(file);
        return typeof beside('./hook-prelude.mts').blockVerdict === 'function' && typeof beside('./shell-writes.mts').scanShell === 'function';
    }
    catch { return false; }
}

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
        // An empty or cut command file imports with nothing in it. Where the entry checks for a whole file (its source, read
        // above, names `LOADED_WHOLE`) an import without the marker is not loaded: the guard is run by the compile route,
        // which asks. Its main waits for the marker, so nothing has read the payload. The one exception is a command file of
        // the version before, left by an update that stopped half way: it has `ran` and never heard of the marker, its main
        // has started, and its own verdict counts. A file of this version declares the marker above `ran`.
        let loaded: { ran?: Promise<unknown>; LOADED_WHOLE?: boolean } | null = null;
        if (code && (!ENDS_AT_LOAD.has(guardOf(file)) || readersLoad(file)))
        {
            try
            {
                loaded = await import(pathToFileURL(code).href + '?run=' + (++guardRuns));
                const older = loaded !== null && 'ran' in loaded && !('LOADED_WHOLE' in loaded);
                if (ENDS_AT_LOAD.has(guardOf(file)) || (source.includes('.LOADED_WHOLE') && !older && loaded?.LOADED_WHOLE !== true)) loaded = null;
            }
            catch (importError)
            {
                const fallback = PROTECTIVE.has(guardOf(file)) || ENDS_AT_LOAD.has(guardOf(file));
                if (importError instanceof GuardExit || file.endsWith('.mts') || !fallback) throw importError;
            }
        }
        if (loaded)
        {
            if (loaded.ran) await loaded.ran;
            // an empty command file loads with nothing in it: the guard is as good as missing
            else if (code && !Object.keys(loaded).length && !saved.read(code, 'utf8').trim()) result.missing = true;
        }
        else
        {
            compiled = compileGuard(file, source);
            // an import that judged nothing may have read the call: the entry reads it again
            stdinRead = false;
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
