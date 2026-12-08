// ENGINE - the one reader of a project's workspace record (spec: the workspace.json design, 2026-11-10). Copied beside
// layout.mts on both routes and required by the installer, so it needs nothing but Node's own modules.
//
// The record is `<data root>/workspace.json`:
//
//   { "parent": "..", "above": "none", "children": ["api", "web/admin"], "ignore": { "skills": ["dotnet-build"] } }
//
//   parent    a run of `..` segments - or role "root" / "standalone", never both: a record holding both reads parent
//   above     the nearest stamped folder above when the role was last answered (a `..` run, or "none")
//   children  direct children only, relative, `/` separated
//   includedChildren / includeAsked  child lists of a root: the joined children whose stack it includes, and those it asked about
//   keptFor   child -> ignore lines ('<category> <name>') the root keeps for a child it set aside
//   ignore    category -> names: an inherited item this project leaves out (docs and memory take only "root")
//             the five stack kinds read in either spelling and are written plural - an existing file with no plural key stays singular
//
// The old line file `<data root>/workspace` (`parent ..`, `child api`, ...) is read until the support floor: alone, or
// beside workspace.json as a union with the JSON's entries first (an older installer added a child line to a converted
// parent). A garbage workspace.json (not JSON, or JSON that is not an object) reads as `state: 'garbage'` and an empty
// record, the old file then not consulted; an empty one (0 bytes, whitespace, a lone BOM) is an empty record.
// An invalid value is dropped, named in `problems`, kept in `invalid`, and written back by its shape (renderRecord).
import fs from 'node:fs';
import path from 'node:path';

export type Role = 'root' | 'standalone';
interface InvalidEntry { key: string; value: unknown; entry?: true }
export interface WorkspaceRecord
{
    parent: string | null;
    role: Role | null;
    above: string | null;
    children: string[];
    ignoredChildren: string[];
    includedChildren: string[];
    includeAsked: string[];
    keptFor: Record<string, string[]>;
    ignore: Record<string, string[]>;
    parentNone: boolean;
}
export interface WorkspaceView
{
    parent: string | null;
    parentNone: boolean;
    role: string | null;
    above: string | null;
    children: string[];
    ignoredChildren: string[];
    includedChildren: string[];
    includeAsked: string[];
    keptFor: Record<string, string[]>;
    ignores: { category: string; name: string }[];
}
type LegacyEntry =
    | { kind: 'blank' }
    | { kind: 'comment'; line: string }
    | { kind: 'parent-none'; line: string }
    | { kind: 'parent'; value: string; line: string }
    | { kind: 'role'; value: Role; line: string }
    | { kind: 'above'; value: string; line: string }
    | { kind: 'child'; value: string; line: string }
    | { kind: 'ignore'; category: string; name: string; line: string }
    | { kind: 'unknown'; line: string };
interface ObjectRead { record: WorkspaceRecord; unknown: Record<string, unknown>; invalid: InvalidEntry[]; problems: string[]; plural: boolean }
interface RecordRead { state: 'ok' | 'garbage' | 'absent'; source: 'json' | 'both' | 'legacy' | null; file: string; singular: boolean; record: WorkspaceRecord; unknown: Record<string, unknown>; invalid: InvalidEntry[]; problems: string[]; text: string | null }
type TextRead = { text: string; missing?: undefined; error?: undefined } | { missing: true; text?: undefined; error?: undefined } | { error: true; text?: undefined; missing?: undefined };
type RecordLike = Omit<WorkspaceRecord, 'keptFor' | 'role'> & { keptFor: Record<string, unknown>; role: string | null };
type ChildListKey = 'children' | 'ignoredChildren' | 'includedChildren' | 'includeAsked';

export const JSON_NAME = 'workspace.json';
export const LEGACY_NAME = 'workspace';
export const LOCK_NAME = 'workspace.lock';
export const CATEGORIES = Object.freeze(['skill', 'agent', 'rule', 'hook', 'plugin', 'env', 'mcp', 'secret', 'doc', 'instructions']);
const ROOT_ONLY = Object.freeze(['docs', 'memory']);
export const PLURAL = Object.freeze({ __proto__: null, skill: 'skills', agent: 'agents', rule: 'rules', hook: 'hooks', plugin: 'plugins' });
const SINGULAR = { __proto__: null, ...Object.fromEntries(Object.entries(PLURAL).map(([one, many]) => [many, one])) };

