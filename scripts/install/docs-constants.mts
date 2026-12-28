// The docs layer's named values: folder, file and rule names, the ignore texts, the move tables, the section keys, the seed's line
// patterns, the skill scripts it runs and their time limits.
import path from 'node:path';
import { DOCS_STATE_IGNORE } from '../../stack/mcp/data-root.mts';
import { LAYOUT_MOVES } from '../../stack/hooks/layout.mts';
import type { Homes, NestedIgnore } from './docs-types.mts';

// The usage audit's folder: its 2.1.6 name under the docs root, and its home under the data root since 2.8.0.
export const USAGE_REPORT_OLD = 'alfred-code-usage-report';
export const USAGE_REPORT_HOME = ['statistics', 'usage-report'];

// THE DOCS ROOT'S OWN .gitignore - only for a docs root OUTSIDE the data root, or under a data root whose
// .gitignore is the project's own: everywhere else the data root's one file carries these rules (data-root.mts
// dataIgnoreText, the user's ruling of 2026-10-13) and an update removes this file when it is the stack's text.
// `local` keeps the whole root out of git - and git then answers check-ignore for the root, so the seed rule
// reads it back as kept out. `git` commits the docs and keeps out what is machine-local under them (data-root.mts
// DOCS_STATE_IGNORE): the run book's old credentials file, the awareness inventory and the hooks' pre-2.8.0 state homes,
// which a session started before the update still writes - the state itself left for the data root's state/ and
// statistics/ in 2.8.0 (docs.migrateLayout).
export const DOCS_IGNORE = {
    local: '# alfred-code: the docs root is machine-local (ALFRED_CODE_DOCS_VERSIONING=local)\n*\n',
    git: '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + `${DOCS_STATE_IGNORE.join('\n')}\n`,
};
// Texts an earlier release wrote, still the stack's own: an update replaces them instead of keeping them as
// the project's. 2.1.3's git text had no usage-report line; up to 2.1.6 the folder was `alfred-code-usage-report/`;
// up to 2.4.0 there was no credentials line; up to 2.5.0 no awareness line; up to 2.7.0 a header naming the hooks' state,
// `/.branches/` and the whole `/history/` (the third row); up to 2.8.0 no personal preferences lines (the second); up to
// 3.4.1 no USER-AWARENESS.md line (the first - final review I2: without it a 3.4.1 file read as the project's own).
export const DOCS_IGNORE_FORMER = [
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + '# the hooks\' state before 2.8.0, which a session started before the update still writes\n'
        + '/flow/\n/hook-blocks/\n/history/*.json\n/tools-usage/\n/docs-log.jsonl\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n'
        + '# the user\'s own preferences - how they want the assistant to work, and their code taste\n'
        + '/preferences/PERSONAL-PREFERENCES.md\n/preferences/PERSONAL-CODE-PREFERENCES.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + '# the hooks\' state before 2.8.0, which a session started before the update still writes\n'
        + '/flow/\n/hook-blocks/\n/history/*.json\n/tools-usage/\n/docs-log.jsonl\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/alfred-code-usage-report/**/*.jsonl\n',
];

// The domains, and the files in them the layer names.
export const WATCH_FILE = 'watch.json';
export const PREFERENCES = 'preferences';
export const PREFERENCES_HOMES: Record<string, Homes> = {
    'PROJECT-CODE-PREFERENCES': [['code-style', 'CODE-STYLE']],
    'PERSONAL-CODE-PREFERENCES': [[PREFERENCES, 'CODE-PREFERENCES']],
};
export const GIT_DOC = 'GIT-PREFERENCES.md';
export const AWARENESS = 'awareness';
// The user's own notes: never re-spelled (D10).
export const USER_DOC = 'USER-AWARENESS.md';
export const AGENTS_DOC = 'AGENTS-AWARENESS.md';
export const INVENTORY_RULE = 'alfred-agent-awareness.md';
// Each awareness doc's earlier homes, as `[folder, file key]` - newest last, the order the moves ran.
export const AWARENESS_HOMES: Record<string, Homes> = {
    'RUN-AND-DEBUG-AWARENESS': [['project-capabilities', 'PROJECT-CAPABILITIES'], ['project-awareness', 'PROJECT-AWARENESS'], ['awareness', 'PROJECT-AWARENESS']],
    'RELATED-PROJECTS-AWARENESS': [['related-projects', 'RELATED-PROJECTS']],
};
// What an old domain folder may still hold without being named: a doc still there (its move row said why), and the run book's
// credentials file and nested .gitignore, which adoptCredentials and pruneNestedIgnores take later in the run.
export const OLD_DOMAIN_OTHERS = new Set(['credentials.local.env', '.gitignore']);
export const OLD_DOMAIN_DOCS = new Set(['PROJECT-CAPABILITIES.md', 'PROJECT-AWARENESS.md', 'RELATED-PROJECTS.md']);
export const OLD_AWARENESS_FOLDERS = ['project-capabilities', 'project-awareness', 'related-projects'];
export const STYLE_RULE = 'project-code-style.md';
// Every capture of the code style opened its rule so, under each name the skill carried.
export const STYLE_RULE_HEAD = /^# Project code style \(generated\b/m;
export const QUALITY = 'quality';
// The coverage doc sits in quality/ since 2026-10-29, a recomputed domain whose watch lists what the assessment does not own.
export const QUALITY_NOT_OWNED = 'COVERAGE-QUALITY.md';

