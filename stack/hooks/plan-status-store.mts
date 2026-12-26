// The plan-status engine's effects: the plan folder and its document, status.json, the lock and the project root - every call the
// engine makes on the file system, but for the wip route's (plan-status-wip-store.mts). The rules of a status file are
// plan-status-shape.mts's.
import fs from 'node:fs';
import path from 'node:path';
import * as layout from './layout.mts';
import { Refusal, codeOf } from './plan-status-call.mts';
import {
    DOCUMENT_EXTENSION_RE, EXIT_WRITE_FAILED, HELD_CODES, LOCK_RETRY_MS, LOCK_STALE_MS, LOCK_WAIT_MS, MAX_BYTES, RENAME_RETRIES, RENAME_RETRY_MS, RETRY_CODES, STATUS_FILE, TEMP_STALE_MS,
} from './plan-status-constants.mts';
import type { DocumentRead, ReadResult, Resolved, Status } from './plan-status-model.mts';
import { relOf } from './plan-status-plan.mts';
import { validate } from './plan-status-shape.mts';

export const rootOf = (cwd: string, env: NodeJS.ProcessEnv): string => env.CLAUDE_PROJECT_DIR || layout.projectRootOf(cwd).project;
export const statusFileOf = (dir: string): string => path.join(dir, STATUS_FILE);
export const exists = (file: string): boolean => fs.existsSync(file);
export const isFile = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };
export const modifiedAt = (file: string): number => fs.statSync(file).mtimeMs;
// A file's text, or null where it cannot be read.
export function textOf(file: string): string | null
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
}

// A plan ref - a bare id, the folder, its Markdown, either slash - to the plan folder. The folder need not exist.
export function resolvePlan(ref: unknown, { cwd = process.cwd(), env = process.env }: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Resolved
{
    const text = String(ref || '').replace(/\\/g, '/');
    if (!text) return { ok: false, why: 'no --plan given' };
    const root = rootOf(cwd, env);
    let id: string;
    let dir: string;
    if (!text.includes('/'))
    {
        if (DOCUMENT_EXTENSION_RE.test(text)) return { ok: false, why: 'a plan id carries no .md' };
        if (!layout.planFolderId(text)) return { ok: false, why: `'${text}' is not a plan id` };
        id = text;
        dir = path.join(layout.planDirs(root, env)[0] ?? '', text);
    }
    else
    {
        const found = layout.planOf(path.resolve(cwd, text));
        if (!found) return { ok: false, why: 'not a plan folder - a plan is <plans>/<id>/ holding <id>.md' };
        if (found.shape === 'flat') return { ok: false, why: 'a flat plan has no status.json' };
        id = found.id;
        dir = found.dir;
    }
    // Review Focus 4: on a case-folding disk the id is the folder's name as the disk spells it.
    try
    {
        const names = fs.readdirSync(path.dirname(dir));
        if (!names.includes(id))
        {
            const listed = names.find((n) => n.toLowerCase() === id.toLowerCase());
            if (listed) { id = listed; dir = path.join(path.dirname(dir), listed); }
        }
    }
    catch { /* no parent yet: the folder need not exist */ }
    return { ok: true, id, dir, md: path.join(dir, `${id}.md`), rel: relOf(root, dir), root };
}

// <dir>/status.json, read and checked; never throws.
export function readStatus(dir: string): ReadResult
{
    const file = statusFileOf(dir);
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

// The plan document as the engine may rewrite it: a link, a missing file, a read-only one and one it cannot read are left alone.
export function readDocument(md: string): DocumentRead
{
    try
    {
        if (fs.lstatSync(md).isSymbolicLink()) return { ok: false, why: 'a symbolic link' };
    }
    catch (e)
    {
        const code = codeOf(e);
        return { ok: false, why: code === 'ENOENT' ? 'missing' : `cannot read (${code || e})` };
    }
    try { fs.accessSync(md, fs.constants.W_OK); }
    catch { return { ok: false, why: 'read-only' }; }
    try { return { ok: true, text: fs.readFileSync(md, 'utf8') }; }
    catch (e) { return { ok: false, why: `cannot read (${codeOf(e) || e})` }; }
}

const sleep = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
export const removeQuiet = (file: string): void => { try { fs.rmSync(file, { force: true }); } catch { /* gone or held */ } };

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

// The lock at `lock`, taken by an exclusive create; `where` names the folder in the refusal for a write that cannot be made there.
// One writer at a time: plan-status.js passes its `status.json.lock`, plan-time.js its plan file's lock.
export function takeLock(lock: string, where: string = path.dirname(lock)): string
{
    const start = Date.now();
    let denied = 0;
    for (;;)
    {
        try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return lock; }
        catch (e)
        {
            const code = codeOf(e);
            if (!HELD_CODES.has(code)) throw new Refusal(EXIT_WRITE_FAILED, `cannot write in ${where}: ${code || e}`);
            let age: number | null = null;
            try { age = Date.now() - fs.statSync(lock).mtimeMs; }
            catch
            {
                // No lock on disk: EEXIST means it was just let go, so the create runs again; EPERM or EBUSY twice
                // with no lock is the folder refusing the write (a deny-write ACL, an immutable folder) - exit 4.
                if (code !== 'EEXIST' && ++denied >= 2) throw new Refusal(EXIT_WRITE_FAILED, `cannot write in ${where}: ${code}`);
            }
            if (age !== null && age > LOCK_STALE_MS)
            {
                removeQuiet(lock);
                if (!fs.existsSync(lock)) continue;   // one that cannot go is waited on, then refused
            }
            if (Date.now() - start >= LOCK_WAIT_MS) throw new Refusal(EXIT_WRITE_FAILED, `${path.basename(lock)} is held - run the call again`);
            if (age !== null || code !== 'EEXIST') sleep(LOCK_RETRY_MS);
        }
    }
}