export const PARENT_RE = /^\.\.(\/\.\.)*$/;
const NAME_RE = /^[A-Za-z0-9._-]+$/;
const KEPT_PREFIX = 'keptFor.';
const CHILD_LISTS: Readonly<Record<ChildListKey, string>> = Object.freeze({ children: 'child', ignoredChildren: 'ignored child', includedChildren: 'included child', includeAsked: 'include-asked child' });
// An OWN key of CHILD_LISTS: a JSON key `constructor` or `__proto__` would else read the inherited member.
const isChildListKey = (key: string): key is ChildListKey => Object.hasOwn(CHILD_LISTS, key);
const PATH_NAME_RE = /^[A-Za-z0-9._\/-]+$/;
const segmentsOk = (value: string): boolean => value.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

export function isChildPath(value: unknown): value is string
{
    return typeof value === 'string' && value !== '' && !value.startsWith('/') && !/[:\\]/.test(value) && segmentsOk(value);
}

export function isIgnoreName(category: string | undefined, name: unknown): boolean
{
    if (!CATEGORIES.includes(category as string) || typeof name !== 'string') return false;
    if (NAME_RE.test(name)) return true;
    return (category === 'doc' || category === 'instructions') && PATH_NAME_RE.test(name) && segmentsOk(name);
}

// An ignore entry the record can hold: a category's name, or the fixed `docs root` / `memory root`.
export function isIgnoreEntry(category: string | undefined, name: unknown): boolean
{
    if (ROOT_ONLY.includes(category as string)) return name === 'root';
    return isIgnoreName(category, name);
}

// A keptFor line: '<category> <name>', one space, a valid ignore entry.
function isKeptLine(line: unknown): boolean
{
    if (typeof line !== 'string') return false;
    const [category, name, ...more] = line.split(' ');
    return more.length === 0 && isIgnoreEntry(category, name);
}

