// @ts-check
'use strict';
// The root's installer side of the keep (workspace-child-stacks): it reads the workspace records at and below a root for what
// the root keeps for each set-aside child, and writes back the lines a run changed. The rules are pure, in
// scripts/workspace-include/keep.mts and select.mts. This file requires workspace.js, so workspace.js requires it only inside
// a function.

const path = require('node:path');
const ws = /** @type {WorkspaceModule} */ (/** @type {unknown} */ (require('./workspace.js')));
const stamp = require('./stamp-command.mts');
const recordFile = require('../../stack/hooks/workspace-file.mts');
const keep = require('../workspace-include/keep.mts');
const select = require('../workspace-include/select.mts');

/** @typedef {NodeJS.ProcessEnv} Env */
/** @typedef {ReturnType<typeof import('./workspace.js').readWorkspace>} WorkspaceRead */
/** @typedef {ReturnType<typeof import('./workspace.js').subtree>} SubtreeRows */
/** @typedef {Parameters<typeof keep.settleKept>[0]} SettleInput */
/** @typedef {{ category: string, name: string }} IgnoreEntry */
/** @typedef {{ root: string, dataRoot?: string | undefined, keptFor: Record<string, string[]> }} Rewrite */
/** @typedef {{ storeLines: string[], rewrite: Rewrite[], notes: string[] }} KeepRead */
/** @typedef {{ env?: Env | undefined, dataRoot?: string | undefined, log?: ((line: string) => void) | undefined }} BelowOptions */
/** @typedef {{ projectRoot: string, dataRoot?: string | undefined, env?: Env | undefined, log?: ((line: string) => void) | undefined, ownLines: string[], priorOwn?: string[] | null | undefined, priorKept?: string[] | undefined, renamed?: SettleInput['renamed'], retired?: SettleInput['retired'] }} ReadKeepArgs */
/**
 * What workspace.js hands over, as far as this file reads it.
 * @typedef {object} WorkspaceModule
 * @property {(projectRoot: string, opts?: { env?: Env | undefined, dataRoot?: string | undefined }) => WorkspaceRead} readWorkspace
 * @property {(projectRoot: string, opts?: { env?: Env | undefined, maxDepth?: number, log?: (line: string) => void }) => SubtreeRows} subtree
 * @property {(projectRoot: string, mutate: (record: { keptFor: unknown }) => unknown, opts?: { dataRoot?: string | undefined, runRoot?: string, plural?: boolean, log?: (line: string) => void }) => { ok: boolean, why?: string }} writeWorkspace
 */

const quiet = () => {};
// A kept key is compared with a child the way the hook's `keptLinesFor` does: case folded where the disk folds it.
/** @param {string} text */
const low = (text) => recordFile.low(text);
/** @param {IgnoreEntry} entry */
const lineOf = (entry) => `${entry.category} ${entry.name}`;
/** @param {string} line */
const isEntry = (line) => recordFile.isIgnoreEntry(.../** @type {[string, string]} */ (line.split(' ')));
/**
 * @param {string} root
 * @param {string} rel
 */
const childRoot = (root, rel) => path.join(root, ...rel.split('/'));
/**
 * @param {string} root
 * @param {string[]} rels
 * @param {Env | undefined} env
 */
const ignoresOf = (root, rels, env) => Object.fromEntries(rels.map((rel) => [rel, ws.readWorkspace(childRoot(root, rel), { env }).view.ignores.map(lineOf)]));
/** @param {string} root */
const ownPicksOf = (root) => { const file = stamp.stampFiles({ projectRoot: root }).read; return (file && stamp.readOwnPicks(file)) || []; };

// Each readable record at or below `top`: the `subtree()` rows, the records ({ root, rel, view }) and each record's view by its row.
/**
 * @param {string} top
 * @param {BelowOptions} options
 */
function recordsBelow(top, { env, dataRoot, log = quiet })
{
    const rows = ws.subtree(top, { env, log });
    /** @type {Array<{ root: string, rel: string, view: WorkspaceRead['view'] }>} */
    const records = [];
    for (const row of rows.filter((entry) => entry.state === 'ok'))
    {
        const read = ws.readWorkspace(row.root, row.rel === '.' ? { env, dataRoot } : { env });
        if (read.state !== 'garbage') records.push({ root: row.root, rel: row.rel, view: read.view });
    }
    return { rows, records, viewsByParent: Object.fromEntries(records.map((record) => [record.rel, record.view])) };
}

