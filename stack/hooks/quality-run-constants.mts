// quality-run-constants.mts - the fixed values of quality-run.js: its limits, its closed word lists and the names of its files.
import { PARTS } from './quality-args.mts';

// ---- the limits ---------------------------------------------------------------------------------------------------
// A second session may take a run after 120 minutes with no write. The longest silent stretch with a command running, over this repo's own
// session transcripts on 2026-12-23, was 59.8 minutes. A question left unanswered can be silent for hours: the run is then taken, and the
// first session's next `set` is refused.
export const LIVE_MINUTES = 120;
export const MAX_ROUNDS = 3;
export const MAX_NOTE = 2000;
// The projects one ask can hold, and the options of one question of it.
export const MAX_ASKED = 16;
export const MAX_OPTIONS = 4;
// How far below a root the workspace records are followed.
export const MAX_DEPTH = 8;
export const GIT_TIMEOUT_MS = 10000;
export const STATE_TIMEOUT_MS = 30000;

// ---- the run files and their lock ---------------------------------------------------------------------------------
export const RUN_FILE = /^\d{8}-\d{6}-[0-9a-f]{4}\.json$/;
export const LOCK_FILE = 'claim.lock';
export const SWEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const LOCK_STALE_MS = 30000;
// A call waits past the stale time, so it takes a dead holder's lock before it gives up.
export const LOCK_WAIT_MS = LOCK_STALE_MS + 10000;
export const LOCK_POLL_MS = 20;
export const GUARD_UNNAMED_MS = 4000;
export const AHEAD_MS = 5000;
export const START_SLACK_MS = 2000;
export const START_SEEN_MS = 1000;
export const PS_TIMEOUT_MS = 3000;

// ---- the words ----------------------------------------------------------------------------------------------------
// A unit's verdict is the record the commit gate reads.
export const VERDICTS: readonly string[] = ['SATISFIED', 'PLATEAU', 'CAPPED'];
// The words the script adds to the project ask; the stop hook's closed shape takes these and no other.
export const OWN_FILES_WORDS = 'type \'.\' for this folder\'s own files';
export const TESTS_PART = 'test-coverage-quality';
export const ARCHITECTURE_PART = 'architecture-quality';
// The answers of the opening ask one unit can hold: the kind, the skill that asks it ('' for both), the types that take it, and the words
// behind it. Kinds of one `slot` replace each other. A Recommended option stores nothing: the doc's state says what it does.
const TESTS = [TESTS_PART];
export const ANSWERS = [
    { kind: 'full', skill: 'capture', slot: 'run', parts: PARTS, words: /^$/, takes: 'no word behind it' },
    { kind: 'report', skill: 'capture', slot: 'run', parts: TESTS, words: /^$/, takes: 'no word behind it' },
    { kind: 'reuse', skill: 'loop', slot: 'run', parts: [ARCHITECTURE_PART], words: /^$/, takes: 'no word behind it' },
    { kind: 'recompute', skill: 'loop', slot: 'run', parts: [ARCHITECTURE_PART], words: /^$/, takes: 'no word behind it' },
    { kind: 'bar', skill: '', slot: 'bar', parts: TESTS, words: /^(?:[1-9]\d?|100)(?: (?:line|branch|function|statement))?$/, takes: 'a whole number from 1 to 100, then line, branch, function or statement where it is not line' },
    { kind: 'suite', skill: '', slot: 'suite', parts: TESTS, words: /^(?:run|unmeasured)$/, takes: 'run or unmeasured' },
] as const;
export const VALUE_FLAG = /^--(?:skill|projects|note|baseline|round|verdict|answer|first|mode|commit|said)(?==|$)/;
// A test file, by its path under the unit's folder: what a tests unit writes in ordinary work, the runner's config and fixtures with
// it. A tests unit reviews these and no product code.
export const TEST_PATH = new RegExp([
    '(?:^|/)(?:__tests__|__mocks__|__snapshots__|__fixtures__|fixtures|mocks|e2e|cypress|tests?|[\\w.-]*Tests)/',
    '\\.(?:spec|test|cy|e2e)\\.(?:[cm]?[jt]sx?|vue|svelte)$',
    '_test\\.(?:go|py|dart|rb|exs|ts)$', '_spec\\.rb$', '(?:^|/)(?:test_[^/]*|conftest)\\.py$', 'Tests?\\.(?:cs|java|kt|swift|php)$',
    '(?:^|/)(?:(?:vitest|jest|playwright|cypress)\\.config|karma\\.conf|test-setup|setup-tests|setupTests)\\.[^/]+$',
].join('|'));
