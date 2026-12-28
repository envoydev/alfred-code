// constants.mts - the named values of the project data root: its entries, the store's names, the texts the stack writes.
// A part of ../data-root.mts, which re-exports what a caller reads. What the folder is for: see its head.
import { BACKUP_NAME } from '../../../scripts/install/variables-convert.mts';
import { OLD_VARIABLES_FILE, VARIABLES_FILE } from '../../hooks/layout.mts';

export const DATA_ROOT_DEFAULT = '.alfred';
// The four browser engines an older release ran one server each for (`<engine>-control`) - read back from an old
// install's stamp and registrations, never written.
export const ENGINES = ['chrome', 'msedge', 'firefox', 'webkit'];
export const ENGINE_SERVER = new RegExp(`^(${ENGINES.join('|')})-control$`);
// The project's own secret store, a dotenv the user fills by hand (the user's ruling of 2026-10-13): every value in it is
// a credential to stack/hooks/guard-secret-value.js. Named `.secrets` from item 3 (2026-10-25); `.sensitive-data`, its
// first name, is read until every install has moved, and while a file of either name is there nothing writes the other.
// The guard carries the list inline (secret-file-names in meta/shared-rules.json).
export const SECRET_FILES: readonly [string, string] = Object.freeze(['.secrets', '.sensitive-data']);
export const [SECRETS_FILE, LEGACY_SECRETS_FILE] = SECRET_FILES;
// The top-level entries the stack owns in a data root, by name; anything else in such a folder is the project's own.
export const ROOT_ENTRIES = Object.freeze(['docs', VARIABLES_FILE, OLD_VARIABLES_FILE, BACKUP_NAME, 'workspace.json', 'workspace', 'state', 'statistics', ...SECRET_FILES]);

// ------------------------------------------------------------------ the root's own .gitignore

// THE ONE .gitignore the stack writes (the user's ruling of 2026-10-13: one file, at the data root). Everything under
// the root is this machine's - the sensitive data, and whatever an older release's servers left there (a navigation
// index, browser profiles holding session cookies, a memory database) - EXCEPT the docs, which follow
// ALFRED_CODE_DOCS_VERSIONING. `local` keeps them out too; `git` (and a mode nobody has set yet) re-includes the docs
// folder and keeps out only the two machine-local files under it - the hooks' state and ledgers sit beside the docs
// since 2.8.0 (`state/`, `statistics/`, stack/hooks/layout.mts), which `/*` keeps out. A bare `*` would hide the docs from git under `git`,
// `git check-ignore` would then answer yes for them, and the versioning seed would read every fresh project as
// `local`. The file re-includes ITSELF, so it is committed and a teammate's clone has it. The header line marks it as the stack's: any other text is the project's own and is left alone. One home,
// read by the installer (docs.ensureDataIgnore) and by the sensitive-data move (ensureRootIgnore).
// A docs root OUTSIDE this root keeps its own file (docs.ensureDocsIgnore) - no file of the stack's reaches it.
export const DATA_IGNORE_HEAD = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local';
// What stays machine-local under the docs root, relative to it: never committed, whatever the versioning. The hooks' state
// left in 2.8.0 for the data root's state/ and statistics/ (docs.migrateLayout), but its old homes stay listed:
// a session started before the update writes them again, and a hand-set root keeps them until its move is answered
// (temp-project matrix, 2026-10-21). A history record is `<session>.json`, so a team's own docs/history/ notes stay in git.
// The two personal preferences docs are one user's answer style and code taste, never the team's (audit 2026-10-21 Q-1, the
// user's standing ruling to take the Recommended option); the preferences hook reads a linked worktree's from the main
// checkout. `.branches/` holds the overlays of `local` alone; a linked child's `git` text ignores it too (dataIgnoreText), so a leftover overlay is never committed, and `local` keeps the root out.
export const DOCS_STATE_IGNORE = [
    "# the hooks' state before 2.8.0, which a session started before the update still writes",
    '/flow/', '/hook-blocks/', '/history/*.json', '/tools-usage/', '/docs-log.jsonl', '/usage-report/**/*.jsonl',
    "# the run book's credentials file before 2026-10-13, which an older capture still writes",
    '/project-capabilities/credentials.local.env',
    "# the awareness capture's inventory names this machine's plugins",
    '/awareness/AGENTS-AWARENESS.md',
    "# the user's own preferences - how they want the assistant to work, and their code taste",
    '/preferences/PERSONAL-PREFERENCES.md', '/preferences/PERSONAL-CODE-PREFERENCES.md',
    "# the user's own awareness notes",
    '/awareness/USER-AWARENESS.md',
];

// ------------------------------------------------------------------ the project's sensitive data

// The dotenv reading is the twin of guard-secret-value-words.mts (DOTENV_LINE, unquote - the hooks ship apart from this folder on
// the copy route); a test holds the two to the same fixture.
export const SENSITIVE_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
// The whole text of a new store: one comment line, no key, so the secret guard's start line stays silent on it.
export const SENSITIVE_DEFAULT = "# alfred-code: this project's sensitive data - KEY=value, one per line; gitignored, and its values never reach the chat\n";
// The capture's own credentials file before 2026-10-13.
export const OLD_CREDENTIALS = 'credentials.local.env';
// The run book's homes under the docs root, today's first: in awareness/ since 2026-10-16, split into its own file on 2026-10-29.
export const RUN_BOOKS = ['awareness/RUN-AND-DEBUG-AWARENESS.md',
    'awareness/PROJECT-AWARENESS.md', 'project-awareness/PROJECT-AWARENESS.md', // legacy homes, read until every install has moved
    'project-capabilities/PROJECT-CAPABILITIES.md'];
// How long git may take to answer for one path.
export const GIT_TIMEOUT_MS = 10_000;
