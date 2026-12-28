// The named values of the plan-status engine: the file's schema, the verbs and their flags, the exit codes, the lock, the texts
// and the patterns. plan-time.js takes the ones both engines share from here.
import type { ApprovalMode, TaskState, VerbTakes } from './plan-status-model.mts';

// ---- status.json (docs/plan-folder-contract.md) ----

export const STATUS_FILE = 'status.json';
export const SCHEMA = 1;
export const MAX_BYTES = 1048576;
// What `resume` prints at most. Claude Code reads back 30,000 characters of a shell result by default
// (BASH_MAX_OUTPUT_LENGTH, code.claude.com/docs/en/env-vars); past it the session gets a file and a preview, and the
// PF1 A/B (2026-11-14) saw a 60KB plan header reach it as a preview it never read. Past this, the long part is named
// for a Read instead of printed.
export const RESUME_MAX_CHARS = 24000;
export const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
export const STATUSES: readonly TaskState[] = ['todo', 'in_progress', 'blocked', 'done', 'failed'];
export const KEYS = ['schema', 'title', 'updatedAt', 'approvedAt', 'completedAt', 'tasks', 'reopenedAt', 'reopens',
    'retiredIds', 'dropped', 'gate', 'approval', 'resume', 'decisions', 'deviations', 'conformance', 'completion'];
export const TASK_KEYS = ['id', 'title', 'status', 'estimateMin', 'startedAt', 'doneAt', 'result', 'needs', 'why', 'card', 'by', 'waited'];
// Task keys an older engine's file may lack: a reader takes each as its default, and the next write adds it.
export const OPTIONAL_TASK_KEYS = ['waited'];
export const CAPS = { result: 2000, field: 1000, card: 6000, gate: 4000 };
export const APPROVAL_MODES: readonly ApprovalMode[] = ['session', 'agents', 'serial'];
export const TASK_ID = /^[1-9]\d*$/;
export const LISTS = ['reopens', 'retiredIds', 'dropped', 'decisions', 'deviations'];
export const TEMP_STALE_MS = 60000;
export const RENAME_RETRIES = 5;
export const RENAME_RETRY_MS = 20;
// What a rename answers while a scanner holds the file.
export const RETRY_CODES: ReadonlySet<unknown> = new Set(['EPERM', 'EBUSY', 'EACCES']);
// What an exclusive create answers while another call holds the lock.
export const HELD_CODES: ReadonlySet<unknown> = new Set(['EEXIST', 'EPERM', 'EBUSY']);
export const LOCK_SUFFIX = '.lock';
export const LOCK_RETRY_MS = 20;
export const LOCK_WAIT_MS = 1500;
export const LOCK_STALE_MS = 5000;

// ---- a call ----

export const EXIT_OK = 0;
export const EXIT_REFUSED = 2;
export const EXIT_NOT_STATUS_FILE = 3;
export const EXIT_WRITE_FAILED = 4;

