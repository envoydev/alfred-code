// @ts-check
'use strict';
// Layered native rules: each picked rule is written to `.claude/rules/<name>.md` with a marker line, so Claude Code loads
// it itself. The store (`.alfred/stack/rules`) stays the source. A file without the marker is the user's and is never
// touched; a marked one is the stack's, rewritten when the store text moves and removed when the rule is no longer picked.
const fs = require('node:fs');
const path = require('node:path');
const links = require('./links.js');
const { MARKER, CHILD_WINS_LINE, RULES_DIR_PARTS, AWARENESS_FILE, FRONTMATTER_FENCE, RULE_PICK, LOG, REMOVED_WHY } = require('./native-rules-constants.mts');

/** @typedef {import('node:fs').Stats} Stats */
/** @typedef {(line: string) => void} Log */
/** @typedef {{ written: string[], updated: string[], kept: string[] }} NativeWrite */
/** @typedef {{ rules?: Record<string, unknown> } | null | undefined} RuleLibrary */

/** @param {string} projectRoot */
const rulesDirOf = (projectRoot) => path.join(projectRoot, ...RULES_DIR_PARTS);
/**
 * @param {string} file
 * @returns {Stats | null}
 */
const lstatOf = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) || null;
/**
 * @param {string} file
 * @returns {string | null}
 */
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
/** @param {string} text */
const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

// Where the text after the frontmatter starts (0 with none): the index just past the closing fence line and its line end.
/**
 * @param {string} text
 * @returns {number}
 */
function bodyStart(text)
{
    const eol = eolOf(text);
    if (!text.startsWith(`${FRONTMATTER_FENCE}${eol}`)) return 0;
    const close = text.indexOf(`${eol}${FRONTMATTER_FENCE}`, FRONTMATTER_FENCE.length);
    if (close === -1) return 0;
    const afterFence = close + eol.length + FRONTMATTER_FENCE.length;
    if (afterFence === text.length) return -1;   // the fence ends the text: the body starts after a line end the text lacks
    return text.startsWith(eol, afterFence) ? afterFence + eol.length : 0;
}

// `line` as the first line after the frontmatter, in the text's own line ending; the text as it is when it is there already.
/**
 * @param {string} text
 * @param {string} line
 * @returns {string}
 */
function withLineAfterFrontmatter(text, line)
{
    const eol = eolOf(text);
    const start = bodyStart(text);
    if (start === -1) return `${text}${eol}${line}${eol}`;
    if (text.startsWith(`${line}${eol}`, start) || text.slice(start) === line) return text;
    return `${text.slice(0, start)}${line}${eol}${text.slice(start)}`;
}

/** @param {string} text */
const withMarker = (text) => withLineAfterFrontmatter(text, MARKER);

/**
 * @param {unknown} text
 * @returns {boolean}
 */
function hasMarker(text)
{
    if (typeof text !== 'string') return false;
    const start = bodyStart(text);
    if (start === -1) return false;
    const eol = eolOf(text);
    return text.startsWith(`${MARKER}${eol}`, start) || text.slice(start) === MARKER;
}

// The rule names an ordinary pick list holds: `rule/<name>` (the card's spelling) and `rule <name>` (stamp.js readOwnPicks).
/** @param {string[] | null | undefined} picks */
const ruleNamesOf = (picks) => (picks || []).map((p) => RULE_PICK.exec(p)).filter(Boolean).map((m) => /** @type {string} */ (/** @type {RegExpExecArray} */ (m)[1]));

// The rules this project writes natively: a root or standalone project takes every library rule except one only a member
// picked; a child takes its own rule picks that no chain root above holds natively.
// `child` defaults to a non-empty `chainRoots`; a joined child whose chain is unreadable passes it true.
/**
 * @param {{ projectRoot: string, library?: RuleLibrary, ownPicks?: string[], memberPicks?: string[], chainRoots?: string[], child?: boolean }} options
 * @returns {string[]}
 */