// A keptFor key is a child path that is no prototype hole, and is read and set as an OWN key only: `constructor`,
// `toString` and `hasOwnProperty` pass isChildPath and would else read the inherited member.
const isKeptChild = (rel: string): boolean => isChildPath(rel) && rel !== '__proto__';
const ownValue = (map: Record<string, string[]>, key: string): string[] | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
const setOwn = (map: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> => Object.defineProperty(map, key, { value, enumerable: true, writable: true, configurable: true });

const copyKeptFor = (keptFor: Record<string, unknown> | null | undefined): Record<string, string[]> => Object.fromEntries(Object.entries(keptFor || {}).map(([rel, lines]) => [rel, [...(lines as string[])]]));

const isCategory = (category: string): boolean => CATEGORIES.includes(category) || ROOT_ONLY.includes(category);
const isParent = (v: unknown): v is string => typeof v === 'string' && PARENT_RE.test(v);
const isRole = (v: unknown): v is Role => v === 'root' || v === 'standalone';
const isAbove = (v: unknown): v is string => v === 'none' || isParent(v);
export const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const shown = (v: unknown): string | undefined => (typeof v === 'string' ? `'${v}'` : JSON.stringify(v));

export function emptyRecord(): WorkspaceRecord
{
    return { parent: null, role: null, above: null, children: [], ignoredChildren: [], includedChildren: [], includeAsked: [], keptFor: {}, ignore: {}, parentNone: false };
}

function addIgnore(record: WorkspaceRecord, category: string, name: string): void
{
    const list = record.ignore[category] || (record.ignore[category] = []);
    if (!list.includes(name)) list.push(name);
}

// ------------------------------------------------------------------ the old line file

// One line as an entry: the keyword's value is the text after it and its separators, inner whitespace kept - a child
// folder named `a  b` must read back as itself, or the back-reference never matches the real folder (R062).
function parseLine(raw: string): LegacyEntry
{
    const line = raw.trim();
    if (line === '') return { kind: 'blank' };
    if (line.startsWith('#')) return { kind: 'comment', line };
    const [word, ...rest] = line.split(/\s+/) as [string, ...string[]];
    const value = line.slice(word.length).replace(/^\s+/, '');
    if (word === 'parent')
    {
        if (value === 'none') return { kind: 'parent-none', line };
        if (isParent(value)) return { kind: 'parent', value, line };
    }
    else if (word === 'role' && isRole(value)) return { kind: 'role', value, line };
    else if (word === 'above' && isAbove(value)) return { kind: 'above', value, line };
    else if (word === 'child' && isChildPath(value)) return { kind: 'child', value, line };
    else if (word === 'ignore' && rest.length === 2 && isIgnoreEntry(rest[0], rest[1])) return { kind: 'ignore', category: rest[0] as string, name: rest[1] as string, line };
    return { kind: 'unknown', line };
}

const dedupeKey = (e: LegacyEntry): string | null => (e.kind === 'parent' || e.kind === 'parent-none' ? 'parent'
    : e.kind === 'role' || e.kind === 'above' ? e.kind
    : e.kind === 'child' ? `child ${e.value}`
    : e.kind === 'ignore' ? `ignore ${e.category} ${e.name}` : null);

// The old file's text as a record. A leading BOM is dropped and CRLF reads as LF; a duplicate entry keeps its first
// spelling; a second, different parent line is named, never silently chosen. A comment or a line the grammar does not
// read is named as not carried into workspace.json.
export function parseLegacy(text: unknown): { record: WorkspaceRecord; problems: string[] }
{
    const record = emptyRecord();
    const problems: string[] = [];
    const seen = new Map<string | null, string>();
    for (const raw of String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/))
    {
        const e = parseLine(raw);
        if (e.kind === 'blank') continue;
        if (e.kind === 'comment') { problems.push(`comment '${e.line}' not carried into workspace.json`); continue; }
        if (e.kind === 'unknown') { problems.push(`line '${e.line}' not carried into workspace.json`); continue; }
        const key = dedupeKey(e);
        if (seen.has(key))
        {
            if (key === 'parent' && seen.get(key) !== e.line) problems.push(`second parent line '${e.line}' not carried into workspace.json`);
            continue;
        }
        seen.set(key, e.line);
        if (e.kind === 'parent') record.parent = e.value;
        else if (e.kind === 'parent-none') { record.parentNone = true; record.role = record.role || 'standalone'; }
        else if (e.kind === 'role') record.role = e.value;
        else if (e.kind === 'above') record.above = e.value;
        else if (e.kind === 'child') record.children.push(e.value);
        else if (e.kind === 'ignore') addIgnore(record, e.category, e.name);
    }
    return { record, problems };
}

// ------------------------------------------------------------------ the JSON file