export const VERBS = {
    write: ['sync', 'gate', 'approve', 'redesign', 'start', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop', 'cursor',
        'decide', 'deviate', 'conformance', 'complete'],
    read: ['resume', 'show', 'list', 'check', 'page'],
};
export const TASK_VERBS = ['start', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop'];
export const STDIN_VERBS = ['gate', 'approve', 'redesign', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop', 'cursor', 'decide',
    'deviate', 'conformance', 'complete'];
export const VALUE_FLAGS = ['plan', 'task', 'after', 'mode', 'wip-branch'];
// The one-line stdin labels each verb reads, also taken as `--<label> <text>` - the shape a run reaches for first (PF1
// A/B rep round, 2026-11-14: 3 of 3 auto-close runs wrote `complete --suite ...`, one never closed). The gate's block
// and add-task's card stay stdin only: each is many lines.
export const LABEL_FLAGS: Record<string, string[]> = {
    approve: ['words'], redesign: ['why'], done: ['result'], block: ['needs'], fail: ['why'], reopen: ['why'], drop: ['why'],
    cursor: ['note'], decide: ['choice', 'precedent'], deviate: ['what', 'why', 'asked'],
    conformance: ['verdict', 'reviewer', 'skipped'], complete: ['suite'],
};
export const BOOL_FLAGS = ['with-open', 'full', 'all', 'waited'];
// What each verb takes; `need` lists the flags it cannot run without. A verb the engine has no handler for yet is an
// unknown verb (plan-status-command.mts HANDLERS).
export const TAKES: Record<string, VerbTakes> = {
    sync: { flags: ['plan'], need: ['plan'] },
    gate: { flags: ['plan'], need: ['plan'] },
    approve: { flags: ['plan', 'mode'], need: ['plan'] },
    redesign: { flags: ['plan', 'task'], need: ['plan'] },
    start: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    done: { flags: ['plan', 'task', 'waited'], need: ['plan', 'task'] },
    block: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    fail: { flags: ['plan', 'task', 'wip-branch', 'waited'], need: ['plan', 'task'] },
    reopen: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    'add-task': { flags: ['plan', 'after'], need: ['plan'] },
    drop: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    cursor: { flags: ['plan'], need: ['plan'] },
    decide: { flags: ['plan', 'task'], need: ['plan'] },
    deviate: { flags: ['plan', 'task'], need: ['plan'] },
    conformance: { flags: ['plan'], need: ['plan'] },
    complete: { flags: ['plan', 'with-open'], need: ['plan'] },
    resume: { flags: ['plan'], need: ['plan'] },
    show: { flags: ['plan', 'full'], need: ['plan'] },
    list: { flags: [], need: [] },
    check: { flags: ['plan', 'all'], need: [] },
    page: { flags: ['plan'], need: ['plan'] },
};
// The lines a gate block carries, each by its label.
export const GATE_LABELS = ['Oriented', 'Asked', 'Decisions', 'Scope', 'Existence', 'Passes', 'Findings', 'Gated'];
export const LABEL_LINE_RE = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/;
export const LABEL_OPENS_RE = /^([A-Za-z][\w-]*):/;
export const FLAG_RE = /^--([^=]*)(?:=([\s\S]*))?$/;
export const LABEL_FLAG_RE = /^--([A-Za-z][\w-]*)(?:=([\s\S]*))?$/;
// The call in a shell command's text, and a line carried on to the next: Bash's backslash, PowerShell's backtick after a blank.
export const CALL_RE = /(?:^|[\s;&|(])node\s+(?:"([^"\n]*plan-status\.js)"|'([^'\n]*plan-status\.js)'|([^\s'";&|()<>]*plan-status\.js))(?=\s|$)/;
export const CALL_LINE_JOIN_RE = /(?:\\|(?<=[ \t])`)\r?\n/g;
export const CALL_ENDS = '|;&<>';
// A plan ref the shell still has to fill in names no plan.
export const UNREAD_REF_RE = /[$`]/;

// ---- the plan's Markdown ----

