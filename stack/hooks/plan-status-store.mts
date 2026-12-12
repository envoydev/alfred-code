import fs from 'node:fs';
import path from 'node:path';
import { KEYS, LISTS, MAX_BYTES, OPTIONAL_TASK_KEYS, RENAME_RETRIES, RENAME_RETRY_MS, SCHEMA, STATUSES, TASK_ID, TASK_KEYS, TEMP_STALE_MS, TIME_RE, isApprovalMode } from './plan-status-model.mts';
import type { ReadResult, Status } from './plan-status-model.mts';


// The code and the message of a thrown value of any kind.
export const codeOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined);
export const messageOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'message' in e ? e.message : undefined);

// UTC to the minute: YYYY-MM-DDTHH:MMZ.
export const stamp = (date = new Date()): string => `${date.toISOString().slice(0, 16)}Z`;

export function emptyStatus(title: string, at: string): Status
{
    return {
        schema: SCHEMA, title, updatedAt: at, approvedAt: null, completedAt: null, tasks: [], reopenedAt: null,
        reopens: [], retiredIds: [], dropped: [], gate: null, approval: null, resume: { note: null, next: null, at },
        decisions: [], deviations: [], conformance: null, completion: null,
    };
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTime = (v: unknown): boolean => typeof v === 'string' && TIME_RE.test(v);
const strOrNull = (v: unknown): boolean => v === null || typeof v === 'string';

// Every problem as '<field> - <why>', in file order; empty when valid. Types only: no cap is checked, and a key this
// engine does not know is no problem (R10 - an older engine copy must not refuse a newer release's added key).
export function validate(status: unknown): string[]
{
    if (!isObject(status)) return ['status - not a JSON object'];
    const out: string[] = [];
    const need = (ok: boolean, field: string, why: string): void => { if (!ok) out.push(`${field} - ${why}`); };
    const time = (v: unknown, field: string): void => need(isTime(v), field, 'not a YYYY-MM-DDTHH:MMZ time');
    const timeOrNull = (v: unknown, field: string): void => need(v === null || isTime(v), field, 'not a YYYY-MM-DDTHH:MMZ time or null');
    const text = (v: unknown, field: string): void => need(strOrNull(v), field, 'not a string or null');
    // An object value whose keys are each checked; a missing key is one problem and its type is not checked.
    // An optional key may be missing (no problem); where present it is checked like any other.
    const shape = (v: unknown, field: string, keys: string[], check: (key: string, value: unknown, path: string) => void, optional: string[] = []): void =>
    {
        if (!isObject(v)) { out.push(`${field} - not an object`); return; }
        for (const k of keys)
        {
            if (k in v) check(k, v[k], `${field}.${k}`);
            else if (!optional.includes(k)) out.push(`${field}.${k} - missing`);
        }
    };
    const present = KEYS.filter((k) => { if (k in status) return true; out.push(`${k} - missing`); return false; });
    const has = new Set(present);
    if (has.has('schema')) need(status.schema === SCHEMA, 'schema', `not ${SCHEMA}`);
    if (has.has('title')) need(typeof status.title === 'string', 'title', 'not a string');
    if (has.has('updatedAt')) time(status.updatedAt, 'updatedAt');
    for (const k of ['approvedAt', 'completedAt', 'reopenedAt']) if (has.has(k)) timeOrNull(status[k], k);
    for (const k of LISTS) if (has.has(k)) need(Array.isArray(status[k]), k, 'not an array');
    const retired = new Set(Array.isArray(status.retiredIds) ? status.retiredIds : []);
    if (Array.isArray(status.retiredIds))
        status.retiredIds.forEach((id, i) => need(typeof id === 'string' && TASK_ID.test(id), `retiredIds[${i}]`, 'not a task id'));
    if (has.has('tasks'))
    {
        if (!Array.isArray(status.tasks)) out.push('tasks - not an array');
        else
        {
            const seen = new Set();
            status.tasks.forEach((t, i) => shape(t, `tasks[${i}]`, TASK_KEYS, (k, v, field) =>
            {
                if (k === 'id')
                {
                    if (typeof v !== 'string' || !TASK_ID.test(v)) out.push(`${field} - not a whole number above 0, as a string`);
                    else if (seen.has(v)) out.push(`${field} - '${v}' is used twice`);
                    else if (retired.has(v)) out.push(`${field} - '${v}' is a retired id`);
                    if (typeof v === 'string') seen.add(v);
                }
                else if (k === 'title') need(typeof v === 'string', field, 'not a string');
                else if (k === 'status') need(typeof v === 'string' && STATUSES.includes(v), field, `not one of ${STATUSES.join(', ')}`);
                else if (k === 'estimateMin') need(v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0), field, 'not a whole number of 0 or more, or null');
                else if (k === 'startedAt' || k === 'doneAt') timeOrNull(v, field);
                else if (k === 'waited') need(typeof v === 'boolean', field, 'not true or false');
                else text(v, field);
            }, OPTIONAL_TASK_KEYS));
        }
    }
    if (has.has('gate') && status.gate !== null)
        shape(status.gate, 'gate', ['at', 'verdict', 'block'], (k, v, field) => (k === 'at' ? time(v, field) : need(typeof v === 'string', field, 'not a string')));
    if (has.has('approval') && status.approval !== null)
        shape(status.approval, 'approval', ['mode', 'words'], (k, v, field) =>
            (k === 'mode' ? need(v === null || isApprovalMode(v), field, 'not session, agents, serial or null') : text(v, field)));
    if (has.has('resume'))
        shape(status.resume, 'resume', ['note', 'next', 'at'], (k, v, field) => (k === 'at' ? time(v, field) : text(v, field)));
    for (const k of ['reopens', 'dropped', 'decisions', 'deviations'])
        if (Array.isArray(status[k])) status[k].forEach((e, i) => shape(e, `${k}[${i}]`, ['at'], (_, v, field) => time(v, field)));
    if (has.has('conformance') && status.conformance !== null)
        shape(status.conformance, 'conformance', ['at', 'verdict', 'reviewer', 'skipped'], (k, v, field) =>
            (k === 'at' ? time(v, field) : k === 'verdict' ? need(typeof v === 'string', field, 'not a string') : text(v, field)));
    if (has.has('completion') && status.completion !== null)
        shape(status.completion, 'completion', ['suite', 'open'], (k, v, field) =>
            (k === 'suite' ? text(v, field) : need(Array.isArray(v) && v.every((id) => typeof id === 'string'), field, 'not a list of task ids')));
    return out;
}