// A parsed object as a record: each known key validated value by value; an invalid value lands in `invalid` with its
// key (`entry: true` for one entry of a list - a child, an ignore name, an unknown ignore category), an unknown key in
// `unknown`, each named once in `problems`.
function fromObject(obj: Record<string, unknown>): ObjectRead
{
    const record = emptyRecord();
    const unknown: Record<string, unknown> = {};
    const invalid: InvalidEntry[] = [];
    const problems: string[] = [];
    const bad = (key: string, value: unknown, label: string, entry = false, named = `${label} ${shown(value)}`): void =>
    {
        invalid.push(entry ? { key, value, entry: true } : { key, value });
        problems.push(`invalid ${named} kept, not applied`);
    };
    for (const [key, value] of Object.entries(obj))
    {
        if (key === 'parent') { if (isParent(value)) record.parent = value; else bad('parent', value, 'parent'); }
        else if (key === 'role') { if (isRole(value)) record.role = value; else bad('role', value, 'role'); }
        else if (key === 'above') { if (isAbove(value)) record.above = value; else bad('above', value, 'above'); }
        else if (isChildListKey(key))
        {
            // W3: the paths below a root the workspace ignores read by the children's rules
            const [list, label] = [record[key], CHILD_LISTS[key]];
            if (!Array.isArray(value)) { bad(key, value, `${key} (not a list)`); continue; }
            for (const child of value)
            {
                if (!isChildPath(child)) bad(key, child, label, true);
                else if (!list.includes(child)) list.push(child);
            }
        }
        else if (key === 'keptFor')
        {
            if (!isPlainObject(value)) { bad('keptFor', value, 'keptFor (not an object)'); continue; }
            for (const [rel, lines] of Object.entries(value))
            {
                const at = `keptFor.${rel}`;
                if (!isKeptChild(rel)) { bad(at, lines, 'kept child', true, `kept child '${rel}'`); continue; }
                if (!Array.isArray(lines)) { bad(at, lines, `${at} (not a list)`); continue; }
                for (const line of lines)
                {
                    if (!isKeptLine(line)) { bad(at, line, 'kept line', true); continue; }
                    if (!Object.hasOwn(record.keptFor, rel)) setOwn(record.keptFor, rel, []);
                    const list = record.keptFor[rel] as string[];
                    if (!list.includes(line)) list.push(line);
                }
            }
        }
        else if (key === 'ignore')
        {
            if (!isPlainObject(value)) { bad('ignore', value, 'ignore (not an object)'); continue; }
            for (const [spelt, names] of Object.entries(value))
            {
                const category = SINGULAR[spelt] || spelt;
                if (!isCategory(category)) { bad(`ignore.${category}`, names, 'ignore category', true, `ignore category '${category}'`); continue; }
                if (!Array.isArray(names)) { bad(`ignore.${category}`, names, `ignore ${category} (not a list)`); continue; }
                for (const name of names)
                {
                    if (isIgnoreEntry(category, name)) addIgnore(record, category, name);
                    else bad(`ignore.${category}`, name, `ignore ${category}`, true);
                }
            }
        }
        else { setOwn(unknown, key, value); problems.push(`unknown key '${key}' kept`); }
    }
    return { record, unknown, invalid, problems, plural: Object.keys(obj.ignore || {}).some((key) => SINGULAR[key]) };
}

// The union of the JSON's record and the old file's: the JSON's scalars win, its list entries come first.
function union(json: WorkspaceRecord, legacy: WorkspaceRecord): WorkspaceRecord
{
    const out = emptyRecord();
    out.parent = json.parent ?? legacy.parent;
    out.role = json.role ?? legacy.role;
    out.above = json.above ?? legacy.above;
    out.parentNone = legacy.parentNone && json.parent == null && json.role == null;
    for (const child of [...json.children, ...legacy.children]) if (!out.children.includes(child)) out.children.push(child);
    out.ignoredChildren = [...json.ignoredChildren];
    out.includedChildren = [...json.includedChildren];
    out.includeAsked = [...json.includeAsked];
    out.keptFor = copyKeptFor(json.keptFor);
    for (const source of [json.ignore, legacy.ignore]) for (const [category, names] of Object.entries(source)) for (const name of names) addIgnore(out, category, name);
    return out;
}

const readText = (file: string): TextRead =>
{
    try { return { text: fs.readFileSync(file, 'utf8') }; }
    catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { missing: true } : { error: true }; }
};