export const DOCUMENT_EXTENSION_RE = /\.md$/i;
// A fence's own line: three or more backticks or tildes, and what follows them.
export const FENCE_LINE_RE = /^(`{3,}|~{3,})(.*)$/;
export const CARD_RE = /^### Task ([1-9]\d*) - (.+)$/;
export const CARD_LIKE_RE = /^### Task(?: |$)/;
export const ESTIMATE_RE = /^\s*-\s*estimate:\s*(\d+)\s*m\b/i;
export const ADDED_HEADING_RE = /^### Task - (.+)$/;
export const ADDED_HEADING_OPENS_RE = /^### Task - /;
// A heading that ends a card or the Time section, and one that ends a card's own fields.
export const HEADING_LINE = /^#{1,3} /;
export const SECTION_RE = /^#{2,3} /;
export const TITLE_RE = /^# /;
export const TITLE_TAIL_RE = / - plan$/;
export const TASKS_HEADING = '## Tasks';
// What `resume` keeps free for the line that names the header, once the header itself is left out.
export const HEADER_NOTE_ROOM = 200;

// ---- the `## Time` section ----

export const TIME_HEADING = '## Time';
export const TIME_RULE = '---';
export const TIME_COLUMNS = '| Step | Estimate | Spent (wall clock) | Left (wall clock) | State |';
export const TIME_DIVIDER = '|---|---|---|---|---|';
// The ratio is live from this many counted done tasks.
export const CALIBRATION_MIN = 2;
export const WAITED_MARK = '(waited)';
export const TOTAL_LABEL = 'Total';
export const MS_PER_MIN = 60000;
export const MIN_PER_HOUR = 60;
export const SKIPPED = 'skipped';
// What the state column says for each task state.
export const STATE_WORDS: Record<TaskState, string> = { done: 'done', in_progress: 'in progress', todo: 'pending', blocked: 'blocked', failed: 'failed' };
// claude-kit's texts (`.claude/kit/plan-time.mjs`), and the no-estimates line.
export const RATIO_UNCALIBRATED = 'Ratio uncalibrated - estimates as written.';
export const RATIO_NO_ESTIMATES = 'Ratio uncalibrated - the plan carries no estimates.';
export const TIME_NOTE = 'Spent and Left are wall clock; the alfred-mods Plan tab shows working time.';
// A change line the section holds: `- <date> <time> <what>: total <before> → <after>`. No other bullet is the section's.
export const CHANGE_LINE = /^- \d{4}-\d\d-\d\d \d\d:\d\d .*: total .* → /;
export const LINE_BREAK_RE = /\r?\n/;
export const LINE_SPLIT_RE = /(\r?\n)/;
// Line breaks and tabs in a title become one space; any other control character goes.
export const TITLE_BREAK_RE = /[\r\n\t\u2028\u2029]+/g;
export const TITLE_CONTROL_RE = /[\x00-\x1f\x7f-\x9f]/g;
export const BOM = '\uFEFF';
export const WHY_TWO = 'two Time sections';
export const WHY_NO_RULE = 'the Time section has no closing ---';

// ---- the wip route ----

// The folders of the data root that are no work of a task.
export const WIP_NOT_WORK = ['state', 'statistics'];
// A path the move prints is C-quoted when it holds a control character, a quote or a backslash, as `git status` prints it without -z.
export const PATH_QUOTE_RE = /[\x00-\x1f\x7f-\x9f\u2028\u2029"\\]/;
export const PATH_ESCAPES: Record<string, string> = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '\b': '\\b', '\f': '\\f', '\v': '\\v', '\x07': '\\a', '"': '\\"', '\\': '\\\\' };
// A path `git hash-object --stdin-paths` cannot take as a line of its own.
export const UNLISTED_PATH_RE = /^"|\n/;
export const WIP_GIT_TIMEOUT_MS = 15000;
export const WIP_GIT_BUFFER = 64 * 1024 * 1024;
// A branch the stack makes for a failed step's work: `wip/` and one or more name parts of letters, digits, dot, dash.
// The permission-park shell rules and the commit gate take it from this engine, never the reverse, since the plugin route copies only
// the engines.
export const WIP_BRANCH_RE = /^wip\/[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
// A file that holds credentials, by its name alone (a short copy of the secret guard's by-name list: the engine is copied to a
// project by itself and cannot import the guard). `start` never hashes one - `git hash-object -w` would leave its text as a loose
// object in .git/objects - and `fail` never lists one to move, so no credential is committed to a wip branch. A dotenv template is no credential.
export const SECRET_NAME_RE = /(?:^|\/)(?:\.envrc|\.env(?:\.(?!(?:example|sample|template|dist)$)[^/]*)?|\.secrets|\.mcps-secrets|\.sensitive-data|\.netrc|_netrc|\.pgpass|\.npmrc|\.pypirc|\.git-credentials|\.vault-token|\.htpasswd|id_(?:rsa|dsa|ecdsa|ed25519)(?:_[\w-]+)?|credentials\.json|client_secrets?\.json|service[-_]?account[\w.-]*\.json|[^/]+\.(?:pem|key|ppk|p12|pfx|jks|keystore|kdbx))$/i;
export const FILES_LINE_RE = /^\s*[-*]\s*files:[ \t]*(.*)$/i;
export const NESTED_ITEM_RE = /^\s{2,}[-*]\s+(.+)$/;
// One path of a card's line, with the mark after it and the comma that leads to the next: a backticked one whole, else the words
// up to the card's own mark, else one word.
export const CARD_PATH_RE = /^\s*(?:`([^`]+)`|`?([^`,\s]+(?: (?!- )[^`,\s]+)*?)(?=\s*\((?:create|modify)\b)|`?([^`,\s]+)`?)\s*(?:\([^)]*\))?\s*(,)?/;
// The temp file the engine makes beside a plan document, after the document's own name; and the engine's files in a plan folder.
export const DOC_TEMP_RE = /^\.\d+\.tmp$/;
export const ENGINE_FILE_RE = /^(?:status|scoring)\.json(?:\.lock|\.\d+\.tmp)?$/;
