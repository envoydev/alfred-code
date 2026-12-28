// What a status file is: an empty one, its times, the check of every field and the order of its keys. Pure.
import { APPROVAL_MODES, KEYS, LISTS, OPTIONAL_TASK_KEYS, SCHEMA, STATUSES, TASK_ID, TASK_KEYS, TIME_RE } from './plan-status-constants.mts';
import type { ApprovalMode, Status } from './plan-status-model.mts';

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

export const isApprovalMode = (v: unknown): v is ApprovalMode => APPROVAL_MODES.some((m) => m === v);
export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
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
                else if (k === 'status') need(STATUSES.some((s) => s === v), field, `not one of ${STATUSES.join(', ')}`);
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

// What a verb says of a file that is not one.
export const notSchema = (detail: string): string => `status.json is not a schema 1 status file: ${detail} - the user's to repair (the docs hook refuses a model's edit): ask them to fix the file, or to delete it and run sync (it rebuilds the tasks at todo)`;

// Known keys in file order, then any the engine does not know (R10).
export function ordered<T extends Record<string, unknown>>(obj: T, keys: string[]): T
{
    const out: Record<string, unknown> = {};
    for (const k of keys) if (k in obj) out[k] = obj[k];
    for (const k of Object.keys(obj)) if (!(k in out)) out[k] = obj[k];
    return out as T;
}
export const inFileOrder = (status: Status): Status => ordered({ ...status, tasks: status.tasks.map((t) => ordered(t, TASK_KEYS)) }, KEYS);
// Whether two statuses say the same but for one key.
export const sameBut = (a: Status, b: Status, skip: string): boolean => JSON.stringify({ ...a, [skip]: null }) === JSON.stringify({ ...b, [skip]: null });