// The architecture move: the old folder, its two sub-folders, and the marker that holds an unfinished move open.
export const ARCH = 'architecture';
export const ARCH_SUBS = ['references', 'history'];
export const ARCH_PENDING = ['state', 'migrations', 'architecture-move.pending'];

// The section keys this release renamed (the 2026-10-29 split): the map's two root files and the run book. What the update
// re-spells in the files the stack owns, and what update-preflight.js --respell plans for the ones it does not.
export const KEY_RENAMES: { 'ARCHITECTURE-AWARENESS': [[string, string]], 'ARCHITECTURE-ORIENTATION-AWARENESS': [[string, string]], 'RUN-AND-DEBUG-AWARENESS': [[string, string]] } = {
    'ARCHITECTURE-AWARENESS': [['architecture', 'ARCHITECTURE']],
    'ARCHITECTURE-ORIENTATION-AWARENESS': [['architecture', 'ORIENTATION']],
    'RUN-AND-DEBUG-AWARENESS': [['awareness', 'PROJECT-AWARENESS']],
};
export const ARCH_KEYS = Object.fromEntries(Object.entries(KEY_RENAMES).filter(([, [[folder]]]) => folder === 'architecture'));

// The moves, and the switch-on. Only the orientation doc that capture wrote moves out of related-context/ here;
// the working papers left beside it go to work/cross-project-tasks/ with the 2.8.0 layout (migrateLayout). The orientation
// doc's pre-folder home, loose at the root, moves too: its capture moves it on its next run, and a
// capture never re-runs by itself (2026-10-10: a 0.2.x project carried it loose to .alfred/docs/
// through the data move). The folder form is listed first, so it wins when both exist; so is the architecture
// assessment's newer home, quality/ASSESSMENT.md (2.0.0 to 2.4.0), over the older architecture/ one.
export const DOCS_MIGRATIONS: [string, string, string][] = [
    ['PROJECT-CODE-STYLE.md', 'code-style/CODE-STYLE.md', 'code style'],
    // The preferences layout (the user's ruling of 2026-10-21): the project's code style is one of the preferences docs
    // every session follows, and the user's own code preferences say whose they are.
    ['code-style/CODE-STYLE.md', 'preferences/PROJECT-CODE-PREFERENCES.md', 'preferences'],
    ['preferences/CODE-PREFERENCES.md', 'preferences/PERSONAL-CODE-PREFERENCES.md', 'preferences'],
    ['quality/ASSESSMENT.md', 'quality/ARCHITECTURE-ASSESSMENT.md', 'architecture quality'],
    ['architecture/ASSESSMENT.md', 'quality/ARCHITECTURE-ASSESSMENT.md', 'architecture quality'],
    ['related-context/PROJECT-RELATED-CONTEXT.md', 'related-projects/RELATED-PROJECTS.md', 'related projects'],
    ['PROJECT-RELATED-CONTEXT.md', 'related-projects/RELATED-PROJECTS.md', 'related projects'],
    // The run book follows its capture's name (the user's ruling of 2026-10-15). Its watch.json goes with it; the old
    // folder's credentials.local.env and .gitignore stay where adoptCredentials and pruneNestedIgnores look for them.
    ['project-capabilities/PROJECT-CAPABILITIES.md', 'project-awareness/PROJECT-AWARENESS.md', 'project awareness'],
    ['project-capabilities/watch.json', 'project-awareness/watch.json', 'project awareness'],
    // The awareness layout (the user's ruling of 2026-10-16): the run book and the sibling doc join the inventory in
    // ONE domain, after the rows above brought each to its 2026-10-15 home - so an older install arrives in one run.
    ['project-awareness/PROJECT-AWARENESS.md', 'awareness/PROJECT-AWARENESS.md', 'awareness'],
    ['project-awareness/watch.json', 'awareness/watch.json', 'awareness'],
    ['related-projects/RELATED-PROJECTS.md', 'awareness/RELATED-PROJECTS-AWARENESS.md', 'awareness'],
    // The project split (2026-10-29): the run book says how to run and debug the app, and the project info and resources
    // docs the capture writes beside it take the rest - after the rows above, so a 2.5.0 run book arrives in one run.
    ['awareness/PROJECT-AWARENESS.md', 'awareness/RUN-AND-DEBUG-AWARENESS.md', 'awareness'],
];
export const RUN_BOOK_MOVED = 'awareness/RUN-AND-DEBUG-AWARENESS.md';
// The domain a run switches on, and the docs that show it is one.
export const DOCS_SWITCH_ON: [string, string[]][] = [['preferences', ['GIT-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md', 'PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md']]];

