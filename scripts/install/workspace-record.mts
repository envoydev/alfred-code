// The workspace record: its mutators, the switch and the file, and the path helpers every part uses.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as dataRootMod from '../../stack/mcp/data-root.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as workspaceFile from '../../stack/hooks/workspace-file.mts';
import type { WorkspaceRecord, WorkspaceView, Role } from '../../stack/hooks/workspace-file.mts';
import { formatOf, stringifyLike } from './json-file.mts';
import { sleepMs, takeLock } from './file-lock.mts';
import * as stamp from './stamp-command.mts';
import type { Log, Env, Located, WorkspaceRead, WriteResult, WriteOptions, Mutate, Conversion } from './workspace-types.mts';

// Call-time requires, as in workspace.mts (an import cycle).
const require = createRequire(import.meta.url);

const { PARENT_RE, JSON_NAME, LEGACY_NAME, LOCK_NAME, isChildPath, isIgnoreName, emptyRecord, readRecord, viewOf, renderRecord } = workspaceFile;

// ------------------------------------------------------------------ the mutators, on a record (workspace-file.mts emptyRecord's shape)

// A parent excludes a role: setting one clears the other. `none` is the 2.11 spelling of role standalone.
export function setParent(record: WorkspaceRecord, rel: string | null): WorkspaceRecord
{
    if (rel === 'none') return setRole(record, 'standalone');
    if (rel !== null && !PARENT_RE.test(String(rel))) throw new Error(`workspace: parent ${rel} is not a run of .. segments`);
    record.parent = rel;
    if (rel !== null) { record.role = null; record.parentNone = false; }
    return record;
}

// The answered role, or null to drop it; a role excludes a parent.
export function setRole(record: WorkspaceRecord, value: string | null): WorkspaceRecord
{
    if (value !== null && value !== 'root' && value !== 'standalone') throw new Error(`workspace: role ${value} is not root or standalone`);
    record.role = (value as Role | null);
    record.parentNone = false;
    if (value !== null) record.parent = null;
    return record;
}

// The nearest stamped folder above at the last answer (`none` when there was none), or null to drop it.
export function setAbove(record: WorkspaceRecord, rel: string | null): WorkspaceRecord
{
    if (rel !== null && rel !== 'none' && !PARENT_RE.test(String(rel))) throw new Error(`workspace: above ${rel} is not a run of .. segments or none`);
    record.above = rel;
    return record;
}

export function addChild(record: WorkspaceRecord, rel: string): WorkspaceRecord
{
    if (!isChildPath(rel)) throw new Error(`workspace: child ${rel} is not a relative path inside the project`);
    if (!record.children.includes(rel)) record.children.push(rel);
    return record;
}

// W3: a path below this root the workspace ignores - once, and no child line at or below it stays. `fold` (3.12): whether
// the disk folds case (diskFolds), so a children entry in another case leaves with the mark there and only there.
export function addIgnoredChild(record: WorkspaceRecord, rel: string, fold: boolean = false): WorkspaceRecord
{
    if (!isChildPath(rel)) throw new Error(`workspace: ignored child ${rel} is not a relative path inside the project`);
    if (!record.ignoredChildren.includes(rel)) record.ignoredChildren.push(rel);
    record.children = record.children.filter((c) => !workspaceFile.covered([rel], '', `/${c}`, fold));
    return record;
}

// Whether the disk under `folder` folds case (3.12): the nearest existing folder on its path with a cased letter in its
// name, read through its case-swapped spelling - the same file there means it folds. No such folder: the platform's rule.
export function diskFolds(folder: string): boolean
{
    let at = path.resolve(folder);
    for (;;)
    {
        const name = path.basename(at);
        const swapped = [...name].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join('');
        if (name && swapped !== name && fs.existsSync(at))
        {
            try
            {
                const a = fs.statSync(at, { bigint: true });
                const b = fs.statSync(path.join(path.dirname(at), swapped), { bigint: true });
                return a.ino === b.ino && a.dev === b.dev;
            }
            catch { return false; }
        }
        const up = path.dirname(at);
        if (up === at) return process.platform === 'win32' || process.platform === 'darwin';
        at = up;
    }
}

export function removeChild(record: WorkspaceRecord, rel: string): WorkspaceRecord
{
    record.children = record.children.filter((c) => c !== rel);
    return record;
}

