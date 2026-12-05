// @ts-check
'use strict';
// ENGINE - the one reader of a project's workspace record (spec: the workspace.json design, 2026-11-10). Copied beside
// layout.js on both routes and required by the installer, so it needs nothing but Node's own modules.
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
const fs = require('node:fs');
const path = require('node:path');

/** @typedef {'root' | 'standalone'} Role */
/** @typedef {{ key: string, value: unknown, entry?: true }} InvalidEntry */
/**
 * @typedef {object} WorkspaceRecord
 * @property {string | null} parent
 * @property {Role | null} role
 * @property {string | null} above
 * @property {string[]} children
 * @property {string[]} ignoredChildren
 * @property {string[]} includedChildren
 * @property {string[]} includeAsked
 * @property {Record<string, string[]>} keptFor
 * @property {Record<string, string[]>} ignore
 * @property {boolean} parentNone
 */
/**
 * @typedef {object} WorkspaceView
 * @property {string | null} parent
 * @property {boolean} parentNone
 * @property {string | null} role
 * @property {string | null} above
 * @property {string[]} children
 * @property {string[]} ignoredChildren
 * @property {string[]} includedChildren
 * @property {string[]} includeAsked
 * @property {Record<string, string[]>} keptFor
 * @property {{ category: string, name: string }[]} ignores
 */
/** @typedef {{ kind: 'blank' } | { kind: 'comment', line: string } | { kind: 'parent-none', line: string } | { kind: 'parent', value: string, line: string } | { kind: 'role', value: Role, line: string } | { kind: 'above', value: string, line: string } | { kind: 'child', value: string, line: string } | { kind: 'ignore', category: string, name: string, line: string } | { kind: 'unknown', line: string }} LegacyEntry */
/** @typedef {{ record: WorkspaceRecord, unknown: Record<string, unknown>, invalid: InvalidEntry[], problems: string[], plural: boolean }} ObjectRead */
/** @typedef {{ state: 'ok' | 'garbage' | 'absent', source: 'json' | 'both' | 'legacy' | null, file: string, singular: boolean, record: WorkspaceRecord, unknown: Record<string, unknown>, invalid: InvalidEntry[], problems: string[], text: string | null }} RecordRead */
/** @typedef {{ text: string, missing?: undefined, error?: undefined } | { missing: true, text?: undefined, error?: undefined } | { error: true, text?: undefined, missing?: undefined }} TextRead */
/** @typedef {Omit<WorkspaceRecord, 'keptFor' | 'role'> & { keptFor: Record<string, unknown>, role: string | null }} RecordLike */
/** @typedef {'children' | 'ignoredChildren' | 'includedChildren' | 'includeAsked'} ChildListKey */

const JSON_NAME = 'workspace.json';
const LEGACY_NAME = 'workspace';
const LOCK_NAME = 'workspace.lock';
const CATEGORIES = Object.freeze(['skill', 'agent', 'rule', 'hook', 'plugin', 'env', 'mcp', 'secret', 'doc', 'instructions']);
const ROOT_ONLY = Object.freeze(['docs', 'memory']);
const PLURAL = Object.freeze({ __proto__: null, skill: 'skills', agent: 'agents', rule: 'rules', hook: 'hooks', plugin: 'plugins' });
const SINGULAR = { __proto__: null, ...Object.fromEntries(Object.entries(PLURAL).map(([one, many]) => [many, one])) };

const PARENT_RE = /^\.\.(\/\.\.)*$/;
const NAME_RE = /^[A-Za-z0-9._-]+$/;
const KEPT_PREFIX = 'keptFor.';
const CHILD_LISTS = /** @type {Readonly<Record<string, string>>} */ (Object.freeze({ children: 'child', ignoredChildren: 'ignored child', includedChildren: 'included child', includeAsked: 'include-asked child' }));
const PATH_NAME_RE = /^[A-Za-z0-9._\/-]+$/;
/** @param {string} value */
const segmentsOk = (value) => value.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isChildPath(value)
{
    return typeof value === 'string' && value !== '' && !value.startsWith('/') && !/[:\\]/.test(value) && segmentsOk(value);
}

/**
 * @param {string | undefined} category
 * @param {unknown} name
 */
function isIgnoreName(category, name)
{
    if (!CATEGORIES.includes(/** @type {string} */ (category)) || typeof name !== 'string') return false;
    if (NAME_RE.test(name)) return true;
    return (category === 'doc' || category === 'instructions') && PATH_NAME_RE.test(name) && segmentsOk(name);
}

// An ignore entry the record can hold: a category's name, or the fixed `docs root` / `memory root`.
/**
 * @param {string | undefined} category
 * @param {unknown} name
 */
function isIgnoreEntry(category, name)
{
    if (ROOT_ONLY.includes(/** @type {string} */ (category))) return name === 'root';
    return isIgnoreName(category, name);
}

