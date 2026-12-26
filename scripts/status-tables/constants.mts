// The named values of `/alfred-code:status`'s tables: the areas, the bounds of the child calls, and the fixed text and patterns.
import type { CapturedFrom } from './types.mts';

export const USAGE = 'usage: node scripts/status-tables.js --root <dir> --areas <general|1-8>[,<general|1-8>...]  (general, 1 skills, 2 agents, 3 rules, 4 hooks, 5 plugins, 6 environment, 7 usage, 8 generated docs & data)';
export const EXIT_USAGE = 2;

// One child's bound, the usage area's, and the deadline of the whole call.
export const CHILD_MS = 20_000;
export const USAGE_MS = 60_000;
export const DEADLINE_MS = 100_000;
export const AREAS = ['skills', 'agents', 'rules', 'hooks', 'plugins', 'environment', 'usage', 'generated docs & data'] as const;

export const HOOKS_VIA_PLUGIN_KEY = 'ALFRED_CODE_HOOKS_VIA_PLUGIN';

// The rules a run writes itself, shown as GENERATED.
export const GENERATED_RULES = new Set(['alfred-awareness', 'alfred-architecture']);
// An area with no row shows its banner and `none installed`, never silence.
export const NONE = 'none installed';

// The general table (step 2).
export const GENERAL_HEAD = ['item', 'value'];
export const NO_STAMP = 'no stamp - source never resolved at install time';
export const NO_CLI = 'claude CLI unavailable';
export const NOT_LISTED = 'alfred-code is not in the plugin list';
export const NO_ENGINE = 'engine not installed - /alfred-code:update copies it';
export const NO_PLAN = 'no plan';
export const DEFAULT_SCOPE = 'project';
export const PENDING = 'pending (run /alfred-code:init)';
export const SHORT_SHA = 7;
export const FULL_COMMIT = /^[0-9a-f]{40}$/i;

export const DOCS_ROOT = '.alfred/docs';
export const DATA_KEY = 'ALFRED_CODE_DATA_PATH';
export const DATA_LEFTOVER = '(leftover - /alfred-code:update moves it into .alfred and removes the key)';
export const DOCS_LEFTOVER = '(leftover - /alfred-code:update moves the docs and removes it)';

export const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;
export const CHILD_ROLE = /^child of/;
export const GONE_CHILD = /^child: .*\tgone$/;
export const PLAN_CHECK_PROBLEM = /^!! /;
// The exit status of `plan-status.js check` that found problems and printed them.
export const PROBLEMS_EXIT = 3;
export const LIST_NOTE = /^(plan-status: |flat: |no plan$)/;
export const FLAT_LINE = /^flat: (\d+)$/;
// The lines of `workspace.js status` the body pastes under the table; a line may carry two spaces of indent.
export const PASTED_WORKSPACE = /^\s*(docs: |memory: |secrets: |models: |links: |held for members: |mcp |!!)/;

// The files of area 8 under the docs root, and what each one's `captured` cell reads.
const STAMPED = [
    'awareness/ARCHITECTURE-AWARENESS.md', 'awareness/watch.json', 'quality/ARCHITECTURE-ASSESSMENT.md', 'quality/CODE-ASSESSMENT.md', 'preferences/PROJECT-CODE-PREFERENCES.md',
    'preferences/GIT-PREFERENCES.md', 'preferences/TOOLS-PREFERENCES.md', 'awareness/AGENTS-AWARENESS.md', 'awareness/RUN-AND-DEBUG-AWARENESS.md', 'awareness/RELATED-PROJECTS-AWARENESS.md',
];
export const DOCS: { file: string; captured: CapturedFrom }[] = [...STAMPED.map((file) => ({ file, captured: 'stamp' as const })), { file: 'quality/COVERAGE-QUALITY.md', captured: 'bar' }, { file: 'quality/loops/', captured: 'dir' }];
export const HANDOFF_ROW = 'handoff notes (state/handoff)';
