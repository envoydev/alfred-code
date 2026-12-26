// tools-prefs-doc.mts - the tools doc (TOOLS-PREFERENCES.md) on disk: where it sits, and its text read and linted against the built adapter table.
import fs from 'node:fs';
import path from 'node:path';
import type { Adapters, FoundDoc, Inventory, ToolsDoc, ToolsEntry } from './tools-types.mts';
import { TOOLS_DOC } from './tools-constants.mts';
import { readAdapters } from './tools-base.mts';
import { prefsDirs } from './preferences-docs.mts';
import { readText, shown } from './preferences-io.mts';
import { entriesOf, lintEntries } from './tools-doc-rules.mts';

// The doc where the other preferences docs are looked for: this checkout, then a linked worktree's main checkout. A doc
// that is a link is never read and never passed over for another copy - the start line pastes its purposes, and a cloned
// repo could point one anywhere (the rule preferences.js keeps, audit 2026-10-21 PF-1).
// `dirs` is a reader's list (preferences-docs.mts readDirs: the own dirs, then the ancestors'); the default is the project's own alone,
// which every capture verb keeps.
// The first doc in place, read; one that is a link or not a regular file (a FIFO would block the read) is returned as
// `{ skipped, why }` unread, so the start line and lint can name it (R042).
export function findToolsDoc(projectRoot: string, { dirs }: { dirs?: { dir: string; skip?: Set<string> }[] } = {}): FoundDoc | null
{
    for (const { dir, skip } of dirs || prefsDirs(projectRoot).map((d): { dir: string; skip?: Set<string> } => ({ dir: d })))
    {
        if (skip && skip.has(TOOLS_DOC)) continue;
        const abs = path.join(dir, TOOLS_DOC);
        let st: fs.Stats;
        try { st = fs.lstatSync(abs); } catch { continue; }
        const rel = shown(projectRoot, abs);
        if (st.isSymbolicLink()) return { skipped: 'link', why: 'a link', abs, rel };
        if (!st.isFile()) return { skipped: 'not a file', why: 'not a regular file', abs, rel };
        const text = readText(abs);
        if (text !== null) return { text, abs, rel };
    }
    return null;
}
export function readToolsDoc(projectRoot: string, opts: { dirs?: { dir: string; skip?: Set<string> }[] } = {}): ToolsDoc | null
{
    const found = findToolsDoc(projectRoot, opts);
    return found && !found.skipped ? found : null;
}

export const parseToolsDoc = (text: string | null, adapters: Adapters = readAdapters()): { entries: ToolsEntry[]; problems: string[] } => entriesOf(text, adapters);
export function lintToolsDoc(text: string | null, { adapters = readAdapters(), ...rest }: { adapters?: Adapters; inventory?: Inventory | null; shapeOnly?: boolean } = {}): { problems: string[]; notes: string[] }
{
    return lintEntries(text, { adapters, ...rest });
}
