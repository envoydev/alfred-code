#!/usr/bin/env node
// bundle-gate.js - the usage audit's per-bundle gate: run once after EACH bundle closes, it says whether the batch
// runs the next bundle or closes here, and (with --summary) rewrites SUMMARY.md's bundle list from the bundles on disk.
//
//   node <snapshot>/stack/skills/capture-usage-report/scripts/bundle-gate.js --done <n> [--summary <usage-report dir>] [--bundles <rel>=<dir>]...
//       [--transcript <file>]
//
// The batch closes at 12 bundles, the bound, OR at the first bundle boundary whose context is past this install's
// fresh-session trigger, or would be after one more bundle at this run's largest growth between boundaries (its own
// earlier readings in the transcript, `largestGrowth`). The trigger and the context come from the stack's own fresh-session engine
// (`stack/hooks/fresh-session.mts` beside this snapshot), so the gate reads what the Stop offer reads: the same window
// table, the same per-tier variables, the same `ctx > trigger`. The live transcript is `--transcript`, else the file
// named by CLAUDE_CODE_SESSION_ID (set in every tool shell) under the account's projects folder.
// Why: a 12-bundle single-turn run on a 1M window crossed the 400k trigger after bundle 4 and ran on to 719.5k - no
// Stop and no compaction came to offer a fresh session, and 48.15M of its 68.6M cache-read sat at or above 400k
// (audit 2026-10-11, session ae38c08f).
//
// --summary: the block between the bundle-gate markers in <dir>/SUMMARY.md is replaced with one row per bundle folder
// that holds a report-usage.md - session, start date (the Environment 'Session window' row), headline verdict (the
// Verdict table's 'worked as intended' cells) and bundle path; a report still carrying FILL IN reads 'in progress'.
// Everything outside the markers is the run's own and is kept; a file with no block gets it appended, and a missing
// file is created holding the block alone. A row per bundle is a mechanism, where 'rewrite it after each bundle' was a reminder the same run
// skipped for 7 bundles (audit 2026-10-11, session ae38c08f).
// --bundles <rel>=<dir> (repeatable, W2): a run at a workspace root reads each project's own usage-report folder - the rows
// come from those folders alone, each with a leading project cell, its bundle path written from the SUMMARY's folder.
//
// Prints one BUNDLE-GATE line (and a SUMMARY line with --summary); exit 0, or 2 on a usage error. Node built-ins only.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./bundle-gate.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

export const BOUND = 12;
export const BEGIN = '<!-- bundle-gate:bundles begin - rewritten by bundle-gate.js after each bundle; edit outside this block -->';
export const END = '<!-- bundle-gate:bundles end -->';
const USAGE = 'usage: bundle-gate.js --done <bundles closed this run> [--summary <usage-report dir>] [--bundles <rel>=<dir>]... [--transcript <session.jsonl>]';

interface Bundle { rel: string; dir: string }
interface GateArgs { bundles: Bundle[]; done?: string | undefined; summary?: string | undefined; transcript?: string | undefined }

function args(argv: string[]): GateArgs | null
{
    const out: GateArgs = { bundles: [] };
    for (let i = 0; i < argv.length; i++)
    {
        const k = argv[i];
        if (k === '--done' || k === '--summary' || k === '--transcript')
        {
            if (i + 1 >= argv.length) return null;
            out[k.slice(2) as 'done' | 'summary' | 'transcript'] = argv[++i];
        }
        else if (k === '--bundles')
        {
            const v = i + 1 < argv.length ? argv[++i] ?? '' : '';
            const at = v.indexOf('=');
            if (at <= 0 || at === v.length - 1) return null;
            out.bundles.push({ rel: v.slice(0, at), dir: path.resolve(v.slice(at + 1)) });
        }
        else return null;
    }
    return out;
}

const n = (x: number): string => Number(x).toLocaleString('en-US');

// The live session's transcript: the named file, else CLAUDE_CODE_SESSION_ID's file under any project folder.
export function liveTranscript(named: string | undefined): string | null
{
    if (named) return fs.existsSync(named) ? named : null;
    const sid = process.env.CLAUDE_CODE_SESSION_ID;
    if (!sid || !/^[A-Za-z0-9-]+$/.test(sid)) return null;
    const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir() || '', '.claude'), 'projects');
    let best: { f: string; at: number } | null = null;
    let dirs: fs.Dirent[] = [];
    try { dirs = fs.readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return null; }
    for (const d of dirs)
    {
        const f = path.join(projects, d.name, `${sid}.jsonl`);
        let st: fs.Stats;
        try { st = fs.statSync(f); } catch { continue; }
        if (!best || st.mtimeMs > best.at) best = { f, at: st.mtimeMs };
    }
    return best ? best.f : null;
}