export function addIgnore(record: WorkspaceRecord, category: string, name: string): WorkspaceRecord
{
    const fixed = (category === 'docs' || category === 'memory') && name === 'root';
    if (!fixed && !isIgnoreName(category, name)) throw new Error(`workspace: ignore ${category} ${name} is not a known category and name`);
    const list = record.ignore[category] || (record.ignore[category] = []);
    if (!list.includes(name)) list.push(name);
    return record;
}

export function removeIgnore(record: WorkspaceRecord, category: string, name: string): WorkspaceRecord
{
    const list = (record.ignore[category] || []).filter((n) => n !== name);
    if (list.length) record.ignore[category] = list;
    else delete record.ignore[category];
    return record;
}

// ------------------------------------------------------------------ the switch

// ALFRED_CODE_WORKSPACE, a catalog row the installers never write. On by default since 3.0.0 (D9): only a `0` turns it
// off. The hooks' loader decides it (layout.mts workspaceOn): a launch `0` freezes it, else
// settings.local.json, the project's variables.json, then the settings env over the launch env.
export function workspaceOn({ env = {}, projectRoot }: { env?: Env, projectRoot: string }): boolean
{
    return layout.workspaceOn({ env, projectRoot });
}

// ------------------------------------------------------------------ the file

// { root, dir, file, legacy, lock } for the project's record - `file` workspace.json, `legacy` the old line file - or
// { why } when a handed data root is refused. A handed `dataRoot` is the root the caller's reader already
// found (an older install's folder, until its update moves it).
export function locate(projectRoot: string, { dataRoot }: { dataRoot?: string | null | undefined, env?: Env | undefined } = {}): Located
{
    let root;
    if (dataRoot !== undefined && dataRoot !== null && dataRoot !== '')
    {
        const checked = dataRootMod.checkDataPath(dataRoot);
        if (!checked.ok) return { why: checked.why };
        root = checked.value;
    }
    else root = dataRootMod.dataRootOf({ projectDir: projectRoot }).root;
    const dir = path.join(projectRoot, ...root.split('/'));
    return { root, dir, file: path.join(dir, JSON_NAME), legacy: path.join(dir, LEGACY_NAME), lock: path.join(dir, LOCK_NAME) };
}

// { file, state, source, record, view, problems } - `state` is `ok`, `absent`, `garbage` (workspace.json is no JSON
// object; its record reads empty) or `unreadable` (a refused data root, `why`); `file` the path the record was read from.
export function readWorkspace(projectRoot: string, opts: { dataRoot?: string | null | undefined, env?: Env | undefined } = {}): WorkspaceRead
{
    const at = locate(projectRoot, opts);
    if (!at.file) return { file: null, state: 'unreadable', source: null, record: emptyRecord(), view: viewOf(emptyRecord()), problems: [], why: at.why };
    const read = readRecord(at.dir);
    return { file: read.file, state: read.state, source: read.source, singular: read.singular, record: read.record, view: viewOf(read.record), problems: read.problems };
}

// Whether the project is the top or a linked member of a workspace: the stamp records links into a chain (a link into the
// project's own store is a local-scope install's, no workspace) or member picks, or its record names a parent or a child. A garbage or absent record names nothing.
export function inWorkspace({ projectRoot, stampFile, dataRoot }: { projectRoot: string, stampFile?: string | null | undefined, dataRoot?: string | null | undefined }): boolean
{
    if (stampFile && ((require('./links.mts') as typeof import('./links.mts')).inherited(projectRoot, stamp.readLinks(stampFile)).length || (stamp.readMemberPicks(stampFile) || []).length)) return true;
    const { view } = readWorkspace(projectRoot, { dataRoot });
    return Boolean(view.parent) || view.children.length > 0;
}

// The one line for a garbage record, `rel` the file's path from the folder the run reads from.
const garbageLine = (rel: string): string => `!! workspace: ${rel} is not valid JSON - fix it by hand; the workspace pass neither reads nor writes it until then`;
// Named once per run, wherever it is met first.
const garbageSaid = new Set();
export function sayGarbage(file: string, from: string, log: Log): void
{
    const key = realKey(file);
    if (garbageSaid.has(key)) return;
    garbageSaid.add(key);
    log(garbageLine(relPosix(realOf(from), realOf(file)) || path.basename(file)));
}
export const printLine = (line: string): boolean => process.stdout.write(`${line}\n`);

