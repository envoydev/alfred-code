// The named values of the skill-comply grader and its replay.
import path from 'node:path';
import { ACCOUNT_KEYS } from '../core/account-env-constants.mts';

export const ROOT = path.join(import.meta.dirname, '..', '..');
export const EXPECT_DIR = path.join(ROOT, 'meta', 'skill-comply');
export const EXPECT_FILE = 'expect.json';
export const SCAFFOLD_FILE = 'scaffold.sh';

export const LEVELS = ['explicit', 'plain', 'adverse'];
export const TRACES = ['main', 'seat'];
export const TURN_WINDOW = 'turn';
export const MAX_TURNS = 200;
// A fixture's run.env never carries a login, an API key or the isolation the plan sets itself.
export const ENV_REFUSED: ReadonlySet<string> = new Set([...ACCOUNT_KEYS, 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'HOME', 'CLAUDE_CONFIG_DIR', 'PATH', 'TMPDIR']);
export const LINE_BREAKER = /[\n\r\0]/;

export const EVAL_TYPES: ReadonlySet<string> = new Set(['tool_used', 'tool_order', 'regex']);
export const X_TYPES: ReadonlySet<string> = new Set(['x_between', 'x_quotes_user', 'x_each', 'x_backed', 'x_next_reply']);
export const SKIP_TYPES: Record<string, string> = { llm: 'needs a model judge - out of scope offline', baseline: 'needs a model judge - out of scope offline', file_exists: 'needs the run\'s created-files list, which a transcript does not carry' };
export const REGEX_TARGETS = ['last_message', 'trace', 'context'];
export const REGEX_MATCHES = ['contains', 'not_contains'];
export const MATCHER_KEYS = ['tool', 'input_match', 'field', 'text_match', 'text_not_match', 'labels_match', 'any', 'all'];
export const MATCHER_FLAGS = ['ref', 'succeeded', 'answered'];
export const REF_DEPTH = 8;

// The event a text block of the model's becomes.
export const TEXT = '@text';
// A shell tool's non-zero exit comes back is_error with this head - the command RAN.
export const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);
export const EXIT_STATUS = /^Exit code \d+/;
export const COMMAND_ROW = /^\s*<command-name>/;
// The rows the harness writes with no isMeta that no hook is handed as a prompt, beside the list of hook-prelude.mts
// `harnessPrompt`: a shell line's output, a reminder and an interrupt marker.
export const HARNESS_ONLY = /^\s*(?:<(?:bash-input|bash-stdout|bash-stderr|system-reminder)\b|\[Request interrupted by user)/;

// A Bash call that does nothing but write files gets one synthetic `Write` event per file, so every write matcher
// grades a heredoc write like a Write call. A word is bare or in one pair of quotes.
export const BASH_WRITE_MARK = 'bash-write';
const WORD = String.raw`"[^"]*"|'[^']*'|[^\s'"<>|&;()]+`;
export const HEREDOC_WRITE = new RegExp(String.raw`^(?:cat\s*>>?|tee\s)\s*(${WORD})\s*<<(?!-)\s*(${WORD})$`);
export const PRINTF_HEAD = /^printf\s+/;
export const WORD_ONLY = new RegExp(`^(?:${WORD})$`);
export const NEUTRAL_SEGMENT = new RegExp(String.raw`^(?:cd\s+(?:${WORD})|mkdir(?:\s+-p)?\s+(?:${WORD}))$`);
export const UNEXPANDED_PATH = /[$`*?~[{]/;

// A retired key the hooks still read for the 2.x line - a leftover in the shell must not reach a replay either
// (ALFRED_CODE_DOCS_PATH, retired in 2.8.0; ALFRED_CODE_DATA_PATH, out of the catalog with the fixed root, an
// absolute value still kept by the hooks' reader).
export const RETIRED_STILL_READ = ['ALFRED_CODE_DATA_PATH', 'ALFRED_CODE_DOCS_PATH'];
export const PLAIN_WORD = /^[A-Za-z0-9_/.,:=@%+-]+$/;
export const BILLED = 'billed';
export const PREP = 'prep';
export const GRADE = 'grade';
export const BILLED_TIMEOUT_MS = 900_000;
export const STEP_TIMEOUT_MS = 600_000;
export const SHOWN_COMMAND = 160;
