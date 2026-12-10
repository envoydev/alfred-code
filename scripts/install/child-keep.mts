// The root's installer side of the keep (workspace-child-stacks): it reads the workspace records at and below a root for what
// the root keeps for each set-aside child, and writes back the lines a run changed. The rules are pure, in
// scripts/workspace-include/keep.mts and select.mts. workspace.mts reaches this file only through child-hide.mts,
// which it requires inside a function.

import { createRequire } from 'node:module';
import path from 'node:path';
import * as recordFile from '../../stack/hooks/workspace-file.mts';
import * as keep from '../workspace-include/keep.mts';
import * as select from '../workspace-include/select.mts';
import * as stamp from './stamp-command.mts';

const require = createRequire(import.meta.url);
const ws = require('./workspace.mts') as unknown as WorkspaceModule;

type Env = NodeJS.ProcessEnv;
type WorkspaceRead = ReturnType<typeof import('./workspace.mts').readWorkspace>;
type SubtreeRows = ReturnType<typeof import('./workspace.mts').subtree>;
type SettleInput = Parameters<typeof keep.settleKept>[0];
type IgnoreEntry = { category: string, name: string };
type Rewrite = { root: string, dataRoot?: string | undefined, keptFor: Record<string, string[]> };
type KeepRead = { storeLines: string[], rewrite: Rewrite[], notes: string[] };
type BelowOptions = { env?: Env | undefined, dataRoot?: string | undefined, log?: ((line: string) => void) | undefined };
type ReadKeepArgs = { projectRoot: string, dataRoot?: string | undefined, env?: Env | undefined, log?: ((line: string) => void) | undefined, ownLines: string[], priorOwn?: string[] | null | undefined, priorKept?: string[] | undefined, renamed?: SettleInput['renamed'], retired?: SettleInput['retired'] };
/** What workspace.js hands over, as far as this file reads it. */
type WorkspaceModule = {
  readWorkspace: (projectRoot: string, opts?: { env?: Env | undefined, dataRoot?: string | undefined }) => WorkspaceRead,
  subtree: (projectRoot: string, opts?: { env?: Env | undefined, maxDepth?: number, log?: (line: string) => void }) => SubtreeRows,
  writeWorkspace: (projectRoot: string, mutate: (record: { keptFor: unknown }) => unknown, opts?: { dataRoot?: string | undefined, runRoot?: string, plural?: boolean, log?: (line: string) => void }) => { ok: boolean, why?: string },
};

const quiet = () => {};
// A kept key is compared with a child the way the hook's `keptLinesFor` does: case folded where the disk folds it.
const low = (text: string) => recordFile.low(text);
const lineOf = (entry: IgnoreEntry) => `${entry.category} ${entry.name}`;
const isEntry = (line: string) => recordFile.isIgnoreEntry(...(line.split(' ') as [string, string]));
const childRoot = (root: string, rel: string) => path.join(root, ...rel.split('/'));
const ignoresOf = (root: string, rels: string[], env: Env | undefined) => Object.fromEntries(rels.map((rel) => [rel, ws.readWorkspace(childRoot(root, rel), { env }).view.ignores.map(lineOf)]));
const ownPicksOf = (root: string) => { const file = stamp.stampFiles({ projectRoot: root }).read; return (file && stamp.readOwnPicks(file)) || []; };

// Each readable record at or below `top`: the `subtree()` rows, the records ({ root, rel, view }) and each record's view by its row.
export function recordsBelow(top: string, { env, dataRoot, log = quiet }: BelowOptions)
{
    const rows = ws.subtree(top, { env, log });
    const records: Array<{ root: string, rel: string, view: WorkspaceRead['view'] }> = [];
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
export function readKeep({ projectRoot, dataRoot, env = process.env, log = quiet, ownLines, priorOwn, priorKept = [], renamed, retired }: ReadKeepArgs): KeepRead
{
    const out: KeepRead = { storeLines: [], rewrite: [], notes: [] };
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
export function settleLines({ locked, lines, priorOnly, readArgs }: { locked: boolean | 'off' | null | undefined, lines: string[], priorOnly: string[], readArgs: ReadKeepArgs })
{
    const split = keep.splitMemberLines({ lines, priorOnly, locked });
    if (typeof locked !== 'boolean') return { ...split, keptStore: priorOnly, rewrite: [], notes: [] };
    const kept = readKeep({ ...readArgs, priorKept: priorOnly });
    return { ...split, keptStore: kept.storeLines, rewrite: kept.rewrite, notes: kept.notes };
}

// The `subtree()` rows below `top` that a parent's record sets aside, as the rels the records write them.
export function asideRows(top: string, { env, dataRoot }: BelowOptions)
{
    const { rows, viewsByParent } = recordsBelow(top, { env, dataRoot });
    return select.asideRows(rows, viewsByParent);
}

const relOf = (top: string, root: string) => path.relative(top, root).split(path.sep).join('/') || '.';
const keptSummary = (keptFor: Record<string, string[]>) => Object.entries(keptFor).map(([rel, lines]) => `${rel} keeps ${lines.join(', ')}`).join('; ') || 'none left';

// Writes each record's new kept lines, after the run's lock is released, and names each write (a set-aside middle root's record
// is one). A refused write is named and the next root run makes it.
export function writeBack(rewrite: Rewrite[], { top, log = quiet }: { top: string, log?: (line: string) => void })
{
    for (const entry of rewrite)
    {
        const wrote = ws.writeWorkspace(entry.root, (record) => { record.keptFor = entry.keptFor; return record; }, { dataRoot: entry.dataRoot, runRoot: top, log: (line) => log(`  ${line}`) });
        const rel = relOf(top, entry.root);
        if (wrote.ok) log(`  kept lines of ${rel} rewritten: ${keptSummary(entry.keptFor)}`);
        else log(`  !! workspace: the kept lines of ${rel} were not written (${wrote.why}) - the next run on this root writes them`);
    }
}

export const keepOnlyLines = keep.keepOnlyLines;
export const keptRuleNames = keep.keptRuleNames;
export const memberOnlyRules = keep.memberOnlyRules;
export const goneRuleNames = keep.goneRuleNames;