// A keptFor line: '<category> <name>', one space, a valid ignore entry.
/** @param {unknown} line */
function isKeptLine(line)
{
    if (typeof line !== 'string') return false;
    const [category, name, ...more] = line.split(' ');
    return more.length === 0 && isIgnoreEntry(category, name);
}

// A keptFor key is a child path that is no prototype hole, and is read and set as an OWN key only: `constructor`,
// `toString` and `hasOwnProperty` pass isChildPath and would else read the inherited member.
/** @param {string} rel */
const isKeptChild = (rel) => isChildPath(rel) && rel !== '__proto__';
/**
 * @param {Record<string, string[]>} map
 * @param {string} key
 * @returns {string[] | undefined}
 */
const ownValue = (map, key) => (Object.hasOwn(map, key) ? map[key] : undefined);
/**
 * @param {Record<string, unknown>} map
 * @param {string} key
 * @param {unknown} value
 */
const setOwn = (map, key, value) => Object.defineProperty(map, key, { value, enumerable: true, writable: true, configurable: true });

/**
 * @param {Record<string, unknown> | null | undefined} keptFor
 * @returns {Record<string, string[]>}
 */
const copyKeptFor = (keptFor) => Object.fromEntries(Object.entries(keptFor || {}).map(([rel, lines]) => [rel, [.../** @type {string[]} */ (lines)]]));

/** @param {string} category */
const isCategory = (category) => CATEGORIES.includes(category) || ROOT_ONLY.includes(category);
/**
 * @param {unknown} v
 * @returns {v is string}
 */
const isParent = (v) => typeof v === 'string' && PARENT_RE.test(v);
/**
 * @param {unknown} v
 * @returns {v is Role}
 */
const isRole = (v) => v === 'root' || v === 'standalone';
/**
 * @param {unknown} v
 * @returns {v is string}
 */
const isAbove = (v) => v === 'none' || isParent(v);
/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v */
const shown = (v) => (typeof v === 'string' ? `'${v}'` : JSON.stringify(v));

/** @returns {WorkspaceRecord} */
function emptyRecord()
{
    return { parent: null, role: null, above: null, children: [], ignoredChildren: [], includedChildren: [], includeAsked: [], keptFor: {}, ignore: {}, parentNone: false };
}

/**
 * @param {WorkspaceRecord} record
 * @param {string} category
 * @param {string} name
 */
function addIgnore(record, category, name)
{
    const list = record.ignore[category] || (record.ignore[category] = []);
    if (!list.includes(name)) list.push(name);
}

// ------------------------------------------------------------------ the old line file

// One line as an entry: the keyword's value is the text after it and its separators, inner whitespace kept - a child
// folder named `a  b` must read back as itself, or the back-reference never matches the real folder (R062).
/**
 * @param {string} raw
 * @returns {LegacyEntry}
 */
function parseLine(raw)
{
    const line = raw.trim();
    if (line === '') return { kind: 'blank' };
    if (line.startsWith('#')) return { kind: 'comment', line };
    const [word, ...rest] = /** @type {[string, ...string[]]} */ (line.split(/\s+/));
    const value = line.slice(word.length).replace(/^\s+/, '');
    if (word === 'parent')
    {
        if (value === 'none') return { kind: 'parent-none', line };
        if (isParent(value)) return { kind: 'parent', value, line };
    }
    else if (word === 'role' && isRole(value)) return { kind: 'role', value, line };
    else if (word === 'above' && isAbove(value)) return { kind: 'above', value, line };
    else if (word === 'child' && isChildPath(value)) return { kind: 'child', value, line };
    else if (word === 'ignore' && rest.length === 2 && isIgnoreEntry(rest[0], rest[1])) return { kind: 'ignore', category: /** @type {string} */ (rest[0]), name: /** @type {string} */ (rest[1]), line };
    return { kind: 'unknown', line };
}

/**
 * @param {LegacyEntry} e
 * @returns {string | null}
 */
const dedupeKey = (e) => (e.kind === 'parent' || e.kind === 'parent-none' ? 'parent'
    : e.kind === 'role' || e.kind === 'above' ? e.kind
    : e.kind === 'child' ? `child ${e.value}`
    : e.kind === 'ignore' ? `ignore ${e.category} ${e.name}` : null);

// The old file's text as a record. A leading BOM is dropped and CRLF reads as LF; a duplicate entry keeps its first
// spelling; a second, different parent line is named, never silently chosen. A comment or a line the grammar does not
// read is named as not carried into workspace.json.
/**
 * @param {unknown} text
 * @returns {{ record: WorkspaceRecord, problems: string[] }}
 */
