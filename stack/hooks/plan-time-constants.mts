// The named values of plan-time.js; the ones it shares with plan-status.js stand in plan-status-constants.mts. Where a text is the
// kit's (`.claude/kit/plan-time.mjs`), it says the same.
import type { StepFlag, StepState } from './plan-time-types.mts';

export const SEPARATORS = /[\\/]/;
// A bar that ends a table cell: one the section wrote as `\|` is a title's own.
export const CELL_BAR = /(?<!\\)\|/;
// A superpowers card: `### Task 3: Docs page`. The dash form of the plan folders (`### Task 3 - ...`) is not one.
export const SUPERPOWERS_CARD = /^### Task ([1-9]\d*): (.+)$/;
export const TITLE_LINE = /^# (.+)$/;
export const DATE_PREFIX = /^\d{4}-\d\d-\d\d-/;
export const DOCUMENT_EXTENSION = '.md';
export const STEP_PREFIX = 'T';
export const STEP_ID = /^T[1-9]\d*$/;
export const ESTIMATE_ARG = /^(T[1-9]\d*)=(-?\d+)$/;
// `<title>=<minutes>`: the title runs to the last `=`.
export const ADD_ARG = /^([\s\S]*\S)\s*=\s*(-?\d+)$/;
export const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// A step id the plan file may hold: no space, bar or control character.
export const BAD_STEP_ID = /[\s|\\\u0000-\u001f\u007f-\u009f]/;
export const STEP_STATES: readonly StepState[] = ['pending', 'in_progress', 'done', 'skipped'];

export const MIN_ESTIMATE_MIN = 0;
// The kit's own bound (`MAX_ESTIMATE_MIN`): a larger figure makes the kit's retry rule unreadable.
export const MAX_ESTIMATE_MIN = 100000;
export const RANGE_WORDS = `minutes must be a whole number from ${MIN_ESTIMATE_MIN} to ${MAX_ESTIMATE_MIN}`;
export const PLAN_FILE_VERSION = 1;
// The time of the plan file is UTC to the second, so the milliseconds go.
export const MS_SUFFIX = /\.\d{3}Z$/;
export const CREATED_KIND = 'created';
export const CREATED_SOURCE = 'claude';

// Where a plan document lives and where its plan file goes, as path segments under the project.
export const PLAN_DOC_DIR = ['docs', 'superpowers', 'plans'];
export const PLAN_FILE_DIR = ['.alfred-mods', 'plans'];
export const PLAN_FILE_FOLDER = PLAN_FILE_DIR.join('/');
export const PLAN_FILE_EXTENSION = '.json';
export const KIT_SCRIPT = ['.claude', 'kit', 'plan-time.mjs'];

export const TEST_NOW_ENV = 'PLAN_TIME_TEST_NOW';
export const TEST_NOW_ON = '1';
export const ENGINE_COMMAND = 'node .claude/hooks/plan-time.js';

// The flags that take a value, and the step flags among them.
export const STEP_FLAGS = ['start', 'done', 'skip', 'waited'] as const;
export const VALUE_FLAGS: string[] = ['estimate', 'add', 'now', ...STEP_FLAGS];
// The states a step may be in for each flag that names one.
export const FLAG_FITS: Record<StepFlag['kind'] | 'estimate', readonly StepState[]> = {
    start: ['pending'], done: ['in_progress'], skip: ['pending', 'in_progress'], waited: ['in_progress', 'done'], estimate: ['pending'],
};

export const EXIT_NOT_PLAN_FILE = 3;

export const USAGE = `${ENGINE_COMMAND} <plan.md> [--estimate T<n>=<min>]... [--start T<n>] [--done T<n>] [--skip T<n>] [--add '<title>=<min>'] [--waited T<n>]`;
export const WHY_NO_HEADING = 'no `### Task <n>:` heading in the plan';
export const WHY_KIT = "claude-kit keeps this project's plan times - use `node .claude/kit/plan-time.mjs`";
export const WHY_NOT_UNDER = `the plan must be a ${DOCUMENT_EXTENSION} file under ${PLAN_DOC_DIR.join('/')}/ whose real path is inside the project`;
export const WHY_NOW = `--now is for tests: it is honoured only with ${TEST_NOW_ENV}=${TEST_NOW_ON}`;
export const NO_SECTION_YET = 'plan-time: no step started - no Time section yet';