// <dir>/status.json, read and checked; never throws.
export function readStatus(dir: string): ReadResult
{
    const file = path.join(dir, 'status.json');
    let st;
    try { st = fs.statSync(file); }
    catch (e) { return codeOf(e) === 'ENOENT' ? { ok: false, why: 'absent', detail: 'no status.json' } : { ok: false, why: 'unreadable', detail: String(codeOf(e) || e) }; }
    if (!st.isFile()) return { ok: false, why: 'unreadable', detail: 'not a file' };
    if (st.size > MAX_BYTES) return { ok: false, why: 'unreadable', detail: 'over 1 MB' };
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) { return { ok: false, why: 'unreadable', detail: String(codeOf(e) || e) }; }
    if (!text) return { ok: false, why: 'unreadable', detail: 'empty' };
    let status: unknown;
    try { status = JSON.parse(text); }
    catch { return { ok: false, why: 'unreadable', detail: 'not JSON' }; }
    const problems = validate(status);
    if (problems.length) return { ok: false, why: 'shape', detail: problems[0] ?? '' };
    const read = status as Status;
    // A file an older engine wrote has no `waited`: it reads as false, and the next write adds the key.
    for (const t of read.tasks) t.waited ??= false;
    return { ok: true, status: read };
}

export const sleep = (ms: number): 'ok' | 'not-equal' | 'timed-out' => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const removeQuiet = (file: string): void => { try { fs.rmSync(file, { force: true }); } catch { /* gone or held */ } };
const RETRY_CODES = new Set<unknown>(['EPERM', 'EBUSY', 'EACCES']);

// The whole text to <file>.<pid>.tmp, then a rename over <file> (D8). A rename a scanner refuses is retried; a temp
// left by a crashed call over a minute ago is swept. No lock here - the verbs take it.
export function writeWhole(file: string, text: string, { rename = fs.renameSync }: { rename?: (from: string, to: string) => void } = {}): void
{
    const dir = path.dirname(file);
    const base = path.basename(file);
    const own = `${file}.${process.pid}.tmp`;
    const isTemp = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\d+\\.tmp$`);
    let names: string[] = [];
    try { names = fs.readdirSync(dir); }
    catch { /* the write below reports it */ }
    const now = Date.now();
    for (const name of names.filter((n) => isTemp.test(n)))
    {
        const full = path.join(dir, name);
        try { if (full === own || now - fs.statSync(full).mtimeMs > TEMP_STALE_MS) fs.rmSync(full, { force: true }); }
        catch { /* another call's, or gone */ }
    }
    fs.writeFileSync(own, text, { flag: 'wx' });
    for (let attempt = 0; ; attempt++)
    {
        try { rename(own, file); return; }
        catch (e)
        {
            if (attempt < RENAME_RETRIES && RETRY_CODES.has(codeOf(e))) { sleep(RENAME_RETRY_MS); continue; }
            removeQuiet(own);
            throw e;
        }
    }
}
