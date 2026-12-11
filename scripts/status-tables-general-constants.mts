// The fixed text and patterns of the general-info table (`/alfred-code:status` step 2).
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

export const DATA_ROOT = '.alfred';
export const DOCS_ROOT = '.alfred/docs';
export const DATA_KEY = 'ALFRED_CODE_DATA_PATH';
export const DOCS_KEY = 'ALFRED_CODE_DOCS_PATH';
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
