// mode-queue-record.mts - MODE-QUEUED-<session>.json, the typed time of each mode in one session: read, and saved without
// losing what another process of the session saved meanwhile.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { AHEAD_MS } from './mode-queue-constants.mts';
import type { ModeName, QueueRecord } from './mode-types.mts';
const require = createRequire(import.meta.url);

// The path helper, required on use: it throws where it cannot load, and the caller's prompt goes on without the switch.
export const paths = (): typeof import('./layout.mts') => require('./layout.mts') as typeof import('./layout.mts');
export const queueFile = (root: string, session: string): string => paths().statePath(root, 'sessions', `MODE-QUEUED-${session.replace(/[^\w.-]/g, '_')}.json`);
export const emptyRecord = (): QueueRecord => ({ offset: 0, typed: {}, words: {}, said: {} });
// A time more than a minute past now is no time: a clock set back or a broken record must not hold every later word.
export const sane = (time: number): boolean => time <= Date.now() + AHEAD_MS;

const tableOf = (value: unknown, type: 'number' | 'string'): boolean =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.values(value as object).every((one) => typeof one === type);
const timesOf = (table: Partial<Record<ModeName, number>>): Partial<Record<ModeName, number>> => Object.fromEntries(Object.entries(table).filter(([, time]) => sane(time as number)));

// All zero where the file is absent or malformed.
export function readQueue(root: string, session: string): QueueRecord
{
    try
    {
        const data = JSON.parse(fs.readFileSync(queueFile(root, session), 'utf8')) as QueueRecord;
        const whole = Number.isFinite(data.offset) && tableOf(data.typed, 'number') && tableOf(data.words, 'string') && tableOf(data.said, 'number');
        if (!whole) return emptyRecord();
        const shut = tableOf(data.shut, 'number') ? timesOf(data.shut!) : {};
        return { offset: data.offset, typed: timesOf(data.typed), words: data.words, said: timesOf(data.said), ...(Object.keys(shut).length ? { shut } : {}) };
    }
    catch { return emptyRecord(); }
}
// Each time keeps the newer of the file's and this process's, the words going with the typed time.
export function saveQueue(root: string, session: string, record: QueueRecord): void
{
    const now = readQueue(root, session);
    record.offset = Math.max(record.offset, now.offset);
    for (const [name, time] of Object.entries(now.typed) as [ModeName, number][])
        if (time > (record.typed[name] ?? 0)) { record.typed[name] = time; record.words[name] = now.words[name] ?? ''; }
    for (const [name, time] of Object.entries(now.shut ?? {}) as [ModeName, number][])
        if (time > (record.shut?.[name] ?? 0)) record.shut = { ...record.shut, [name]: time };
    for (const [name, time] of Object.entries(now.said) as [ModeName, number][])
        if (time > (record.said[name] ?? 0)) record.said[name] = time;
    const file = queueFile(root, session);
    const tmp = `${file}.${process.pid}.tmp`;
    try { fs.mkdirSync(path.dirname(file), { recursive: true });fs.writeFileSync(tmp, JSON.stringify(record)); fs.renameSync(tmp, file); }
    catch { try { fs.unlinkSync(tmp); } catch { /* none made */ } }
}