// The record a data-root folder holds: { state, source, file, record, unknown, invalid, problems, text }.
// `file` is workspace.json's path when it exists or neither file does, else the old file's; `text` is workspace.json's
// text as read (a BOM kept), for the writer's shape.
export function readRecord(dir: string): RecordRead
{
    const jsonFile = path.join(dir, JSON_NAME);
    const legacyFile = path.join(dir, LEGACY_NAME);
    const json = readText(jsonFile);
    const legacy = readText(legacyFile);
    const result = (state: RecordRead['state'], source: RecordRead['source'], file: string, read: Partial<ObjectRead> = {}, text: string | null = null): RecordRead => ({
        state, source, file, singular: state === 'ok' && !read.plural,
        record: read.record || emptyRecord(), unknown: read.unknown || {}, invalid: read.invalid || [], problems: read.problems || [], text,
    });
    if (json.error) return result('garbage', 'json', jsonFile);
    if (!json.missing)
    {
        const body = json.text.replace(/^\uFEFF/, '');
        let parsed: Record<string, unknown> = {};
        if (body.trim() !== '')
        {
            try { parsed = JSON.parse(body); } catch { return result('garbage', 'json', jsonFile, {}, json.text); }
            if (!isPlainObject(parsed)) return result('garbage', 'json', jsonFile, {}, json.text);
        }
        const read = fromObject(parsed);
        if (legacy.missing || legacy.error) return finish(result('ok', 'json', jsonFile, read, json.text));
        const old = parseLegacy(legacy.text);
        return finish(result('ok', 'both', jsonFile, { ...read, record: union(read.record, old.record), problems: [...read.problems, ...old.problems] }, json.text));
    }
    if (legacy.missing) return result('absent', null, jsonFile);
    // an old file that cannot be read (a folder, no permission) reads as garbage too, so the installer leaves it as it is
    if (legacy.error) return result('garbage', 'legacy', legacyFile);
    return result('ok', 'legacy', legacyFile, parseLegacy(legacy.text));
}

// Parent wins: a record holding both reads the parent, and the dropped role is named.
function finish(read: RecordRead): RecordRead
{
    if (read.record.parent && read.record.role)
    {
        read.problems.push(`role '${read.record.role}' dropped - parent is set`);
        read.record.role = null;
        read.record.parentNone = false;
    }
    return read;
}

const foldsCase = () => process.platform === 'win32' || process.platform === 'darwin';
export const low = (text: string, fold = foldsCase()): string => (fold ? text.toLowerCase() : text);

// Whether `folderKey` is at or below `<holderKey>/<entry>` for an entry of `entries` - the two keys real paths, `/`
// separated; lower-cased where the disk folds case. Pure: no file is read (W3).
export function covered(entries: string[] | null | undefined, holderKey: string, folderKey: string, fold = foldsCase()): boolean
{
    const folder = low(folderKey, fold);
    return (entries || []).some((entry) => { const at = low(`${holderKey}/${entry}`, fold); return folder === at || folder.startsWith(`${at}/`); });
}

// The installer's view of a record: { parent, parentNone, role, above, children, ignoredChildren, includedChildren,
// includeAsked, keptFor, ignores: [{ category, name }] } - `children` less every entry at or below an ignored path.
export function viewOf(record: RecordLike): WorkspaceView
{
    const ignores: { category: string; name: string }[] = [];
    for (const [category, names] of Object.entries(record.ignore || {})) for (const name of names) ignores.push({ category, name });
    const ignoredChildren = [...(record.ignoredChildren || [])];
    const children = record.children.filter((c) => !covered(ignoredChildren, '', `/${c}`));
    return { parent: record.parent, parentNone: !!record.parentNone, role: record.role, above: record.above, children, ignoredChildren,
        includedChildren: [...(record.includedChildren || [])], includeAsked: [...(record.includeAsked || [])], keptFor: copyKeptFor(record.keptFor), ignores };
}

// The ignore lines a view keeps for the child `rel`: the `keptFor` entry whose key equals it as `covered` compares paths.
export function keptLinesFor(view: WorkspaceView, rel: string): string[]
{
    const key = Object.keys(view.keptFor || {}).find((k) => low(k) === low(rel));
    return key === undefined ? [] : [...(ownValue(view.keptFor, key) as string[])];
}