// The retired docs-root key, and the default a release seeded for it.
export const DOCS_KEY = 'ALFRED_CODE_DOCS_PATH';
export const SEEDED_DOCS_ROOT = '.alfred/docs';
// The top-level names a docs root holds that are the stack's: today's domains and work folders, every older home a
// migration still moves on (DOCS_MIGRATIONS, the usage report, layout.mts LAYOUT_MOVES), the first-look map, and
// any folder holding a watch.json (a domain by definition). Everything else under the root is the project's.
export const STACK_DOCS = new Set([
    'architecture', 'code-style', 'preferences', 'decisions', 'tickets', 'explanations', 'awareness', 'work', 'quality', 'memory', 'ORIENTATION.md', '.branches',
    ...DOCS_MIGRATIONS.map(([from]) => from.split('/')[0]), USAGE_REPORT_OLD, ...LAYOUT_MOVES.map((m) => m.from),
]);

// THE NESTED .gitignore FILES an earlier release wrote, once one file carries their rules (the user's ruling of
// 2026-10-13: one .gitignore, the data root's). Each goes only while it holds exactly the stack's text and a stack
// file covers it: `docsCovered` - the docs rules are in the data root's file or the docs root's own stack file;
// `dataCovered` - the data root's file is the stack's. A file holding anything else is the project's and stays.
// serena's own folder file is serena's: it writes one whenever the folder has none (serena/project.py), so it is
// never touched.
export const NESTED_IGNORES: readonly NestedIgnore[] = [
    { at: 'docs', rel: 'history/.gitignore', text: '*\n' },
    { at: 'docs', rel: 'project-capabilities/.gitignore', text: 'credentials.local.env\n' },
    { at: 'data', rel: '.alfred-memory/.gitignore', text: '*\n' },
];

// The git preferences seed, and every seed a release shipped, verbatim, so an entry still as a release seeded it is told from the
// user's own text.
const STACK_SKILLS = path.join(import.meta.dirname, '..', '..', 'stack', 'skills');
export const GIT_SEED = path.join(STACK_SKILLS, 'capture-preferences', 'references', 'git-seed.md');
export const SHIPPED_GIT_SEEDS = ['git-seed-2.9.0.md', 'git-seed-3.19.6.md', 'git-seed-3.28.0.md'].map((name) => path.join(import.meta.dirname, name));
// The scripts a capture owns: each may be missing from a snapshot, so a caller loads or runs it inside a `try` or after a look.
export const CAPTURE = path.join(STACK_SKILLS, 'capture-preferences', 'scripts', 'preferences-command.mts');
export const TOOLS = path.join(STACK_SKILLS, 'capture-preferences', 'scripts', 'tools.js');
// The code that entry loads: a reader in this process requires it, and the entry is only spawned.
export const TOOLS_CODE = path.join(STACK_SKILLS, 'capture-preferences', 'scripts', 'tools-command.mts');
export const AWARENESS_SCRIPT = path.join(STACK_SKILLS, 'capture-awareness', 'scripts', 'awareness-state-command.mts');

// Time limits: the tools refresh, the language-server check, git's look at the state files, git's look for the repository's top.
export const TOOLS_REFRESH_MS = 60000;
export const TOOLS_LSP_MS = 30000;
export const STATE_GIT_MS = 10000;
export const TOP_GIT_MS = 5000;
// The entries a walk of a project with no git list reads at most.
export const WALK_ENTRIES_MAX = 20000;

// A git preferences entry's lines, as the capture's own parser reads them.
export const LOCKED = /<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/g;
// A whole line as the capture's parser reads it.
export const LOCKED_LINE = /^\s*<!--\s*locked:\s*[a-z][a-z-]*\s*-->\s*$/;
export const ID_LINE = /^\s*<!--\s*id:\s*[^\s]+\s*-->\s*$/;
export const FIELD_LINE = /^- (Rule|Scope|Why|Except|Check):\s*(.*?)\s*$/;
// Where a field's wrapped lines end, a blank line, a fence or the next field line aside.
export const WRAP_END = /^\s*(#{1,6}(\s|$)|<!--)/;
export const LOCKED_FIELDS = ['Rule', 'Scope', 'Why', 'Except', 'Check'];
