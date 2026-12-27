// The parked acts of a guard that parks under auto-run.
// A part of hook-prelude.mts.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HELD_MARKER_SUFFIX, PARKED_FILE_PREFIX, PARKED_FILE_SUFFIX, PARK_ACT_MAX, PARK_REASON_MAX, PARK_SHELL_TOOLS, PUSH_MARKER_SUFFIX, RUN_AT_RE, SEEN_ROWS_MAX, SEEN_SUFFIX,
    hookGlobal, isPlainObject, safeSession } from './hook-prelude-constants.mts';
import type { Env, Payload, ToolInput } from './hook-prelude-types.mts';
import { layout } from './hook-prelude-layout.mts';
import { classOf, nestedGuard, redactedHead, redactShapes, rootOfCall } from './hook-prelude-host.mts';
import { runMarkerFile } from './hook-prelude-flow.mts';

// The act a block stands for, as the user can run or approve it: the command of a shell tool, else '<tool> <its path, or a
// Glob's pattern>', with credential values masked and line breaks joined into spaces, cut to 300 characters. A closing line names it by
// its first 80.
export function actOf(input?: Payload | null): string
{
    try
    {
        const tool = input && typeof input.tool_name === 'string' ? input.tool_name : '';
        const given: ToolInput = input && input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
        const target = [given.file_path, given.notebook_path, given.path, given.pattern].find((value) => typeof value === 'string' && value) || '';
        const act = PARK_SHELL_TOOLS.has(tool) && typeof given.command === 'string' ? given.command : `${tool} ${target}`.trim();
        return redactedHead(act).replace(/\s*[\r\n]+\s*/g, ' ').slice(0, PARK_ACT_MAX);
    }
    catch { return ''; }
}
// The run a block belongs to: the run marker's `at:` value, else 'session:<session id>' where no marker exists.
export function runIdOf(input?: Payload | null, env: Env = process.env): string
{
    const sid = input && input.session_id ? String(input.session_id) : '';
    try
    {
        const marker = runMarkerFile(rootOfCall(input, env), sid, env);
        const at = marker ? (RUN_AT_RE.exec(fs.readFileSync(marker, 'utf8')) || [])[1] : '';
        if (at) return at;
    }
    catch { /* no marker: the session names the run */ }
    return `session:${sid || 'nosession'}`;
}
// The session's parked list, beside the run marker; null where no root, no session or no layout names one.
export function parkedFile(input?: Payload | null, env: Env = process.env): string | null
{
    const sid = input && input.session_id ? input.session_id : '';
    const root = rootOfCall(input, env);
    if (!layout || !root || !sid) return null;
    return layout.statePath(root, 'sessions', `${PARKED_FILE_PREFIX}${safeSession(sid)}${PARKED_FILE_SUFFIX}`, env);
}
// True where the list ends in a fragment with no line break (a parallel write cut short): the next row starts on a line of its own.
function tornTail(file: string): boolean
{
    try
    {
        const size = fs.statSync(file).size;
        if (!size) return false;
        const fd = fs.openSync(file, 'r');
        try { const last = Buffer.alloc(1); fs.readSync(fd, last, 0, 1, size - 1); return last[0] !== 0x0a; }
        finally { fs.closeSync(fd); }
    }
    catch { return false; }
}
// What names one call: its tool and the whole unmasked command or path, hashed. A call that names neither, as a
// Glob by its pattern, is named by its whole input; null where that is empty.
function actKey(input: Payload): string | null
{
    const given: ToolInput = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
    const named = [given.command, given.file_path, given.notebook_path, given.path].find((value) => typeof value === 'string' && value);
    const text = named || (Object.keys(given).length ? JSON.stringify(Object.entries(given).sort()) : '');
    return text ? crypto.createHash('sha256').update(JSON.stringify([String(input.tool_name || ''), text])).digest('hex') : null;
}
// Adds the call to the session's seen list and keeps its newest SEEN_ROWS_MAX rows. A list that takes no row only loses
// the later prompt: the act parks again.
function noteSeen(input: Payload, file: string): void
{
    const key = actKey(input);
    if (!key) return;
    const seen = file + SEEN_SUFFIX;
    try
    {
        fs.appendFileSync(seen, `${tornTail(seen) ? '\n' : ''}${JSON.stringify({ ts: new Date().toISOString(), key })}\n`);
        const rows = fs.readFileSync(seen, 'utf8').split('\n').filter(Boolean);
        if (rows.length > SEEN_ROWS_MAX) fs.writeFileSync(seen, `${rows.slice(-SEEN_ROWS_MAX).join('\n')}\n`);
    }
    catch { /* no seen list: this act parks again */ }
}
// When the same call was last parked in this session, 0 where it never was or nothing can say.
export function parkedAt(input: Payload, env: Env): number
{
    try
    {
        const file = parkedFile(input, env);
        const key = actKey(input);
        if (!file || !key) return 0;
        return fs.readFileSync(file + SEEN_SUFFIX, 'utf8').split('\n').reduce((newest, line) =>
        {
            try { const row = JSON.parse(line); return isPlainObject(row) && row.key === key ? Math.max(newest, Date.parse(String(row.ts)) || 0) : newest; }
            catch { return newest; }
        }, 0);
    }
    catch { return 0; }
}
// Whether the same call was parked in this session before `beforeMs`; false where nothing can say. The newest park counts: an act
// parked again after the user's word parks.
export function parkedBefore(input: Payload, env: Env, beforeMs: number): boolean
{
    const at = parkedAt(input, env);
    return at > 0 && at < beforeMs;
}
// Writes one row for a parked act, with one append of one line, and says whether this call is the main session's first park
// of the run (an exclusive create of the '.push' marker, so two parallel parks cannot both win; a seat never tries). It throws
// where no list can be named or written: the caller then denies with today's text.
export function parkAct(input: Payload, { guard, cls, reason }: { guard?: string | undefined; cls?: unknown; reason?: unknown }, env: Env = process.env): { first: boolean; act: string }
{
    if (nestedGuard(env)) return { first: false, act: actOf(input) };
    const file = parkedFile(input, env);
    if (!file) throw new Error('no parked list for this call');
    const act = actOf(input);
    // A dispatcher that runs several guards for one call sets `global.PARK_ONCE`: the call's act is listed once, whichever guard parks it first.
    const once = hookGlobal.PARK_ONCE instanceof Set ? hookGlobal.PARK_ONCE : null;
    const onceKey = `${input.session_id || ''}|${input.agent_id || ''}|${input.tool_use_id || ''}|${act}`;
    if (once && once.has(onceKey)) return { first: false, act };
    if (once) once.add(onceKey);
    const row = {
        ts: new Date().toISOString(), run: runIdOf(input, env), guard: guard || '', cls: classOf(cls), tool: String(input.tool_name || ''),
        act, reason: redactShapes(String(reason || '').split(/\r?\n/)[0]).slice(0, PARK_REASON_MAX), tool_use_id: String(input.tool_use_id || ''), agent: String(input.agent_id || ''),
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${tornTail(file) ? '\n' : ''}${JSON.stringify(row)}\n`);
    noteSeen(input, file);
    if (input.agent_id) return { first: false, act };
    try { fs.closeSync(fs.openSync(file + PUSH_MARKER_SUFFIX, 'wx')); return { first: true, act }; }
    catch { return { first: false, act }; }
}
// The rows of the session's parked list; a line that does not parse is skipped, and a missing, unreadable or directory
// list is empty.
export function parkedRows(input?: Payload | null, env: Env = process.env): Payload[]
{
    try
    {
        const file = parkedFile(input, env);
        if (!file) return [];
        const rows: Payload[] = [];
        for (const line of fs.readFileSync(file, 'utf8').split('\n'))
        {
            try { const row = JSON.parse(line); if (isPlainObject(row)) rows.push(row); } catch { /* a torn or blank line */ }
        }
        return rows;
    }
    catch { return []; }
}
// The mark a Stop hold leaves when it asked for the list: the held pass reads it, then clears the list; null where no list can be named.
export function parkedHeldFile(input?: Payload | null, env: Env = process.env): string | null
{
    const file = parkedFile(input, env);
    return file ? file + HELD_MARKER_SUFFIX : null;
}
// Removes the session's parked list, its push marker and its hold mark. Each removal stands alone; a missing file is no error.
// With `untilMs` it removes only the rows written at or before that time (a line that does not parse goes too); where later rows
// are left, the list, the push marker (the run's push line is said) stay and only the hold mark goes.
export function clearParked(input?: Payload | null, env: Env = process.env, untilMs?: number): void
{
    const file = parkedFile(input, env);
    if (!file) return;
    if (untilMs !== undefined && Number.isFinite(untilMs))
    {
        try
        {
            const later: string[] = [];
            for (const line of fs.readFileSync(file, 'utf8').split('\n'))
            {
                try { const row = JSON.parse(line); if (isPlainObject(row) && !(Date.parse(String(row.ts)) <= untilMs)) later.push(line); } catch { /* a torn or blank line */ }
            }
            if (later.length)
            {
                fs.writeFileSync(file, `${later.join('\n')}\n`);
                try { fs.unlinkSync(file + HELD_MARKER_SUFFIX); } catch { /* none */ }
                return;
            }
        }
        catch { /* an unreadable list is removed below */ }
    }
    for (const name of [file, file + PUSH_MARKER_SUFFIX, file + HELD_MARKER_SUFFIX]) try { fs.unlinkSync(name); } catch { /* none, or not a file */ }
}
