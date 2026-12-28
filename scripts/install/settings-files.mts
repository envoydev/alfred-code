// The settings file reads and writes, and the member-array sync that rides them.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, parseJson, stringifyLike } from './json-file.mts';
import { valueHash } from './stamp-command.mts';
import { stateOfRow } from './settings-key-rows.mts';
import { KEY_PATH, MEMBER_PATH } from './settings-keys-constants.mts';
import type { Rows, Log, Report, Settings, SettingsRead } from './settings-types.mts';
import { arrayAt, dropEmptyArray } from './settings-shape.mts';
import { isPlainObject } from '../core/values.mts';

// The settings files this process wrote, by resolved path: the end-of-run check of an emptied .claude/settings.json asks
// whether this run changed the file (`dropEmptySharedSettings`).
export const WRITTEN = new Set<string>();
// Each installer run starts with an empty record: a second run in the same process is not the first one's writes.
export const beginRun = (): void => WRITTEN.clear();
// Every write of a settings file goes through here, so the record above holds it.
export function putFile(file: string, text: string): void
{
    fs.writeFileSync(file, text);
    WRITTEN.add(path.resolve(file));
}

// Brings the stack's members of one array to `want`: a member it wants and does not see is added and ledgered; a prior
// row it no longer wants takes its member out (by hash); a row whose member is gone just leaves. The file is written
// only when something changed, in the shape every settings write here uses.
export function syncMembers({ file, arrayPath, want, prior = {}, grant = new Set(), log = () => {}, note = () => {}, report = null }: { file: string, arrayPath: string, want: unknown[], prior?: Rows | null | undefined, grant?: ReadonlySet<unknown> | undefined, log?: Log | undefined, note?: Log | undefined, report?: Report | null | undefined }): { rows: Rows, changed: boolean, created: boolean, refused?: boolean }
{
    const mine = Object.fromEntries(Object.entries(prior || {}).filter(([row]) => { const m = MEMBER_PATH.exec(row); return m && m[1] === arrayPath; }));
    let data;
    let existed;
    let fileText;
    try { ({ data, existed, text: fileText } = readSettings(file)); }
    catch (err) { note(`${(err as Error).message} - its ${arrayPath} rows are kept as recorded`); return { rows: mine, changed: false, created: false, refused: true }; }
    const at = arrayAt(data, arrayPath, { make: true });
    if (!at.holder) { note(`${path.basename(file)}: ${arrayPath} is not under an object - left as it is`); return { rows: mine, changed: false, created: false, refused: true }; }
    // A value at the key that is not a list is the user's, never replaced by the stack's list (R070).
    if (!at.list && Object.hasOwn(at.holder, at.key)) { note(`${path.basename(file)}: ${arrayPath} is not a list - left as it is`); return { rows: mine, changed: false, created: false, refused: true }; }
    const list = at.list ? [...at.list] : [];
    const wantHash = new Map(want.map((v) => [valueHash(v), v]));
    const rows: Rows = {};
    let changed = false;
    for (const [row, hash] of Object.entries(mine))
    {
        if (wantHash.has(hash)) continue;
        const i = list.findIndex((m) => typeof m === 'string' && valueHash(m) === hash);
        if (i >= 0) { const [gone] = list.splice(i, 1); changed = true; if (report) report.remove(arrayPath, gone); }
    }
    for (const [hash, value] of wantHash)
    {
        // A member of `grant` is ledgered under the grant's own label (settings-keys-constants.mts READ_DENY_ROW).
        const row = `${arrayPath}[${grant.has(value) ? 'r' : ''}${hash}]`;
        if (list.includes(value))
        {
            if (Object.hasOwn(mine, row)) rows[row] = hash;      // ours from an earlier run; a member with no row is the user's
            continue;
        }
        list.push(value);
        rows[row] = hash;
        changed = true;
    }
    if (!changed) return { rows, changed: false, created: false };
    at.holder[at.key] = list;
    dropEmptyArray(data, arrayPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    putFile(file, stringifyLike(data, formatOf(fileText)));
    log(`  ${path.basename(file)}: ${arrayPath} - ${Object.keys(rows).length} of the stack's members`);
    return { rows, changed: true, created: !existed };
}

// The member rows a run's ledger keeps: the workspace step's own rows for settings.local.json when it ran, and
// otherwise each prior row whose member is still in its file - every one, in a file that cannot be read.
export function carryMemberRows({ claudeDir, priorSettings = {}, workspaceRows }: { claudeDir: string, priorSettings?: Record<string, Rows> | null | undefined, workspaceRows?: Rows | null | undefined }): Record<string, Rows>
{
    const out: Record<string, Rows> = {};
    for (const [name, keys] of Object.entries(priorSettings || {}))
    {
        if (name === 'settings.local.json' && workspaceRows) continue;
        const members = Object.entries(keys || {}).filter(([row]) => MEMBER_PATH.test(row) || KEY_PATH.test(row));
        if (!members.length) continue;
        let data: Settings;
        try { ({ data } = readSettings(path.join(claudeDir, name))); }
        catch { out[name] = Object.fromEntries(members); continue; }
        const kept = members.filter(([row, hash]) =>
        {
            if (KEY_PATH.test(row)) return stateOfRow(data, row, hash) === 'ours';
            const arrayPath = MEMBER_PATH.exec(row)?.[1];
            if (arrayPath === undefined) return false;
            const { list } = arrayAt(data, arrayPath);
            return Array.isArray(list) && list.some((m) => typeof m === 'string' && valueHash(m) === hash);
        });
        if (kept.length) out[name] = Object.fromEntries(kept);
    }
    if (workspaceRows && Object.keys(workspaceRows).length) out['settings.local.json'] = { ...workspaceRows };
    return out;
}

/**
 * A settings file the writer does not take. `kind` says why, so no caller reads the message's words; `message` is the writer's own
 * line. `data` is the parsed object where only its hooks block is at fault, for a reader of another key.
 */
export class SettingsError extends Error
{
    kind: 'unreadable' | 'json' | 'top' | 'hooks';
    data: Settings | undefined;
    constructor(message: string, kind: SettingsError['kind'], data?: Settings)
    {
        super(message);
        this.kind = kind;
        this.data = data;
    }
}

// One settings file, parsed: `{}` where there is none or it is empty, else a SettingsError the caller names.
export function readSettings(file: string): SettingsRead
{
    if (!fs.existsSync(file)) return { data: {}, existed: false, text: null };
    // Re-verify 3 S9: a file that cannot be read is named by its read error, never as bad JSON.
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (err) { throw new SettingsError(`${path.basename(file)} could not be read (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - left untouched; fix it and re-run`, 'unreadable'); }
    // An empty file holds nothing to lose: no settings yet, as docs.mts reads it too (release matrix 2026-10-20).
    if (!raw.trim()) return { data: {}, existed: true, text: raw };
    let parsed;
    try { parsed = parseJson(raw); }
    catch (err) { throw new SettingsError(`${path.basename(file)} is not valid JSON (${(err as Error).message}) - left untouched; fix it and re-run`, 'json'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new SettingsError(`${path.basename(file)} top level is not an object - left untouched`, 'top');
    // A hooks block Claude Code cannot read is the user's to fix, like bad JSON: the writer would throw half-way through it
    // (a null entry, an event that is no list - the 2026-10-16 matrix), or wire nothing beside a list and say nothing.
    const where = hooksShapeError(parsed.hooks);
    if (where)
        throw new SettingsError(`${path.basename(file)} hooks block is not the shape Claude Code reads (${where}) - left untouched; fix it and re-run`, 'hooks', parsed as Settings);
    return { data: parsed, existed: true, text: raw };
}

// Where a settings file's `hooks` value leaves the event -> [{ matcher?, hooks: [{ ... }] }] shape, or '' when it keeps it.
// An absent or null block is no block; a group without its `hooks` key is read as an empty one.
function hooksShapeError(hooks: unknown): string
{
    if (hooks === undefined || hooks === null) return '';
    if (!isPlainObject(hooks)) return 'hooks is not an object';
    for (const [event, groups] of Object.entries(hooks))
    {
        if (!Array.isArray(groups)) return `hooks.${event} is not a list`;
        for (const [i, group] of groups.entries())
        {
            if (!isPlainObject(group)) return `hooks.${event}[${i}] is not an object`;
            if (group.hooks === undefined) continue;
            if (!Array.isArray(group.hooks)) return `hooks.${event}[${i}].hooks is not a list`;
            const j = group.hooks.findIndex((h: unknown) => !isPlainObject(h));
            if (j >= 0) return `hooks.${event}[${i}].hooks[${j}] is not an object`;
        }
    }
    return '';
}
