// What the transcript says, the context a run resolves from it, and the refusals that need it.
import fs, { type Dirent } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { eachLine, isDir, sidDir } from '../collect-stores/io.mts';
import { realOf } from '../collect-stores/paths.mts';
import type { Fsx } from '../collect-stores/types.mts';
import { Refusal } from './arguments.mts';
import { RECEIPT_FILE, SEAT_TRANSCRIPT, TAIL_MS, WRITE_TOOLS } from './constants.mts';
import type { Scan, TranscriptLine, ToolUse, Options, Deps, Context } from './types.mts';
import { isInside, toPosix } from '../core/paths.mts';
import { DATA_ROOT } from '../core/file-names.mts';

// One streamed pass over a transcript. `rows` counts the lines whose TOP-LEVEL object carries a timestamp (Claude
// Code's head lines - last-prompt, mode, permission-mode, a file-history-snapshot with its timestamp nested - and a
// closing bridge-session line carry none), and the span comes from those alone.
export function scanTranscript(file: string, { fs: fsx = fs }: { fs?: Fsx } = {}): Scan
{
    let rows = 0;
    let firstMs = Infinity;
    let lastMs = -Infinity;
    let cwd: string | null = null;
    const written = new Set<string>();
    eachLine(file, fsx, (text) =>
    {
        if (!text.trim()) return;
        let o: TranscriptLine;
        try { o = JSON.parse(text); }
        catch { return; }
        if (!o || typeof o !== 'object') return;
        const ms = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
        if (!Number.isNaN(ms))
        {
            rows += 1;
            if (ms < firstMs) firstMs = ms;
            if (ms > lastMs) lastMs = ms;
        }
        if (!cwd && typeof o.cwd === 'string' && o.cwd) cwd = o.cwd;
        const content: (ToolUse | null | undefined)[] = o.message && Array.isArray(o.message.content) ? o.message.content : [];
        for (const c of content)
        {
            if (!c || c.type !== 'tool_use' || !WRITE_TOOLS.has(c.name) || !c.input) continue;
            const p = c.input.file_path || c.input.notebook_path;
            if (typeof p === 'string' && p) written.add(p);
        }
    });
    const iso = (ms: number): string | null => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
    return { rows, firstTs: iso(firstMs), lastTs: iso(lastMs), cwd, written };
}

export function walkFiles(fsx: Fsx, dir: string, test: (name: string) => boolean, out: string[] = []): string[]
{
    let entries: Dirent[] = [];
    try { entries = fsx.readdirSync(dir, { withFileTypes: true }); }
    catch { return out; }
    for (const e of entries)
    {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walkFiles(fsx, full, test, out);
        else if (e.isFile() && test(e.name)) out.push(full);
    }
    return out;
}