// The largest context growth between two bundle boundaries this run: this gate's own earlier `next` readings in the
// transcript (its tool results), then the context now. Why: the gate admitted a bundle 1,688 under the trigger after
// two bundles had grown the context 26.7k and 15.0k, and that bundle ended 15.1k past it (audit 2026-10-20 C40,
// 4d71a1b3). Authors in seats shrank the main session's growth per bundle (a dispatch, a one-line return, this call,
// the spot check) but not to zero, so a margin under one bundle's growth still overshoots. Only the newest 16MB is read,
// a drop (a compaction) is no growth, and an unreadable transcript projects nothing.
const READING_RE = /BUNDLE-GATE: next - context ([\d,]+) of the fresh-session trigger/g;
function largestGrowth(transcript: string, ctx: number): number
{
    let text = '';
    try
    {
        const fd = fs.openSync(transcript, 'r');
        try
        {
            const size = fs.fstatSync(fd).size;
            const len = Math.min(size, 16 * 1024 * 1024);
            const buf = Buffer.alloc(len);
            fs.readSync(fd, buf, 0, len, size - len);
            text = buf.toString('utf8');
        }
        finally { fs.closeSync(fd); }
    }
    catch { return 0; }
    const readings = [...text.matchAll(READING_RE)].map((m) => Number((m[1] ?? '').replace(/,/g, ''))).concat(ctx);
    let max = 0;
    for (let i = 1; i < readings.length; i++) max = Math.max(max, (readings[i] ?? 0) - (readings[i - 1] ?? 0));
    return max;
}

export function gateLine(done: number, transcript: string | null): string
{
    const tail = `${done} of ${BOUND} bundles done`;
    if (done >= BOUND) return `BUNDLE-GATE: CLOSE - ${done} of ${BOUND} bundles, the batch bound - close the run: name every session left and the invocation that resumes it`;
    const boundOnly = (why: string): string => `BUNDLE-GATE: next - ${why}, so only the ${BOUND}-bundle bound applies; ${tail}`;
    if (!transcript) return boundOnly("this session's transcript was not found (no --transcript, no CLAUDE_CODE_SESSION_ID match)");
    let engine: typeof import('../../../hooks/fresh-session.mts');
    try { engine = require(path.join(import.meta.dirname, '..', '..', '..', 'hooks', 'fresh-session.mts')) as typeof import('../../../hooks/fresh-session.mts'); }
    catch { return boundOnly('the fresh-session engine was not found (run this script from the snapshot)'); }
    engine.use({ transcript_path: transcript, cwd: process.cwd() });
    const at = engine.ctxThreshold();
    if (at === null) return `BUNDLE-GATE: next - the fresh-session trigger is off in this install; ${tail}`;
    const ctx = engine.contextNow();
    if (!ctx) return boundOnly('context unknown (no usage row since the last compaction)');
    if (ctx > at) return `BUNDLE-GATE: CLOSE - context ${n(ctx)} is past the fresh-session trigger ${n(at)} (${done} bundle(s) done) - close the run here: name every session left and the invocation that resumes it from a fresh session`;
    const grow = largestGrowth(transcript, ctx);
    if (grow > 0 && ctx + grow > at) return `BUNDLE-GATE: CLOSE - context ${n(ctx)} plus this run's largest growth between bundles, ${n(grow)}, passes the fresh-session trigger ${n(at)} (${done} bundle(s) done) - the next bundle would end past it: close the run here, name every session left and the invocation that resumes it from a fresh session`;
    return `BUNDLE-GATE: next - context ${n(ctx)} of the fresh-session trigger ${n(at)}; ${tail}`;
}