// What the root's run keeps for set-aside children, read from the top's record and from each middle root's: { storeLines,
// rewrite, notes }. `storeLines` are the skills, agents and rules the store holds for a keep; `rewrite` each record root whose
// kept lines changed (a backstop line, a line read under a new name or dropped) with its new `keptFor`. Nothing is written
// here - the run holds the workspace lock.
/** @param {ReadKeepArgs} args @returns {KeepRead} */
function readKeep({ projectRoot, dataRoot, env = process.env, log = quiet, ownLines, priorOwn, priorKept = [], renamed, retired })
{
    /** @type {KeepRead} */
    const out = { storeLines: [], rewrite: [], notes: [] };
    const { records } = recordsBelow(projectRoot, { env, dataRoot, log });
    // A line the last stamp kept that no record holds - its write-back was refused - is a drop the backstop keeps once more.
    const written = new Set(records.flatMap((record) => Object.values(record.view.keptFor || {}).flat()));
    const orphans = priorKept.filter((line) => !written.has(line));
    const prior = priorOwn || orphans.length ? [...(priorOwn || []), ...orphans] : null;
    for (const record of records)
    {
        const top = record.rel === '.';
        const { view } = record;
        const keptFor = view.keptFor || {};
        const asideRels = top ? select.setAsideRels(view) : [];
        const rels = [...new Set([...Object.keys(keptFor), ...asideRels])];
        if (!rels.length) continue;
        const ignoresByRel = ignoresOf(record.root, rels, env);
        const backstop = top && prior ? keep.backstopLines(prior.filter(isEntry), ownLines, retired, asideRels, ignoresByRel, keptFor, low) : {};
        const settled = keep.settleKept({ keptFor, children: view.children, backstop, childIgnores: ignoresByRel, rootLines: top ? ownLines : ownPicksOf(record.root), renamed, retired, low });
        out.storeLines.push(...keep.storeLines({ ...view, keptFor: settled.keptFor }, low));
        out.notes.push(...settled.notes);
        if (settled.changed) out.rewrite.push({ root: record.root, dataRoot: top ? dataRoot : undefined, keptFor: settled.keptFor });
    }
    out.storeLines = [...new Set(out.storeLines)].sort();
    return out;
}

// The member lines and the keep a root's run holds, from the lock state (`locked` true, false, or neither when no record is read):
// { lines, memberOwn, keptStore, rewrite, notes }. `readArgs` are `readKeep`'s; the keep is read whether the lock is taken or not.
/**
 * @param {{ locked: boolean | null | undefined, lines: string[], priorOnly: string[], readArgs: ReadKeepArgs }} args
 */
function settleLines({ locked, lines, priorOnly, readArgs })
{
    const split = keep.splitMemberLines({ lines, priorOnly, locked });
    if (typeof locked !== 'boolean') return { ...split, keptStore: priorOnly, rewrite: [], notes: [] };
    const kept = readKeep({ ...readArgs, priorKept: priorOnly });
    return { ...split, keptStore: kept.storeLines, rewrite: kept.rewrite, notes: kept.notes };
}

// The `subtree()` rows below `top` that a parent's record sets aside, as the rels the records write them.
/**
 * @param {string} top
 * @param {BelowOptions} options
 */
function asideRows(top, { env, dataRoot })
{
    const { rows, viewsByParent } = recordsBelow(top, { env, dataRoot });
    return select.asideRows(rows, viewsByParent);
}

/**
 * @param {string} top
 * @param {string} root
 */
const relOf = (top, root) => path.relative(top, root).split(path.sep).join('/') || '.';
/** @param {Record<string, string[]>} keptFor */
const keptSummary = (keptFor) => Object.entries(keptFor).map(([rel, lines]) => `${rel} keeps ${lines.join(', ')}`).join('; ') || 'none left';

// Writes each record's new kept lines, after the run's lock is released, and names each write (a set-aside middle root's record
// is one). A refused write is named and the next root run makes it.
/**
 * @param {Rewrite[]} rewrite
 * @param {{ top: string, log?: (line: string) => void }} options
 */
function writeBack(rewrite, { top, log = quiet })
{
    for (const entry of rewrite)
    {
        const wrote = ws.writeWorkspace(entry.root, (record) => { record.keptFor = entry.keptFor; return record; }, { dataRoot: entry.dataRoot, runRoot: top, log: (line) => log(`  ${line}`) });
        const rel = relOf(top, entry.root);
        if (wrote.ok) log(`  kept lines of ${rel} rewritten: ${keptSummary(entry.keptFor)}`);
        else log(`  !! workspace: the kept lines of ${rel} were not written (${wrote.why}) - the next run on this root writes them`);
    }
}

module.exports = { recordsBelow, readKeep, settleLines, asideRows, writeBack, keepOnlyLines: keep.keepOnlyLines, keptRuleNames: keep.keptRuleNames, memberOnlyRules: keep.memberOnlyRules, goneRuleNames: keep.goneRuleNames };
