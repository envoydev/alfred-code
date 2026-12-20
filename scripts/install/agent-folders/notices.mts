// The lines the agent-folder pass says about a change it made - pure: values in, a line out.
import { CURSOR_NOT_SERVED } from '../../../stack/hooks/layout-variables.mts';
import { ACTION, CLAUDE_IGNORE, FOLDER, IGNORE_FILE } from './constants.mts';
import type { Action } from './types.mts';

const FOLDER_CURSOR = FOLDER.cursor;

// What `second` says about the link homes: a stack-to-stack rewrite (a file was there) leaves the folder as hidden as it was.
export function linkHomesLine(folder: string, action: Action, rewrote: boolean): string
{
    if (action === ACTION.remove) return `link homes: ${folder} is shared now, so skills and agents move at the next run`;
    if (rewrote) return `link homes: ${folder}/${IGNORE_FILE} rewritten, ${folder} stays hidden, so skills and agents stay where they are`;
    return `link homes: ${folder} is hidden now, so skills and agents move at the next run`;
}

export const writtenWhy = (folder: string, text: string | null): string => (text === CLAUDE_IGNORE ? 'a local install keeps .claude out of git' : `versioning local keeps ${folder} out of git`);
export const removedWhy = (folder: string, text: string | null, cursor?: boolean): string =>
{
    if (folder === FOLDER_CURSOR && cursor === false) return CURSOR_NOT_SERVED;
    return text === CLAUDE_IGNORE ? '.claude is shared at this scope' : `versioning is not local, so ${folder} is shared again`;
};