export function resolveContext(opts: Options, deps: Deps = {}): Context
{
    const env = deps.env || process.env;
    const fsx = deps.fs || fs;
    const now = deps.now ?? Date.now();
    const platform = deps.platform || process.platform;
    const transcript = path.resolve(opts.transcript);
    try { fsx.accessSync(transcript, fs.constants.R_OK); }
    catch { throw new Refusal(`cannot read the transcript ${transcript}`); }
    if (!transcript.endsWith('.jsonl')) throw new Refusal(`not a .jsonl transcript: ${transcript}`);
    const sid = path.basename(transcript, '.jsonl');
    const scan = scanTranscript(transcript, { fs: fsx });
    if (!scan.rows) throw new Refusal(`no session rows in ${transcript} (no line carries a timestamp)`);
    // A seat's writes are the session's: its docs are collected beside the main thread's.
    for (const f of walkFiles(fsx, path.join(path.dirname(transcript), sid, 'subagents'), (n) => SEAT_TRANSCRIPT.test(n)))
        for (const w of scanTranscript(f, { fs: fsx }).written) scan.written.add(w);
    // The project the session's cwd belongs to - a session started in a sub-folder is still its project's.
    const project = opts.project ? path.resolve(opts.project) : scan.cwd ? layout.projectRootOf(path.resolve(scan.cwd)).project : null;
    if (!project) throw new Refusal('no project: the transcript names no cwd - pass --project <root>');

    // <config>/projects/<encoded project>/<sid>.jsonl - the session's own account, never the auditing one's.
    const folder = path.dirname(transcript);
    const configDir = path.basename(path.dirname(folder)) === 'projects'
        ? path.dirname(path.dirname(folder))
        : env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), '.claude');
    const stripped: Record<string, string | undefined> = {};
    if (env.HOME) stripped.HOME = env.HOME;
    if (env.USERPROFILE) stripped.USERPROFILE = env.USERPROFILE;
    stripped.CLAUDE_CONFIG_DIR = configDir;

    // The data root is always .alfred; --data-root names another folder (an older install's, a harness's scratch).
    const dataRootValue = toPosix(opts.dataRoot || DATA_ROOT).replace(/\/+$/, '') || DATA_ROOT;
    const dataRoot = path.resolve(project, dataRootValue);
    // docsRootOf splits its dataRoot on '/', so an absolute root is handed over relative to the project.
    const dataRootRel = path.isAbsolute(dataRootValue) ? toPosix(path.relative(project, dataRoot)) : dataRootValue;
    const docsRoot = layout.docsRootOf(project, { env: stripped, dataRoot: dataRootRel });
    // The hooks' path helpers take a folder other than .alfred only as an absolute value.
    const ctxEnv = { ...stripped, ...(opts.dataRoot ? { ALFRED_CODE_DATA_PATH: toPosix(dataRoot) } : {}), ALFRED_CODE_DOCS_PATH: docsRoot };

    let tmpDirs: string[];
    if (opts.tmp) tmpDirs = opts.tmp.map((d) => path.resolve(d));
    else
    {
        const hookLog = layout.settingFrom({ env: stripped, projectDir: project, suffix: 'HOOK_LOG_DIR' });
        tmpDirs = [hookLog ? path.resolve(project, hookLog) : null, deps.tmpdir || os.tmpdir(), platform === 'win32' ? null : '/tmp']
            .filter((d): d is string => Boolean(d));
    }
    const seen = new Set<string>();
    tmpDirs = tmpDirs.filter((d) =>
    {
        const key = realOf(fsx, d);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    const fromMs = Date.parse(String(scan.firstTs));
    const lastMs = Date.parse(String(scan.lastTs));
    const toMs = lastMs + TAIL_MS;
    return {
        sid, transcript, out: path.resolve(opts.out), project, configDir, env: ctxEnv, stripped, dataRootValue, dataRootRel, dataRoot,
        docsRoot, tmpDirs, window: { from: scan.firstTs, to: new Date(toMs).toISOString(), fromMs, toMs }, lastMs,
        written: [...scan.written], opts, fs: fsx, now, platform, cache: {},
    };
}

// The refusals that need the context: a bundle inside the session's own folder, one inside a folder the stores read by
// name (the data root's state/, the docs root - a re-run would take the bundle as an item and copy it into itself), and
// one holding another session. The data root's statistics/ stays open: the capture skill's own bundles live in
// statistics/usage-report/, and no store there is read by name.
export function refuseOut(ctx: Context): void
{
    const fsx = ctx.fs;
    const out = realOf(fsx, ctx.out);
    const folder = realOf(fsx, path.dirname(ctx.transcript));
    if (out === folder || isInside(realOf(fsx, sidDir(ctx)), out))
        throw new Refusal(`--out ${ctx.out} lies in the transcript's own folder - pick a folder outside ${folder}`);
    const named: [string, string][] = [[path.join(ctx.dataRoot, 'state'), 'the data root\'s state/'], [ctx.docsRoot, 'the docs root']];
    for (const [root, what] of named)
    {
        if (isInside(realOf(fsx, root), out)) throw new Refusal(`--out ${ctx.out} lies inside ${what} (${root}), which the stores read by name - pick a folder outside it`);
    }
    if (fsx.existsSync(ctx.out) && !isDir(fsx, ctx.out)) throw new Refusal(`--out ${ctx.out} is a file`);
    const receipt = path.join(ctx.out, RECEIPT_FILE);
    if (fsx.existsSync(receipt))
    {
        let session: unknown = null;
        try { session = JSON.parse(fsx.readFileSync(receipt, 'utf8')).session; }
        catch { /* unreadable: not this session's */ }
        if (session !== ctx.sid) throw new Refusal(`--out ${ctx.out} holds the bundle of another session (${session || `unreadable ${RECEIPT_FILE}`})`);
    }
}