function nativeNames({ projectRoot, library, ownPicks = [], memberPicks = [], chainRoots = [], child = chainRoots.length > 0 })
{
    const own = ruleNamesOf(ownPicks);
    if (child)
        return [...new Set(own)].filter((name) => !chainRoots.some((root) => lstatOf(path.join(rulesDirOf(root), `${name}.md`))));
    const memberOnly = new Set(ruleNamesOf(memberPicks).filter((name) => !own.includes(name)));
    return Object.keys((library && library.rules) || {}).filter((name) => !memberOnly.has(name));
}

// Writes `.claude/rules/<name>.md` = withMarker(store text), only when the bytes differ. A target without the marker, or a
// link, is the user's: kept and named. A name with no store text is skipped.
/**
 * @param {{ projectRoot: string, names: string[], sourceOf: (name: string) => string | null, log?: Log }} options
 * @returns {NativeWrite}
 */
function writeNative({ projectRoot, names, sourceOf, log = () => {} })
{
    /** @type {NativeWrite} */
    const out = { written: [], updated: [], kept: [] };
    for (const name of names)
    {
        const source = sourceOf(name);
        const stackText = source ? readText(source) : null;
        if (stackText === null) continue;
        const target = path.join(rulesDirOf(projectRoot), `${name}.md`);
        const want = withMarker(stackText);
        const at = lstatOf(target);
        if (at && (at.isSymbolicLink() || !at.isFile() || !hasMarker(readText(target))))
        {
            out.kept.push(name);
            log(LOG.keptUnmarked(name));
            continue;
        }
        if (at && readText(target) === want) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, want);
        (at ? out.updated : out.written).push(name);
    }
    return out;
}

// Removes each marked `.claude/rules/*.md` not in `keep`. In a child also each `<childName>.<rule>.md` of a shipped rule that
// carries the marker or holds the stack's own text; one at any other text is the user's: kept and named.
/**
 * @param {{ projectRoot: string, keep: string[], childName?: string | null | undefined, shipped: string[], sourceOf: (name: string) => string | null, generated?: string[], own?: string[], log?: Log }} options
 * @returns {{ removed: string[], kept: string[] }}
 */
function pruneNative({ projectRoot, keep, childName, shipped, sourceOf, generated = [], own = [], log = () => {} })
{
    // `own` (filled for the caller): an unmarked file that is no child copy and no generated rule - the user's, left alone and only counted.
    /** @type {{ removed: string[], kept: string[] }} */
    const out = { removed: [], kept: [] };
    const dir = rulesDirOf(projectRoot);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return out; }
    /** @param {string} rule */
    const stackTextOf = (rule) => { const source = sourceOf(rule); return source ? readText(source) : null; };
    /**
     * @param {string} file
     * @param {string} name
     * @param {string} why
     */
    const remove = (file, name, why) => { fs.unlinkSync(path.join(dir, file)); out.removed.push(name); log(LOG.removed(name, why)); };
    for (const file of files)
    {
        const name = file.slice(0, -3);
        const at = lstatOf(path.join(dir, file));
        if (!at || !at.isFile()) continue;
        const text = readText(path.join(dir, file));
        const childRule = childName && shipped.find((rule) => name === `${childName}.${rule}`);
        if (hasMarker(text)) { if (!keep.includes(name)) remove(file, name, REMOVED_WHY.unpicked); continue; }
        if (!childRule) { if (!generated.includes(name)) own.push(name); continue; }
        const stackText = stackTextOf(childRule);
        if (stackText !== null && text === stackText) remove(file, name, REMOVED_WHY.childCopy);
        else { out.kept.push(name); log(LOG.keptChildCopy(name)); }
    }
    return out;
}

// Uninstall: every marked file in `.claude/rules` goes (it is the stack's text); an unmarked one is the user's and stays.
/**
 * @param {{ projectRoot: string, log?: Log }} options
 * @returns {string[]}
 */
