// @ts-check
'use strict';
// THE LIBRARY COPY - every skill and agent outside the core, copied into the project per pick.
//
// A plugin skill is locked on (Claude Code's own rule, measured in the 2026-09-24 library test), so
// a project copy is the only thing a project can switch off. Three rules:
//   - IDENTICAL CONTENT IS NOT REWRITTEN, like every other copy the installer makes.
//   - THE STAMP HOLDS THE HASH OF WHAT WAS WRITTEN. A copy whose hash differs from it was edited in
//     the project; update still overwrites it (the stack owns the copy), but says so, and validate
//     reports the drift before any update runs.
//   - A MISSING SOURCE IS REPORTED AND SKIPPED; the copy already there stays.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
// Finder / Explorer litter a working-tree source can hold (release archives never do - it is untracked): never
// copied into a project and never hashed, so it neither ships nor reads as a hand edit (audit 2026-10-08 S8).
const { OS_LITTER } = require('./docs.mts');

/** @typedef {(rel: string, text: string) => string} Render */
/** @typedef {{ keep: (label: string, name: string) => void, update: (label: string, name: string) => void, add: (label: string, name: string) => void }} Report */
/** @typedef {{ kind: 'skills' | 'agents' | 'rules', label: string, name: string, src: string, dst: string, file?: string }} PlanItem */
/**
 * @typedef {object} CopyLibraryOptions
 * @property {string} sourceDir
 * @property {string} skillsDir
 * @property {string} agentsDir
 * @property {string} rulesDir
 * @property {string[] | undefined} [skills]
 * @property {string[] | undefined} [agents]
 * @property {string[] | undefined} [rules]
 * @property {Record<string, Record<string, string> | undefined> | null | undefined} [stamped]
 * @property {Record<string, (text: string) => string> | undefined} [render]
 * @property {((kind: string, name: string) => boolean) | null | undefined} [claims]
 * @property {((line: string) => void) | undefined} [log]
 * @property {((line: string) => void) | undefined} [note]
 * @property {((name: string) => string) | undefined} [ruleAt]
 * @property {Report | null | undefined} [report]
 */

// Every file under `p` as [relative path, content], sorted by path so the hash is stable across
// platforms and directory orders, OS litter left out; one entry for a file; null when absent.
// `render(rel, text)` (optional) gives a file's text as the install writes it - renderSkillFile for a skill - so a hash
// can be taken of what the copy WILL hold; a file it leaves unchanged keeps its own bytes.
/**
 * @param {string} p
 * @param {Render | null} [render]
 * @returns {[string, Buffer][] | null}
 */
function files(p, render = null)
{
    let stat;
    try { stat = fs.statSync(p); } catch { return null; }
    /**
     * @param {string} at
     * @param {string} rel
     * @returns {Buffer}
     */
    const read = (at, rel) =>
    {
        const buf = fs.readFileSync(at);
        if (!render) return buf;
        const text = buf.toString('utf8');
        const next = render(rel, text);
        return next === text ? buf : Buffer.from(next);
    };
    if (stat.isFile()) return [[path.basename(p), read(p, path.basename(p))]];
    /** @type {[string, Buffer][]} */
    const out = [];
    /**
     * @param {string} dir
     * @param {string} rel
     */
    const walk = (dir, rel) =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))
        {
            if (OS_LITTER.has(e.name)) continue;
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) walk(path.join(dir, e.name), r);
            else out.push([r, read(path.join(dir, e.name), r)]);
        }
    };
    walk(p, '');
    return out;
}

/**
 * @param {string} p
 * @param {Render | null} [render]
 * @returns {string | null}
 */
function hashItem(p, render = null)
{
    const list = files(p, render);
    if (!list) return null;
    const h = crypto.createHash('sha256');
    for (const [rel, buf] of list) h.update(`${rel}\0${buf.length}\0`).update(buf);
    return h.digest('hex');
}

// hashItem's single-file formula, over content already in memory - for a NORMALISED comparison
// (library-check.js restores the docs-root placeholder before hashing) where writing a probe file
// to disk just to hash it would be wasted work.
/**
 * @param {string} name
 * @param {Buffer} buf
 * @returns {string}
 */
function hashBuffer(name, buf)
{
    const h = crypto.createHash('sha256');
    return h.update(`${name}\0${buf.length}\0`).update(buf).digest('hex');
}

// The approval stamp's path in a skill's SKILL.md (the user's ruling of 2026-11-03). The source names the root
// `<project root>`, which every host's model fills in; the Claude Code copy gets back `${CLAUDE_PROJECT_DIR}` - the
// text 3.7.1 shipped - which Claude Code substitutes in a SKILL.md alone (a reference file is read as literal text), so
// a session started in a sub-folder still writes the stamp where the dispatch hook reads it. `rel` is the file's path
// inside the skill: only the top-level SKILL.md changes.
const STAMP_NEUTRAL = '`<project root>/<data root>/state/approvals/';
const STAMP_CLAUDE = '`${CLAUDE_PROJECT_DIR}/<data root>/state/approvals/';
/**
 * @param {string} rel
 * @param {string} text
 * @returns {string}
 */
function renderSkillFile(rel, text)
{
    return rel === 'SKILL.md' ? text.split(STAMP_NEUTRAL).join(STAMP_CLAUDE) : text;
}

// Write each file of an installed tree whose rendered text differs from what the copy holds.
/**
 * @param {string} dir
 * @param {Render} render
 */
