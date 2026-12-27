// bundle-gate-effects.mts - what bundle-gate-command.mts touches outside: the live transcript, the fresh-session engine, the bundle folders and SUMMARY.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { BundleFolder, BundleRow, ContextReading } from './bundle-gate-types.mts';
import { REPORT_FILE, SESSION_ID, SUMMARY_FILE, SUMMARY_TITLE, TRANSCRIPT_TAIL_BYTES } from './bundle-gate-constants.mts';
import { largestGrowth } from './bundle-gate-line.mts';
import { bundleRow, byStart, withBundleList } from './bundle-gate-summary.mts';

const require = createRequire(import.meta.url);

// The live session's transcript: the named file, else CLAUDE_CODE_SESSION_ID's newest file under any project folder.
function liveTranscript(named: string | undefined): string | null
{
    if (named) return fs.existsSync(named) ? named : null;
    const sid = process.env.CLAUDE_CODE_SESSION_ID;
    if (!sid || !SESSION_ID.test(sid)) return null;
    const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir() || '', '.claude'), 'projects');
    let dirs: fs.Dirent[];
    try { dirs = fs.readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return null; }
    let newest: { file: string; at: number } | null = null;
    for (const d of dirs)
    {
        const file = path.join(projects, d.name, `${sid}.jsonl`);
        let at: number;
        try { at = fs.statSync(file).mtimeMs; } catch { continue; /* not this project's session */ }
        if (!newest || at > newest.at) newest = { file, at };
    }
    return newest ? newest.file : null;
}

// The newest TRANSCRIPT_TAIL_BYTES of the transcript; '' where it cannot be read, which projects no growth.
function transcriptTail(transcript: string): string
{
    try
    {
        const fd = fs.openSync(transcript, 'r');
        try
        {
            const size = fs.fstatSync(fd).size;
            const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
            const buffer = Buffer.alloc(length);
            fs.readSync(fd, buffer, 0, length, size - length);
            return buffer.toString('utf8');
        }
        finally { fs.closeSync(fd); }
    }
    catch { return ''; }
}

export function contextReading(named: string | undefined): ContextReading
{
    const transcript = liveTranscript(named);
    if (!transcript) return { state: 'unread', why: "this session's transcript was not found (no --transcript, no CLAUDE_CODE_SESSION_ID match)" };
    let engine: typeof import('../../../hooks/fresh-session.mts');
    try { engine = require(path.join(import.meta.dirname, '..', '..', '..', 'hooks', 'fresh-session.mts')) as typeof import('../../../hooks/fresh-session.mts'); }
    catch { return { state: 'unread', why: 'the fresh-session engine was not found (run this script from the snapshot)' }; }
    engine.use({ transcript_path: transcript, cwd: process.cwd() });
    const trigger = engine.ctxThreshold();
    if (trigger === null) return { state: 'off' };
    const context = engine.contextNow();
    if (!context) return { state: 'unread', why: 'context unknown (no usage row since the last compaction)' };
    return { state: 'read', trigger, context, growth: context > trigger ? 0 : largestGrowth(transcriptTail(transcript), context) };
}

function rowsIn(root: string, dir: string, rel?: string): BundleRow[]
{
    let sids: string[];
    try { sids = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, REPORT_FILE))).map((d) => d.name); }
    catch { return []; }
    return sids.map((sid) =>
    {
        const file = path.join(dir, sid, REPORT_FILE);
        return bundleRow({ sid, text: fs.readFileSync(file, 'utf8'), where: path.relative(root, file).split(path.sep).join('/'), rel });
    });
}

const isFolder = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
const realOf = (dir: string): string => { try { return fs.realpathSync.native(dir); } catch { return path.resolve(dir); } };

// SUMMARY.md's bundle list written from the bundles on disk, and the line that says so. `named` holds the --bundles folders;
// none lists the SUMMARY's own folder. With some, that folder is listed as `.` too unless one of them names it - a run
// that passes only the other projects keeps its own rows.
export function writeSummary(summaryDir: string, named: BundleFolder[]): string
{
    const root = path.resolve(summaryDir);
    if (!isFolder(root)) return `SUMMARY: not written - ${root} is not a folder`;
    const file = path.join(root, SUMMARY_FILE);
    let text = SUMMARY_TITLE;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e)
    {
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT') return `SUMMARY: not written - ${file} cannot be read (${code ?? 'error'}), and what the run wrote in it stays`;
    }
    const folders = named.map(({ rel, dir }) => ({ rel, dir: path.resolve(dir) }));
    if (folders.length && !folders.some(({ dir }) => realOf(dir) === realOf(root))) folders.unshift({ rel: '.', dir: root });
    const rows = (folders.length ? folders.flatMap(({ rel, dir }) => rowsIn(root, dir, rel)) : rowsIn(root, root)).sort(byStart);
    const next = withBundleList(text, rows, folders.length > 0);
    if (next !== text)
    {
        const tmp = `${file}.${process.pid}.tmp`;
        try
        {
            fs.writeFileSync(tmp, next);
            fs.renameSync(tmp, file);
        }
        catch (e)
        {
            fs.rmSync(tmp, { force: true });
            return `SUMMARY: not written - ${file} cannot be replaced (${(e as NodeJS.ErrnoException).code ?? 'error'})`;
        }
    }
    const open = rows.filter((row) => row.open).length;
    return `SUMMARY: ${file} - ${rows.length - open} finished bundle(s), ${open} in progress`;
}

export const printLines = (lines: string[]): void => { process.stdout.write(`${lines.join('\n')}\n`); };
export const printError = (line: string): void => { process.stderr.write(`${line}\n`); };