// The records this process converted, for olderProjectLines: { root, record, own, runRoot }.
let conversions: Conversion[] = [];
export function takeConversions(): Conversion[]
{
    const taken = conversions;
    conversions = [];
    return taken;
}

const shownValue = (v: unknown): string => (typeof v === 'string' ? `'${v}'` : JSON.stringify(v));
// The rendered object's value at an invalid entry's key (`parent`, `ignore.skill`).
const valueAt = (object: unknown, key: string): unknown => key.split('.').reduce((v: unknown, k: string): unknown => (v && typeof v === 'object'
    ? (k in v ? (v as Record<string, unknown>)[k] : (v as Record<string, unknown>)[String((workspaceFile.PLURAL as Record<string, string | null | undefined>)[k])])
    : undefined), object);

// Reads, changes and writes the project's record under its lock. `mutate(record)` changes the record in place (or
// returns a new one). A write is due when the record renders differently after the change, or when the old line file is
// there - the conversion: workspace.json is written in the shape of the text it had (formatOf), renamed into place, and
// then the old file is deleted with one log line. A hand-saved workspace.json keeps its bytes until a value changes. A
// result's `wrote` says the file was written, `changed` that its values changed - a conversion alone writes, changing none. A
// garbage workspace.json is never written over (`why: 'garbage'`). `runRoot` is the run's own project (default
// `projectRoot`): the log lines name paths from it, and a conversion of another project's record is named by
// olderProjectLines.
export function writeWorkspace(projectRoot: string, mutate: Mutate, { dataRoot, runRoot, plural = false, log = () => {}, now = Date.now, sleep = sleepMs, retryMs = 2000, staleMs = 30000 }: WriteOptions = {}): WriteResult
{
    const empty = viewOf(emptyRecord());
    const fail = (why: string, view: WorkspaceView = empty): WriteResult => ({ ok: false, why, view, wrote: false, changed: false, converted: false });
    const at = locate(projectRoot, { dataRoot });
    if (!at.file) return fail('unwritable');
    try { fs.mkdirSync(at.dir, { recursive: true }); }
    catch { return fail('unwritable'); }
    const from = runRoot || projectRoot;
    let held = false;
    let mutating = false;
    try
    {
        held = takeLock(at.lock, { now, sleep, retryMs, staleMs });
        if (!held) return fail('locked', viewOf(readRecord(at.dir).record));
        const current = readRecord(at.dir);
        if (current.state === 'garbage') { sayGarbage(current.file, from, log); return fail('garbage'); }
        const before = JSON.stringify(renderRecord(current.record, current.unknown, current.invalid, current.singular));
        mutating = true;
        const record = mutate(current.record) || current.record;
        mutating = false;
        const object = renderRecord(record, current.unknown, current.invalid, current.singular && !plural);
        const converting = current.source === 'legacy' || current.source === 'both';
        const changed = JSON.stringify(object) !== before;
        if (!converting && !changed) return { ok: true, view: viewOf(record), wrote: false, changed: false, converted: false };
        const tmp = `${at.file}.${process.pid}.${Date.now()}.tmp`;
        try
        {
            fs.writeFileSync(tmp, stringifyLike(object, formatOf(current.text ?? '')));
            fs.renameSync(tmp, at.file);
        }
        catch
        {
            try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to clean */ }
            return fail('unwritable', viewOf(current.record));
        }
        const fileRel = relPosix(from, at.file);
        for (const bad of current.invalid)
        {
            if (bad.entry) continue;
            const value = valueAt(object, bad.key);
            if (JSON.stringify(value) === JSON.stringify(bad.value)) continue;
            log(value === undefined ? `workspace: ${fileRel}: invalid ${bad.key} ${shownValue(bad.value)} dropped`
                : `workspace: ${fileRel}: invalid ${bad.key} ${shownValue(bad.value)} replaced by ${shownValue(value)}`);
        }
        if (converting)
        {
            // The old file goes only once workspace.json is in place; a delete that fails leaves the union, which the next write folds.
            try { fs.rmSync(at.legacy, { force: true }); } catch { /* read as 'both' until the next write */ }
            const where = relPosix(from, projectRoot) || 'this project';
            const named = current.problems.length ? ` (${current.problems.join('; ')})` : '';
            log(`workspace: ${relPosix(from, at.dir)}/${LEGACY_NAME} converted to ${JSON_NAME}${named} - restart any session open in ${where} since before this run`);
            conversions.push({ root: realOf(projectRoot), record, own: realKey(projectRoot) === realKey(from), runRoot: realOf(from) });
        }
        return { ok: true, view: viewOf(record), wrote: true, changed, converted: converting };
    }
    catch (e)
    {
        // A mutator refuses a bad value by throwing: that is the caller's error, never an unwritable file.
        if (mutating) throw e;
        return fail('unwritable');
    }
    finally
    {
        if (held) try { fs.unlinkSync(at.lock); } catch { /* already gone */ }
    }
}