// ---- --summary: the bundle list -----------------------------------------------------------------------------------
const cell = (s: unknown): string => String(s).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
// The table rows of one `## <heading>` section, as arrays of cells (header and separator dropped).
function sectionRows(lines: string[], heading: RegExp): string[][]
{
    const at = lines.findIndex((l) => heading.test(l));
    if (at < 0) return [];
    const rows: string[][] = [];
    for (let i = at + 1; i < lines.length && !/^#{1,2}\s/.test(lines[i] ?? ''); i++)
    {
        const line = lines[i] ?? '';
        if (!/^\s*\|/.test(line)) continue;
        const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
        rows.push(cells);
    }
    return rows.slice(1);   // the first row is the header
}
// `dir` holds the bundle; `root` is the SUMMARY's folder; `rel` the project, given only with --bundles.
interface BundleRow { sid: string; date: string; open: boolean; rel: string; line: string }
function bundleRow(root: string, sid: string, dir: string = root, rel: string | undefined = undefined): BundleRow
{
    const text = fs.readFileSync(path.join(dir, sid, 'report-usage.md'), 'utf8');
    const lines = text.split(/\r?\n/);
    const windowRow = lines.find((l) => /^\|\s*Session window\s*\|/.test(l)) || '';
    const date = (windowRow.match(/\|\s*Session window\s*\|\s*(\d{4}-\d{2}-\d{2})/) || [])[1] || '?';
    const open = /FILL IN/.test(text);
    let verdict: string;
    if (open) verdict = 'in progress - FILL IN sections left';
    else
    {
        const rows = sectionRows(lines, /^##\s+Verdict\b/).filter((r) => r.length >= 2 && r[1]);
        verdict = !rows.length ? 'no verdict table'
            : rows.length === 1 ? rows[0]?.[1] ?? ''
                : rows.map((r) => `${r[0]}: ${r[1]}`).join('; ');
    }
    const where = cell(path.relative(root, path.join(dir, sid, 'report-usage.md')).split(path.sep).join('/'));
    const lead = rel === undefined ? '' : ` ${cell(rel)} |`;
    return { sid, date, open, rel: rel || '', line: `|${lead} \`${cell(sid)}\` | ${date} | ${cell(verdict)} | \`${where}\` |` };
}
const bundlesIn = (dir: string): string[] =>
{
    const holds = (d: fs.Dirent): boolean => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'report-usage.md'));
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter(holds).map((d) => d.name); }
    catch { return []; }
};
// `bundles`: [{ rel, dir }] from --bundles; none lists the SUMMARY's own folder as before. With some, the SUMMARY's own
// folder is listed as `.` too unless one of them names it - a run that passes only the other projects keeps its own rows.
export function writeSummary(root: string, bundles: Bundle[] = []): string
{
    try { if (!fs.statSync(root).isDirectory()) throw new Error('not a folder'); }
    catch { return `SUMMARY: not written - ${root} is not a folder`; }
    const many = bundles.length > 0;
    const real = (d: string): string => { try { return fs.realpathSync.native(d); } catch { return path.resolve(d); } };
    if (many && !bundles.some((b) => real(b.dir) === real(root))) bundles = [{ rel: '.', dir: root }, ...bundles];
    const cmp = (x: string, y: string): number => (x === y ? 0 : x < y ? -1 : 1);
    const listed = many ? bundles.flatMap((b) => bundlesIn(b.dir).map((s) => bundleRow(root, s, b.dir, b.rel)))
        : bundlesIn(root).map((s) => bundleRow(root, s));
    const rows = listed
        .sort((a, b) => (a.date === b.date ? cmp(a.sid, b.sid) || cmp(a.rel, b.rel) : a.date === '?' ? 1 : b.date === '?' ? -1 : cmp(a.date, b.date)));
    const file = path.join(root, 'SUMMARY.md');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = '# Usage audit - SUMMARY\n'; }
    const eol = /\r\n/.test(text) ? '\r\n' : '\n';
    const head = many ? ['| project | session | start | verdict | bundle |', '|---|---|---|---|---|']
        : ['| session | start | verdict | bundle |', '|---|---|---|---|'];
    const block = [BEGIN, '## Bundles', '', ...head, ...rows.map((r) => r.line), END].join(eol);
    const b = text.indexOf(BEGIN);
    const e = b < 0 ? -1 : text.indexOf(END, b);
    const next = b >= 0 && e >= 0 ? text.slice(0, b) + block + text.slice(e + END.length)
        : text.replace(/(\r?\n)*$/, '') + eol + eol + block + eol;
    if (next !== text)
    {
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, next);
        fs.renameSync(tmp, file);
    }
    const open = rows.filter((r) => r.open).length;
    return `SUMMARY: ${file} - ${rows.length - open} finished bundle(s), ${open} in progress`;
}

function main(): number
{
    const a = args(process.argv.slice(2));
    if (!a || a.done === undefined || !/^\d+$/.test(a.done)) { process.stderr.write(USAGE + '\n'); return 2; }
    const out = [gateLine(parseInt(a.done, 10), liveTranscript(a.transcript))];
    if (a.summary !== undefined) out.push(writeSummary(path.resolve(a.summary), a.bundles));
    process.stdout.write(out.join('\n') + '\n');
    return 0;
}

if (IS_MAIN) process.exitCode = main();
