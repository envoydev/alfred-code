// constants.mts - the named values of the layer-table gate (setup-plugin/hooks/guard-layer-table-command.mts): the marker and the valve, the tails it reads, the layers in their order, and the patterns that find a table call, an audit's redirect, a layer ask, a step banner and a walk.
// Values only: it imports nothing and reads nothing at load.

export const MARKER = 'alfred-code layer-table gate';
export const MAX_DENIALS = 3;

// How much of the transcript's end a gate reads: the ask's own checks, and a walk step, whose walk outlives typed replies.
export const TRANSCRIPT_TAIL = 512 * 1024;
export const WALK_TAIL = 2 * 1024 * 1024;

// A call of the layer script, whatever its flags.
export const SELECT_RE = /stack-select\.js\b/;
// A trailing-backslash continuation keeps the command on one logical line.
export const TABLE_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--table\s+["']?([a-z]+)/;
// validate's own audit battery (no --table footer to prove against - the calls redirect to a file);
// proof is the state word its rendered table is required to print verbatim.
export const AUDIT_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--(redundant|missing|evidence-gaps|judgment)\b/;
// The words that prove an audit's table is on screen.
export const AUDIT_PROOF = /\b(REDUNDANT|MISSING|DISABLED|JUDGMENT-DROP|JUDGMENT-ADD)\b/;
// B2 (R3): the ask's own question shows the rows only where a state word stands beside a NAME (an item with a '-', '_', '.'
// or '/' in it: 'MISSING (alfred-x, alfred-y)', 'MISSING: rules/x.md'). A count ('2 MISSING', 'MISSING: 3') names no row.
export const AUDIT_ROWS_NAMED = new RegExp(`${AUDIT_PROOF.source}[\\s:(,]*(?:(?:rule|agent|skill|hook|plugin)s?\\s+)?[A-Za-z0-9]+[-_./][\\w./-]*`);
// B2 (R2): an audit that printed nothing - or only the harness's placeholder - has no table to paste, but only where its
// stdout reaches the result: a call that redirects stdout to a file (`> f`, `>> f`, `| tee f`) always reads back empty, and
// its table is the file's, so such a call keeps the state-word proof.
export const NO_OUTPUT = /^(?:\(Bash completed with no output\))?$/;
export const STDERR_ONLY = /(?:^|[\s;|&])2>\s*(?:&\d|[^\s;|&]+)|[\s;|&]\d?>&\d/g;
export const STDOUT_TO_FILE = /(?:^|[\s;|&\d])>>?\s*[^\s&>|;]|&>|\btee\b\s+(?:-a\s+)?[^\s|;&-]/;
// W2.5: each file a stdout redirect (`>`, `>>`, `1>`, `&>`) or `tee [-a]` names, in order, quotes dropped (a quoted path keeps
// its spaces); the null device is no file.
export const TARGET_RE = /(?:^|[\s;|&\d])>>?\s*(?:"([^"]*)"|'([^']*)'|([^\s&>|;"']+))|\btee\b\s+(?:-a\s+)?(?:"([^"]*)"|'([^']*)'|([^\s|;&"'-][^\s|;&"']*))/g;
export const NULL_DEVICE = /^(?:\/dev\/null|nul)$/i;
// The text the gate says where it printed the table for the user; the void line and the 'no second void' check share it.
export const PRINTED = 'the gate printed the table for the user';
// The word that goes in front of each row an audit writes, so the paste carries a state word the audit proof accepts (its words:
// REDUNDANT, MISSING, DISABLED, JUDGMENT-DROP, JUDGMENT-ADD). The files hold the rows lowercase. A `no-evidence:` row is advisory
// and has no word; it stays as printed.
export const ROW_WORDS: Array<{ flag: RegExp; prefixes: string[]; word: string }> = [
  { flag: /--redundant\b/, prefixes: ['redundant:'], word: 'REDUNDANT' },
  { flag: /--missing\b/, prefixes: ['missing:'], word: 'MISSING' },
  { flag: /--evidence-gaps\b/, prefixes: ['evidence-missing:'], word: 'MISSING' },
  { flag: /--judgment\b/, prefixes: ['overlap:', 'dormant:'], word: 'JUDGMENT-DROP' },
];
// A table past this many characters is cut: the host keeps 10,000 characters of a `systemMessage` and replaces a longer one with a
// file path and a preview (code.claude.com/docs/en/hooks, read 2026-12-28).
export const PRINT_MAX = 9000;
// A file a table was sent to is read only as a regular file, no link, up to this size, straight inside a walk's run dir: the folder
// the resolve block makes, which holds the session's own id in RUN_SESSION.
export const FILE_MAX_BYTES = 256 * 1024;
export const RUN_DIR_NAME = /^alfred-code\.[A-Za-z0-9]{6}$/;
export const RUN_SESSION = 'run-session';
// Validate's per-layer table. The gate prints it and never voids for it.
export const RECONCILE_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--reconcile\s+["']?([a-z]+)/;
// Validate's own questions that name no item: the environment round and the user's own copies. A judgment row of an item no
// catalog holds, and the command that asks step 9.
export const OWN_QUESTIONS = /^\s*Environment:|of these adds are your own copies/;
export const ROW_OF_A_LAYER = /\bJUDGMENT-(?:DROP|ADD):\s*(?:rule|agent|skill|hook|plugin)s?\s+\S/;
// A layer's or the environment's round, whatever its wording: a count beside a state word, or the header.
export const ROUND_COUNT = /\b\d+\s+(?:MISSING|REDUNDANT|DISABLED)\b/;
export const ROUND_HEADER = /^\s*Environment\s*$/i;
export const KIND_AND_NAME = /\b(?:rule|agent|skill|hook|plugin)s?\s+['"`]?([\w-]+)/gi;
export const RECOMMENDED_TAIL = /\(Recommended\)\s*$/i;
// A typed slash command of the plugin, as the transcript holds it: the words alone or the harness's command tags.
export const PLUGIN_COMMAND = /^\s*(?:<command-(?:message|name)>\s*\/?|\/)alfred-code:([\w:-]+)/;
export const RECONCILE_TOTAL = /total:\s*\d+\s+(?:rules|agents|skills|hooks|plugins)\b/;
export const RECONCILE_ROWS = /total:\s*[1-9]\d*\s+(?:rules|agents|skills|hooks|plugins)\b/;
// An audit's own lines that no question rests on, a failed audit's lines, and a redirect that hides them.
export const AUDIT_SILENT = /^(?:dormant:|baseline:|\(Bash completed with no output\))/;
export const AUDIT_ERROR = /^(?:stack-select:|.*Error\b)/m;
export const STDERR_DROPPED = /(?:^|[\s;|&])2>>?\s*(?!&)/;
// Reports proven by their LAST line in the assistant text. `skip` is the flag that makes the same
// script print no table; `empty` is the all-clear line, which init's install phase and validate pass over silently.
const NEVER = /(?!)/;
export const INVENTORY_RE = /update-preflight\.js\b(?:[^\n]|\\\r?\n)*?--inventory\b/;
// F24 (2026-10-28): update's workspace plan prints its project table with a `total: <n> projects` line - a decision table
// only when that line is in its result (a standalone plan prints none).
export const WS_PLAN_RE = /workspace\.js\b(?:[^\n]|\\\r?\n)*?\bplan\b/;
export const WS_PLAN_PROOF = /total:\s*\d+\s+projects?\b/;
export const WS_PLAN_HEADER = /^project\s*\|/;
export const LAST_LINE_REPORTS = [
  { re: /plugin-settings\.js\b/, skip: /--apply\b/, empty: /nothing to offer/, name: 'plugin-settings report' },
  { re: /audit-install\.js\b/, skip: /--json\b/, empty: /nothing to report/, name: 'install audit' },
  // configure step 1's inventory table, proven by its `total: <n> installed` line (audit 2026-10-11, session 5e550055).
  { re: INVENTORY_RE, skip: NEVER, empty: NEVER, name: 'install inventory' },
];

// The five layers in the order init walks them.
export const ORDER = ['rules', 'agents', 'skills', 'hooks', 'plugins'];
// A layer's selection ask, by the walk's own templates (walk.md): 'Agents: install the marked rows?',
// 'Add to the installed skills?'. The paste check judges a table that RAN; a walk that never ran the
// layer's table at all asked with nothing on screen (the user's report of 2026-10-06: 'No tables with
// hooks, skills, agents, rules are shown'), so such an ask needs that layer's `--table` call since the
// typed prompt - judged only inside a walk (a `stack-select.js` call in the same span).
export const LAYERS = ORDER.join('|');
export const LAYER_ASK = new RegExp(`^\\s*(?:(${LAYERS})\\s*:|(?:add to|drop from) the installed (${LAYERS})\\b)`, 'i');

// THE SKELETON (audit 2026-10-11): init (both phases), configure and validate print one `[step n/N - <name>]` banner per step, a
// skipped step's banner with one line saying why. Six of six guided runs in one consuming project skipped banners
// (session 5e550021 printed 6 of 13, 5e550050 2 of 12), and nothing read the clause. Judged only inside such a run once
// it has printed a banner: every step number from the first banner seen since the typed prompt to the highest must have
// printed one. A run that prints none is not judged here (configure step 1's inventory gate catches its first ask).
// setup merged into init on 2026-10-17; init's bootstrap phase prints banners too.
export const GUIDED = /\balfred-code:(init|configure|validate)\b/;
export const BANNER = /\[step (\d+)\/(\d+) - /g;

// Card item 8 (2026-11-23): the PostToolUse void threw the user's answer away (a field session, twice). Measured on Claude Code
// 2.1.330 - a PreToolUse probe in three headless runs - a call's own message is not on disk when its PreToolUse hook starts
// but lands 444-539 ms into it, so F4's reading no longer holds: the paste check runs at PreToolUse first, after waiting for the
// ask's own row, and holds an unpasted ask before the user sees it. A row that does not come in time leaves the ask to
// the PostToolUse void, the net. An interactive session of 2.1.358 writes the row only after the hooks (2026-12-28): there the net acts.
export const ASK_ROW_WAIT_MS = 1500;
export const ASK_ROW_STEP_MS = 100;

// THE NEXT STEP (2026-10-21): a Bash walk step is judged against the walk so far - the latest layer table needs an
// answered ask after it, and init's walk (all five layers, in order) needs every earlier layer's table to have run before
// a later table, the prerequisite check (`--emit`) or the installer. Configure walks only the areas its user picked, so
// it gets the first check alone. Both are judged only since a typed init / configure prompt.
export const WALKS = /\balfred-code:(init|configure)\b/;
export const EMIT_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--emit\b/;
export const INSTALL_RE = /install[\\/]alfred-code\.js["']?\s+install\b/;
// What a typed row can be besides words: a slash command, or a shell line and its output.
export const SLASH_RE = /^\s*(?:<command-(?:message|name)>|\/[A-Za-z][\w:-]*(?:\s|$))/;
export const SHELL_ROW_RE = /^\s*<bash-(?:input|stdout|stderr)>/;
export const AREA_ASK = /^Which areas to adjust this run\?/;   // configure step 2's ask