// The run's own record converted to workspace.json before the workspace pass reads it - whatever ALFRED_CODE_WORKSPACE
// says: the conversion carries every value, so the switch's freeze still holds for the content. Writes nothing on a
// converted project. { ok, why, converted }.
export function convertOwn({ projectRoot, env = process.env, dataRoot, log = () => {} }: { projectRoot: string, env?: Env, dataRoot?: string | null | undefined, log?: Log }): { ok: boolean, why: string | undefined, converted: boolean }
{
    const r = writeWorkspace(projectRoot, (record) => record, { dataRoot, runRoot: projectRoot, log });
    return { ok: r.ok, why: r.why, converted: Boolean(r.converted) };
}

// The first release that reads workspace.json - the version bump that ships it sets this (review I3, 2026-11-10).
export const JSON_SINCE = '3.10.0';
export const PLURAL_SINCE = '3.11.0';   // the first release that reads the plural ignore keys (workspace-file.mts PLURAL)

// After a conversion: each project whose older release would now misread - a child a converted record lists, the parent
// a converted record names, and the owner of a converted record not this run's own - when its stamp names a release
// before JSON_SINCE, on either route (its copied engines are its own). One `!!` line each, the run's own project never.
export function olderProjectLines({ conversions: list = [], release, compare, env = process.env }: { conversions?: Conversion[], release?: string, compare?: (a: string, b: string) => number, env?: Env }): string[]
{
    if (!release || !compare) return [];
    // A member at JSON_SINCE or later reads workspace.json; a tree not yet at it (the unreleased one) compares with its own.
    const floor = compare(JSON_SINCE, release) > 0 ? release : JSON_SINCE;
    const out = [];
    const seen = new Set();
    const inside = (dir: string, top: string): boolean => { const rel = path.relative(realKey(top), realKey(dir)); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); };
    for (const c of list)
    {
        const runRoot = c.runRoot || c.root;
        seen.add(realKey(runRoot));
        const candidates: [string, string][] = [];
        if (!c.own) candidates.push([c.root, inside(c.root, runRoot) ? 'child' : 'parent']);
        if (c.record.parent) candidates.push([path.resolve(c.root, ...c.record.parent.split('/')), 'parent']);
        for (const child of c.record.children) candidates.push([path.join(c.root, ...child.split('/')), 'child']);
        for (const [dir, kind] of candidates)
        {
            const key = realKey(dir);
            if (seen.has(key) || !isDir(dir)) continue;
            const file = stamp.stampFiles({ projectRoot: dir }).read;
            const version = file ? stamp.readVersion(file) : '';
            if (!version || compare(version, floor) >= 0) continue;
            seen.add(key);
            const label = relPosix(runRoot, realOf(dir)) || '.';
            out.push(`!! workspace: ${label} runs an older release - it reads the old workspace file, which is now ${JSON_NAME}; update ${label} next${kind === 'child' ? " (or take 'the children too')" : ''}`);
        }
    }
    return out;
}

export const realOf = (p: string): string =>
{
    try { return fs.realpathSync.native(p); }
    catch { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
};
// One spelling per folder: the hooks' tree key (layout.mts pathKey) - the real path, `/` separated, case-folded where the
// filesystem folds case by default. One home, so the installer and the hooks never key a folder two ways. The path alone:
// callers hand realKey to Array.map, whose index must never reach pathKey's platform.
export const realKey = (p: string): string => layout.pathKey(p);
export const relPosix = (from: string, to: string): string => path.relative(from, to).split(path.sep).join('/');
export const isDir = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
