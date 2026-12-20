// What the pass does with one agent folder's `.gitignore` - values in, a verdict out (workspace versioning, D4).
import path from 'node:path';
import { VALUES } from '../versioning/constants.mts';
import {
    FOLDER, STACK_TEXTS, ACTION, SCOPE_LOCAL, trackedNotice, ownNotice, ownEntry, notServedNotice, notServedEntry,
    CLAUDE_IGNORE, CLAUDE_VERSIONING_IGNORE, CURSOR_VERSIONING_IGNORE,
} from './constants.mts';
import type { FolderFacts, FolderState, Verdict } from './types.mts';

export const isStackText = (text: unknown): boolean => typeof text === 'string' && STACK_TEXTS.includes(text);
// The texts the stack writes in one folder: a `.claude` text in `.cursor` (or the reverse) is the project's own, whoever copied it.
const FOLDER_TEXTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    [FOLDER.claude]: [CLAUDE_IGNORE, CLAUDE_VERSIONING_IGNORE], [FOLDER.cursor]: [CURSOR_VERSIONING_IGNORE],
});
export const isStackTextIn = (folder: string, text: unknown): boolean => typeof text === 'string' && (FOLDER_TEXTS[folder] ?? STACK_TEXTS).includes(text);

// The directory that holds `folder`'s `.gitignore`: the run's own `.claude` directory, else that folder under the project root.
export const folderDir = (projectRoot: string, claudeDir: string, folder: string): string => (folder === FOLDER.claude ? claudeDir : path.join(projectRoot, folder));

// The text this folder should hold, or null. `.claude`: a local install keeps its own text, else versioning `local`
// writes the versioning one. `.cursor`: versioning `local`, at any scope, and only while Cursor is served (`cursor` not false).
export function wantedText({ folder, scope, versioning, cursor }: FolderState): string | null
{
    if (folder === FOLDER.claude)
    {
        if (scope === SCOPE_LOCAL) return CLAUDE_IGNORE;
        return versioning === VALUES.local ? CLAUDE_VERSIONING_IGNORE : null;
    }
    if (folder === FOLDER.cursor) return versioning === VALUES.local && cursor !== false ? CURSOR_VERSIONING_IGNORE : null;
    return null;
}

// `have`: the file's text, null when absent. `tracked`: git tracks a file under the folder. `told`, `created`: the stamp's
// records. A file that is not the stack's text is the project's: never rewritten or removed, named once (`own:<folder>`)
// where the stack would have written. Not in a repository, no versioning text is written (a local install's own text keeps
// the behaviour it had before this pass). A folder git tracks files in gets no file and one notice, said once. An unread
// versioning (null) decides nothing. `dir: true` on a remove says the folder was made by the stack, so the caller takes it
// too once it is empty. With Cursor left out (`cursor: false`) `.cursor` wants no text: the stack's file goes, and a file of the
// project's own is named once under `own:.cursor:not-served` where the stack would have written one (an older `own:.cursor` entry
// does not hide that line, since it said something else).
export function folderPlan({ folder, scope, versioning, cursor, have = null, tracked = false, inRepo = true, told = [], created = [] }: FolderFacts): Verdict
{
    const text = wantedText({ folder, scope, versioning, cursor });
    // An unread docs versioning (null) changes nothing the answer decides; a local install's own `.claude` text does not depend on it.
    if ((versioning === null || versioning === undefined) && !(folder === FOLDER.claude && scope === SCOPE_LOCAL)) return { action: ACTION.keep };
    if (have !== null && !isStackTextIn(folder, have) && folder === FOLDER.cursor && cursor === false)
        return wantedText({ folder, scope, versioning }) !== null && inRepo && !told.includes(notServedEntry(folder)) ? { action: ACTION.tell, line: notServedNotice(folder), entry: notServedEntry(folder) } : { action: ACTION.keep };
    if (have !== null && !isStackTextIn(folder, have))
        return text !== null && (inRepo || text === CLAUDE_IGNORE) && !told.includes(ownEntry(folder)) ? { action: ACTION.tell, line: ownNotice(folder, text), entry: ownEntry(folder) } : { action: ACTION.keep };
    if (text === null) return have === null ? { action: ACTION.keep } : { action: ACTION.remove, dir: created.includes(folder) };
    if (have === text || (!inRepo && text !== CLAUDE_IGNORE)) return { action: ACTION.keep };
    if (have === null && tracked) return told.includes(folder) ? { action: ACTION.keep } : { action: ACTION.tell, line: trackedNotice(folder, text), entry: folder };
    return { action: ACTION.write, text };
}

// The `own:<folder>` told entries (and `.cursor`'s not-served one) hold only while a file of the project's own is there: with
// the file gone, or the stack's text back, a later different user file is named again.
export const ownEntryGone = (folder: string, have: string | null): boolean => have === null || isStackTextIn(folder, have);
