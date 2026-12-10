// tools-suggest.mts - the once-a-project suggestion of the capture: its line, its marker and the questions the hooks ask.
import fs from 'node:fs';
import path from 'node:path';
import * as prefs from './preferences-command.mts';
import { findToolsDoc } from './tools-prefs-doc.mts';

// The start line suggests the capture once per project while no doc is in place. The hook asks `wantsSuggest`, builds the
// line, and calls `markSuggested` only when the line it sends carries SUGGEST_LINE - an empty or cut line spends nothing
// (R043b). A marker that cannot be written costs a repeat, never the line.
export const SUGGEST_LINE = 'The user can rank their own with /capture-preferences tools.';
const suggestMarker = (projectRoot: string): string => path.resolve(projectRoot, prefs.dataRoot(projectRoot), 'state', 'tool-preferences', 'suggested');
export function wantsSuggest(projectRoot: string): boolean
{
    if (findToolsDoc(projectRoot, { dirs: prefs.readDirs(projectRoot) })) return false;
    return !fs.existsSync(suggestMarker(projectRoot));
}
export function markSuggested(projectRoot: string): void
{
    const marker = suggestMarker(projectRoot);
    try { fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, `${new Date().toISOString()}\n`); } catch { /* said again next start */ }
}
// The older single call, kept for a hook copy that still makes it: asks and marks in one step.
export function suggestOnce(projectRoot: string): boolean
{
    if (!wantsSuggest(projectRoot)) return false;
    markSuggested(projectRoot);
    return true;
}
