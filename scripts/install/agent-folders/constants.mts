// The agent-folder pass (workspace versioning, D4 / D8): which folders it keeps out of git and the texts it writes there.
import * as dataRoot from '../../../stack/mcp/data-root.mts';

export const { CLAUDE_IGNORE, CLAUDE_VERSIONING_IGNORE, CURSOR_VERSIONING_IGNORE } = dataRoot;

export const FOLDER = Object.freeze({ claude: '.claude', cursor: '.cursor' });
export const FOLDERS = Object.freeze([FOLDER.claude, FOLDER.cursor]);

export const IGNORE_FILE = '.gitignore';
// The fs error codes of a file that is not there: no such entry, or a file where a folder on its path should be.
export const ABSENT_CODES = Object.freeze(['ENOENT', 'ENOTDIR']);

// A file holding one of these byte for byte is the stack's; any other content is the project's.
export const STACK_TEXTS = Object.freeze([CLAUDE_IGNORE, CLAUDE_VERSIONING_IGNORE, CURSOR_VERSIONING_IGNORE]);

export const ACTION = Object.freeze({ write: 'write', remove: 'remove', keep: 'keep', tell: 'tell' });

export const SCOPE_LOCAL = 'local';

// What asks the pass to hide a folder: a local-scope install for `.claude`'s own text, else docs versioning `local`.
const causeOf = (text: string): string => (text === CLAUDE_IGNORE ? 'a local install' : 'versioning local');

export const trackedNotice = (folder: string, text: string): string => `!! ${folder}: git tracks files under it - ${causeOf(text)} cannot hide it; untrack them (git rm -r --cached ${folder}) to keep it out`;

// The `told-tracked:` entry for a `.gitignore` of the project's own that blocks the stack's text: said once.
export const ownEntry = (folder: string): string => `own:${folder}`;
export const ownNotice = (folder: string, text: string): string => `!! ${folder}/.gitignore: not the stack's text, so it is yours and stays - ${causeOf(text)} does not hide ${folder} until its rule is in that file`;