function removeNative({ projectRoot, log = () => {} })
{
    /** @type {string[]} */
    const removed = [];
    const dir = rulesDirOf(projectRoot);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return removed; }
    for (const file of files)
    {
        const at = lstatOf(path.join(dir, file));
        if (!at || !at.isFile() || !hasMarker(readText(path.join(dir, file)))) continue;
        fs.unlinkSync(path.join(dir, file));
        removed.push(file.slice(0, -3));
        log(`  rule removed: ${file.slice(0, -3)} (native)`);
    }
    return removed;
}

// A root whose record lists a child: its awareness rule carries the child-wins line after the frontmatter; with no child
// the line goes. True when the file changed. The capture's writer (awareness-state.js) writes the same bytes.
/**
 * @param {{ projectRoot: string, hasChildren: boolean }} options
 * @returns {boolean}
 */
function ensureChildWins({ projectRoot, hasChildren })
{
    const file = path.join(rulesDirOf(projectRoot), AWARENESS_FILE);
    const text = readText(file);
    if (text === null || !/** @type {Stats} */ (lstatOf(file)).isFile()) return false;
    let next = text;
    if (hasChildren) next = withLineAfterFrontmatter(text, CHILD_WINS_LINE);
    else
    {
        const eol = eolOf(text);
        const start = bodyStart(text);
        if (start >= 0 && text.startsWith(`${CHILD_WINS_LINE}${eol}`, start)) next = `${text.slice(0, start)}${text.slice(start + CHILD_WINS_LINE.length + eol.length)}`;
    }
    if (next === text) return false;
    fs.writeFileSync(file, next);
    return true;
}

// One run's pass over a project: the child-wins line, then the native files of the rules this project picks, then the prune.
// `child` is null for a root or standalone project, else { holders: the chain roots, parentLines: the lines it inherits }.
/** @param {{ projectRoot: string, rulesDir: string, child: { holders: string[], parentLines: string[] } | null, listedRules: string[], heldRules: string[], library: RuleLibrary, shippedRules: string[], hasChildren: boolean, generated?: string[], log?: Log }} options */
function syncNative({ projectRoot, rulesDir, child, listedRules, heldRules, library, shippedRules, hasChildren, generated = [], log = () => {} })
{
    ensureChildWins({ projectRoot, hasChildren });
    if (rulesDir !== links.storeOf(projectRoot, 'rules')) return { written: [], updated: [], kept: [], removed: [], names: [] };   // the store was not made: rules stay in .claude
    const chainRoots = child ? child.holders : [];
    const inherited = new Set(child ? child.parentLines.filter((l) => l.startsWith('rule ')).map((l) => l.slice(5)) : []);
    const stores = [rulesDir, ...chainRoots.map((root) => links.storeOf(root, 'rules'))];
    /** @param {string} name */
    const sourceOf = (name) => stores.map((dir) => path.join(dir, `${name}.md`)).find((file) => fs.existsSync(file)) || null;
    const names = nativeNames({ projectRoot, library, chainRoots, child: Boolean(child),
        ownPicks: listedRules.filter((name) => !inherited.has(name)).map((name) => `rule/${name}`), memberPicks: heldRules.map((name) => `rule/${name}`) });
    const wrote = writeNative({ projectRoot, names, sourceOf, log });
    /** @type {string[]} */
    const own = [];
    const pruned = pruneNative({ projectRoot, keep: names, childName: child ? path.basename(projectRoot) : null, shipped: shippedRules, sourceOf, generated, own, log });
    return { ...wrote, removed: pruned.removed, kept: [...wrote.kept, ...pruned.kept, ...own], names };
}

module.exports = { syncNative, MARKER, CHILD_WINS_LINE, withMarker, hasMarker, nativeNames, writeNative, pruneNative, removeNative, ensureChildWins };