function renderTree(dir, render)
{
    for (const [rel, buf] of files(dir) || [])
    {
        const text = buf.toString('utf8');
        const next = render(rel, text);
        if (next !== text) fs.writeFileSync(path.join(dir, rel), next);
    }
}

// An agent is a folder in the project, `<name>/<name>.md` (the source stays the flat `<name>.md`), so the project links it
// like a skill; its hash is the folder's, which equals the flat file's.
// Rules are a third kind, a single file: no plugin ever carries one (there is no plugin
// route for a rule), so every rule is always a library copy, on every route.
// `render` maps `<kind>/<name>` of a single-file item to a function of its source text: the copy is
// compared with, and written as, the rendered text - so a copy the installer itself substitutes into
// (alfred-docs-root's `__DOCS_ROOT__`) is rewritten only when the substitution changes it.
// `claims(kind, name)` (M3) says whether the stack may treat a same-named copy it holds no hash for as its own
// - the caller knows the stamp's picks and which names only the stack uses. One it cannot claim is the
// project's: kept byte for byte, named once with the `!!` marker every update body surfaces, never recorded
// (`foreign` lists it for the stamp's picks), so the next run finds it unclaimed again. No `claims` is the old
// behaviour: every copy is the stack's.
/**
 * @param {CopyLibraryOptions} options
 * @returns {{ skills: Record<string, string | null>, agents: Record<string, string | null>, rules: Record<string, string | null>, foreign: string[] }}
 */
function copyLibrary({ sourceDir, skillsDir, agentsDir, rulesDir, skills = [], agents = [], rules = [], stamped = null, render = {}, claims = null,
    log = () => {}, note = () => {}, ruleAt = (name) => path.join(rulesDir, `${name}.md`), report = null })
{
    /** @type {{ skills: Record<string, string | null>, agents: Record<string, string | null>, rules: Record<string, string | null>, foreign: string[] }} */
    const out = { skills: {}, agents: {}, rules: {}, foreign: [] };
    /** @type {PlanItem[]} */
    const plan = [
        ...skills.map((name) => ({ kind: /** @type {const} */ ('skills'), label: 'skill', name, src: path.join(sourceDir, 'stack', 'skills', name), dst: path.join(skillsDir, name) })),
        ...agents.map((name) => ({ kind: /** @type {const} */ ('agents'), label: 'agent', name, src: path.join(sourceDir, 'stack', 'agents', `${name}.md`), dst: path.join(agentsDir, name), file: `${name}.md` })),
        ...rules.map((name) => ({ kind: /** @type {const} */ ('rules'), label: 'rule', name, src: path.join(sourceDir, 'stack', 'rules', `${name}.md`), dst: ruleAt(name) })),
    ];
    for (const item of plan)
    {
        const renderer = render[`${item.kind}/${item.name}`];
        /** @type {Buffer | null} */
        let body = null;
        if (renderer) { try { body = Buffer.from(renderer(fs.readFileSync(item.src, 'utf8'))); } catch { body = null; } }
        const tree = item.kind === 'skills' ? renderSkillFile : null;
        const want = body ? hashBuffer(item.file || path.basename(item.dst), body) : hashItem(item.src, tree);
        if (!want) { note(`${item.label} '${item.name}' not found in the stack source`); continue; }
        const have = hashItem(item.dst);
        if (have === want) { out[item.kind][item.name] = want; continue; }
        const was = stamped && stamped[item.kind] ? /** @type {Record<string, string>} */ (stamped[item.kind])[item.name] : undefined;
        if (have && !was && claims && !claims(item.kind, item.name))
        {
            log(`  !! ${item.label} kept: ${item.name} - a project ${item.label} of that name the stamp does not record, so it is yours; the stack's ${item.name} is not installed here - rename or remove yours, then /alfred-code:configure adds it`);
            out.foreign.push(item.name);
            if (report) report.keep(item.label, item.name);
            continue;
        }
        if (have && was && have !== was) log(`  overwriting a hand-edited copy: ${item.label} ${item.name}`);
        else if (have && !was && claims) log(`  taking over a copy the stamp did not record: ${item.label} ${item.name} - its heading or name is the stack's`);
        const via = (() => { try { return fs.lstatSync(item.dst).isSymbolicLink() && fs.realpathSync(item.dst); } catch { return null; } })();   // a link into this project's store: refresh the item there
        if (via && via.startsWith(path.join(fs.realpathSync(path.join(item.dst, '..', '..', '..')), '.alfred', 'stack') + path.sep)) item.dst = via;
        fs.rmSync(item.dst, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(item.dst), { recursive: true });
        if (item.file) fs.mkdirSync(item.dst, { recursive: true });
        if (body) fs.writeFileSync(item.file ? path.join(item.dst, item.file) : item.dst, body);
        else if (item.file) fs.copyFileSync(item.src, path.join(item.dst, item.file));
        else
        {
            fs.cpSync(item.src, item.dst, { recursive: true, filter: (from) => !OS_LITTER.has(path.basename(from)) });
            if (tree) renderTree(item.dst, tree);
        }
        out[item.kind][item.name] = hashItem(item.dst);
        if (report) (have ? report.update : report.add)(item.label, item.name);
        log(`${item.label} [library]: ${item.name}`);
    }
    return out;
}

module.exports = { hashItem, hashBuffer, copyLibrary, renderSkillFile };