function parseLegacy(text)
{
    const record = emptyRecord();
    /** @type {string[]} */
    const problems = [];
    /** @type {Map<string | null, string>} */
    const seen = new Map();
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
/**
 * @param {Record<string, unknown>} obj
 * @returns {ObjectRead}
 */
function fromObject(obj)
{
    const record = emptyRecord();
    /** @type {Record<string, unknown>} */
    const unknown = {};
    /** @type {InvalidEntry[]} */
    const invalid = [];
    /** @type {string[]} */
    const problems = [];
    /**
     * @param {string} key
     * @param {unknown} value
     * @param {string} label
     * @param {boolean} [entry]
     * @param {string} [named]
     */
    const bad = (key, value, label, entry = false, named = `${label} ${shown(value)}`) =>
    {
        invalid.push(entry ? { key, value, entry: true } : { key, value });
        problems.push(`invalid ${named} kept, not applied`);
    };
    for (const [key, value] of Object.entries(obj))
    {
        if (key === 'parent') { if (isParent(value)) record.parent = value; else bad('parent', value, 'parent'); }
        else if (key === 'role') { if (isRole(value)) record.role = value; else bad('role', value, 'role'); }
        else if (key === 'above') { if (isAbove(value)) record.above = value; else bad('above', value, 'above'); }
        else if (CHILD_LISTS[key])
        {
            // W3: the paths below a root the workspace ignores read by the children's rules
            const [list, label] = [record[/** @type {ChildListKey} */ (key)], /** @type {string} */ (CHILD_LISTS[key])];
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
                    const list = /** @type {string[]} */ (record.keptFor[rel]);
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
        else { unknown[key] = value; problems.push(`unknown key '${key}' kept`); }
    }
    return { record, unknown, invalid, problems, plural: Object.keys(obj.ignore || {}).some((key) => SINGULAR[key]) };
}

// The union of the JSON's record and the old file's: the JSON's scalars win, its list entries come first.
/**
 * @param {WorkspaceRecord} json
 * @param {WorkspaceRecord} legacy
 * @returns {WorkspaceRecord}
 */
function union(json, legacy)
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

/**
 * @param {string} file
 * @returns {TextRead}
 */
const readText = (file) =>
{
    try { return { text: fs.readFileSync(file, 'utf8') }; }
    catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT' ? { missing: true } : { error: true }; }
};

// The record a data-root folder holds: { state, source, file, record, unknown, invalid, problems, text }.
// `file` is workspace.json's path when it exists or neither file does, else the old file's; `text` is workspace.json's
// text as read (a BOM kept), for the writer's shape.
/** @param {string} dir */
function readRecord(dir)
{
    const jsonFile = path.join(dir, JSON_NAME);
    const legacyFile = path.join(dir, LEGACY_NAME);
    const json = readText(jsonFile);
    const legacy = readText(legacyFile);
    /**
     * @param {RecordRead['state']} state
     * @param {RecordRead['source']} source
     * @param {string} file
     * @param {Partial<ObjectRead>} [read]
     * @param {string | null} [text]
     * @returns {RecordRead}
     */
    const result = (state, source, file, read = {}, text = null) => ({
        state, source, file, singular: state === 'ok' && !read.plural,
        record: read.record || emptyRecord(), unknown: read.unknown || {}, invalid: read.invalid || [], problems: read.problems || [], text,
    });
    if (json.error) return result('garbage', 'json', jsonFile);
    if (!json.missing)
    {
        const body = json.text.replace(/^\uFEFF/, '');
        /** @type {Record<string, unknown>} */
        let parsed = {};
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
/** @param {RecordRead} read */
function finish(read)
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
/**
 * @param {string} text
 * @param {boolean} [fold]
 */
const low = (text, fold = foldsCase()) => (fold ? text.toLowerCase() : text);

// Whether `folderKey` is at or below `<holderKey>/<entry>` for an entry of `entries` - the two keys real paths, `/`
// separated; lower-cased where the disk folds case. Pure: no file is read (W3).
/**
 * @param {string[] | null | undefined} entries
 * @param {string} holderKey
 * @param {string} folderKey
 * @param {boolean} [fold]
 * @returns {boolean}
 */
function covered(entries, holderKey, folderKey, fold = foldsCase())
{
    const folder = low(folderKey, fold);
    return (entries || []).some((entry) => { const at = low(`${holderKey}/${entry}`, fold); return folder === at || folder.startsWith(`${at}/`); });
}

// The installer's view of a record: { parent, parentNone, role, above, children, ignoredChildren, includedChildren,
// includeAsked, keptFor, ignores: [{ category, name }] } - `children` less every entry at or below an ignored path.
/**
 * @param {RecordLike} record
 * @returns {WorkspaceView}
 */
function viewOf(record)
{
    /** @type {{ category: string, name: string }[]} */
    const ignores = [];
    for (const [category, names] of Object.entries(record.ignore || {})) for (const name of names) ignores.push({ category, name });
    const ignoredChildren = [...(record.ignoredChildren || [])];
    const children = record.children.filter((c) => !covered(ignoredChildren, '', `/${c}`));
    return { parent: record.parent, parentNone: !!record.parentNone, role: record.role, above: record.above, children, ignoredChildren,
        includedChildren: [...(record.includedChildren || [])], includeAsked: [...(record.includeAsked || [])], keptFor: copyKeptFor(record.keptFor), ignores };
}

// The ignore lines a view keeps for the child `rel`: the `keptFor` entry whose key equals it as `covered` compares paths.
/**
 * @param {WorkspaceView} view
 * @param {string} rel
 * @returns {string[]}
 */
function keptLinesFor(view, rel)
{
    const key = Object.keys(view.keptFor || {}).find((k) => low(k) === low(rel));
    return key === undefined ? [] : [.../** @type {string[]} */ (ownValue(view.keptFor, key))];
}

// The keptFor value to write, or undefined: each rel's valid lines then its invalid ones; a bad child key is written back whole.
/**
 * @param {RecordLike} record
 * @param {(key: string) => InvalidEntry | undefined} scalar
 * @param {(key: string) => unknown[]} entries
 * @param {InvalidEntry[]} invalid
 */
function keptForOut(record, scalar, entries, invalid)
{
    const held = /** @type {Record<string, string[]>} */ (record.keptFor || {});
    const rels = Object.keys(held);
    for (const i of invalid) if (i.key.startsWith(KEPT_PREFIX) && !rels.includes(i.key.slice(KEPT_PREFIX.length))) rels.push(i.key.slice(KEPT_PREFIX.length));
    /** @type {Record<string, unknown>} */
    const kept = {};
    for (const rel of rels)
    {
        const key = `${KEPT_PREFIX}${rel}`;
        const lines = ownValue(held, rel) || [];
        if (!lines.length && scalar(key)) { setOwn(kept, rel, /** @type {InvalidEntry} */ (scalar(key)).value); continue; }
        const extra = entries(key);
        if (!isKeptChild(rel)) { if (extra.length) setOwn(kept, rel, extra[0]); continue; }
        if (lines.length + extra.length) setOwn(kept, rel, [...lines, ...extra]);
    }
    if (Object.keys(kept).length) return kept;
    return scalar('keptFor') ? /** @type {InvalidEntry} */ (scalar('keptFor')).value : undefined;
}

// The object to write: keys in the fixed order (parent or role, above, children, ignore), each invalid value back by its
// shape - a list entry after the valid entries; a scalar or a wrong-typed key as read while the record holds no value for
// that key (a parent excludes any role) - the unknown keys last, empty keys left out, parentNone never written.
/**
 * @param {RecordLike} record
 * @param {Record<string, unknown>} [unknown]
 * @param {InvalidEntry[]} [invalid]
 * @param {boolean} [singular]
 * @returns {Record<string, unknown>}
 */
function renderRecord(record, unknown = {}, invalid = [], singular = false)
{
    /** @type {Record<string, unknown>} */
    const out = {};
    /** @param {string} key */
    const scalar = (key) => invalid.find((i) => i.key === key && !i.entry);
    /** @param {string} key */
    const entries = (key) => invalid.filter((i) => i.key === key && i.entry).map((i) => i.value);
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
    for (const key of /** @type {const} */ (['includedChildren', 'includeAsked']))
    {
        const list = [...(record[key] || []), ...entries(key)];
        if (!(record[key] || []).length && scalar(key)) out[key] = /** @type {InvalidEntry} */ (scalar(key)).value;
        else if (list.length) out[key] = list;
    }
    const keptFor = keptForOut(record, scalar, entries, invalid);
    if (keptFor !== undefined) out.keptFor = keptFor;
    const badIgnore = scalar('ignore');
    const ignored = Object.values(record.ignore).some((names) => names.length);
    if (!ignored && badIgnore) out.ignore = badIgnore.value;
    else
    {
        /** @type {Record<string, unknown>} */
        const ignore = {};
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
        if (Object.keys(ignore).length) out.ignore = singular ? ignore : Object.fromEntries(Object.entries(ignore).map(([k, v]) => [PLURAL[/** @type {keyof typeof PLURAL} */ (k)] || k, v]));
    }
    for (const [key, value] of Object.entries(unknown)) out[key] = value;
    return out;
}

module.exports = {
    JSON_NAME, LEGACY_NAME, LOCK_NAME, CATEGORIES, PLURAL, PARENT_RE,
    isChildPath, isIgnoreName, isIgnoreEntry, emptyRecord, parseLegacy, readRecord, viewOf, renderRecord, covered, keptLinesFor, low,
};
