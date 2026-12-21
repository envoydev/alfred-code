// The agent-folder pass (workspace versioning, D4 / D8): which folders it keeps out of git and the texts it writes there.
import { CURSOR_NOT_SERVED } from '../../../stack/hooks/layout-variables.mts';

// `.claude/.gitignore` of a local install (the installer's `agent-folders/effects.mts apply`): the whole folder stays out of git, this file too.
export const CLAUDE_IGNORE = '# alfred-code: a local install - nothing under .claude is committed from this checkout\n*\n';
// The same file, and a `.cursor` twin, for a project whose docs versioning is `local` (the workspace-versioning plan, D5): nothing under the folder is committed from this project.
export const CLAUDE_VERSIONING_IGNORE = '# alfred-code: versioning local - nothing under .claude is committed from this project\n*\n';
export const CURSOR_VERSIONING_IGNORE = '# alfred-code: versioning local - nothing under .cursor is committed from this project\n*\n';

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

// Cursor left out of the project's agents (ALFRED_CODE_AGENTS): a `.cursor/.gitignore` of the project's own is named under its
// own `told-tracked:` entry, so an older `own:.cursor` cannot suppress the line.
export const notServedEntry = (folder: string): string => `${ownEntry(folder)}:not-served`;
export const notServedNotice = (folder: string): string => `!! ${folder}/.gitignore: not the stack's text, so it is yours and stays - ${CURSOR_NOT_SERVED}`;
// The `told-tracked:` entry for a link the pass leaves alone and names once (`linked` is the folder, or `<folder>/.gitignore`).
export const linkEntry = (linked: string): string => `link:${linked}`;
// A recorded `.cursor` the stack could not take because it holds the project's files: said when the stack's file leaves.
export const keptLine = (folder: string): string => `${folder} stays - it holds files of yours`;