// The keptFor value to write, or undefined: each rel's valid lines then its invalid ones; a bad child key is written back whole.
function keptForOut(record: RecordLike, scalar: (key: string) => InvalidEntry | undefined, entries: (key: string) => unknown[], invalid: InvalidEntry[]): unknown
{
    const held = (record.keptFor || {}) as Record<string, string[]>;
    const rels = Object.keys(held);
    for (const i of invalid) if (i.key.startsWith(KEPT_PREFIX) && !rels.includes(i.key.slice(KEPT_PREFIX.length))) rels.push(i.key.slice(KEPT_PREFIX.length));
    const kept: Record<string, unknown> = {};
    for (const rel of rels)
    {
        const key = `${KEPT_PREFIX}${rel}`;
        const lines = ownValue(held, rel) || [];
        if (!lines.length && scalar(key)) { setOwn(kept, rel, (scalar(key) as InvalidEntry).value); continue; }
        const extra = entries(key);
        if (!isKeptChild(rel)) { if (extra.length) setOwn(kept, rel, extra[0]); continue; }
        if (lines.length + extra.length) setOwn(kept, rel, [...lines, ...extra]);
    }
    if (Object.keys(kept).length) return kept;
    return scalar('keptFor') ? (scalar('keptFor') as InvalidEntry).value : undefined;
}

// The object to write: keys in the fixed order (parent or role, above, children, ignore), each invalid value back by its
// shape - a list entry after the valid entries; a scalar or a wrong-typed key as read while the record holds no value for
// that key (a parent excludes any role) - the unknown keys last, empty keys left out, parentNone never written.
export function renderRecord(record: RecordLike, unknown: Record<string, unknown> = {}, invalid: InvalidEntry[] = [], singular = false): Record<string, unknown>
{
    const out: Record<string, unknown> = {};
    const scalar = (key: string): InvalidEntry | undefined => invalid.find((i) => i.key === key && !i.entry);
    const entries = (key: string): unknown[] => invalid.filter((i) => i.key === key && i.entry).map((i) => i.value);
    const badParent = scalar('parent');
    if (record.parent) out.parent = record.parent;
    else if (badParent) out.parent = badParent.value;
    if (!record.parent)
    {
        const badRole = scalar('role');
        if (record.role) out.role = record.role;
        else if (badRole) out.role = badRole.value;
    }
    const badAbove = scalar('above');
    if (record.above) out.above = record.above;
    else if (badAbove) out.above = badAbove.value;
    const children = [...record.children, ...entries('children')];
    const badChildren = scalar('children');
    if (record.children.length === 0 && badChildren) out.children = badChildren.value;
    else if (children.length) out.children = children;
    const ignoredChildren = [...(record.ignoredChildren || []), ...entries('ignoredChildren')];
    const badIgnored = scalar('ignoredChildren');
    if (!(record.ignoredChildren || []).length && badIgnored) out.ignoredChildren = badIgnored.value;
    else if (ignoredChildren.length) out.ignoredChildren = ignoredChildren;
    for (const key of ['includedChildren', 'includeAsked'] as const)
    {
        const list = [...(record[key] || []), ...entries(key)];
        if (!(record[key] || []).length && scalar(key)) out[key] = (scalar(key) as InvalidEntry).value;
        else if (list.length) out[key] = list;
    }
    const keptFor = keptForOut(record, scalar, entries, invalid);
    if (keptFor !== undefined) out.keptFor = keptFor;
    const badIgnore = scalar('ignore');
    const ignored = Object.values(record.ignore).some((names) => names.length);
    if (!ignored && badIgnore) out.ignore = badIgnore.value;
    else
    {
        const ignore: Record<string, unknown> = {};
        const categories = [...Object.keys(record.ignore)];
        for (const i of invalid) if (i.key.startsWith('ignore.') && !categories.includes(i.key.slice(7))) categories.push(i.key.slice(7));
        for (const category of categories)
        {
            const key = `ignore.${category}`;
            const names = record.ignore[category] || [];
            const badList = scalar(key);
            if (names.length === 0 && badList) { ignore[category] = badList.value; continue; }
            const extra = entries(key);
            // an unknown category is one entry of the ignore object: its value is written back whole
            if (!isCategory(category)) { if (extra.length) ignore[category] = extra[0]; continue; }
            const all = [...names, ...extra];
            if (all.length) ignore[category] = all;
        }
        if (Object.keys(ignore).length) out.ignore = singular ? ignore : Object.fromEntries(Object.entries(ignore).map(([k, v]) => [PLURAL[k as keyof typeof PLURAL] || k, v]));
    }
    for (const [key, value] of Object.entries(unknown)) setOwn(out, key, value);
    return out;
}
