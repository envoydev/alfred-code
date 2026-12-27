// shell-guards-constants.mts - every named value of the shell dispatcher and its parts: the guards it runs and their clock, the texts and
// routes of its own blocks, and the patterns its checks and its merge judge by.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.

export const SELF = 'shell-guards';

// The guards a shell call runs, in the manifest's order. A guard joins when its verdict is a
// function of the payload and the files it reads - true of all eleven, docs-session's and
// preferences-session's state files and the post-compaction hold's marker included. instrument-tool-usage is not here: it is wired on every tool (`.*`), so it would fire
// for Bash as well.
export const GUARDS = [
    'guard-protected-force-push',
    'guard-catastrophic-rm',
    'guard-read-whole-file',
    'guard-secret-value',
    'guard-web-command',
    'guard-ungated-commit',
    'guard-fresh-session-start',
    'guard-config-protection',
    'guard-cross-project-write',
    'docs-session',
    'preferences-session',
];
export const MATCHER = 'Bash|PowerShell|Monitor';
// Half of the row's own limit (30s per guard, scripts/install/settings-hook-table.mts): past it, counted from the process
// start, no further guard runs and the call is refused (shell-guards-merge.mts lateRefusal).
export const DEADLINE_MS = 15000 * GUARDS.length;
// A run past this writes one slow row (shell-guards-command.mts slowProbe).
export const SLOW_MS = 1000;

// What the first background call of an actor is told (RU04): the watch mechanics the quality-gates rule used to carry.
export const BACKGROUND_NOTE = 'Background wait (alfred-quality-gates.md): one command whose end is all that matters needs nothing more - its exit '
    + 're-invokes you. A suite of unknown length (failures show long before its end), a condition inside a run or across several '
    + 'arms takes the `Monitor` tool when you start it - on the failure lines plus an alert when the output goes quiet (deferred: '
    + '`ToolSearch select:Monitor` first). Poll it through `Monitor` or its new lines, never a whole-log re-read. A \'what is '
    + 'running\' check keys on a specific PID, marker file or output sentinel, never a bare process-name grep; task lists track '
    + 'tasks, not shells. Tell the user ONE start line - what runs and when it should finish - then nothing until the result or a '
    + 'failure: one watch whose command ends on either (an `until` on the result line or a crash signature), never a reply per '
    + 'sample, never silence past the finish time you gave.';
// What the first Monitor call of an actor is told (audit 2026-10-20 C32, 5e550011 / 5e550087): the note above rode only a
// background Bash call, 1.5h before the Monitor whose per-sample lines woke 12 turns (2.8M) - every printed line is a wake.
export const MONITOR_NOTE = 'Monitor watch: every line this command prints wakes a turn. Print only on a change, a threshold, the result or a '
    + 'failure signature - never a line per sample or per loop pass (`while true; do echo ...; sleep 30; done` wakes you every 30s) - '
    + 'and end the command on the result or a crash. Tell the user ONE start line - what runs and when it should finish - then '
    + 'nothing until the result or a failure: never a reply per wake, never silence past the finish time you gave.';
// The foreground-wait denial, on the Bash tool (audit 2026-10-10 C25) and the PowerShell tool (hooks audit 2026-11-29 B13-RG1).
export const FOREGROUND_WAIT = 'Blocked: a FOREGROUND wait - nothing ran. Wait in the background instead:\n'
    + '  - the same command with `run_in_background: true` - its exit re-invokes you, and you keep working meanwhile;\n'
    + '  - or the `Monitor` tool on the condition or the log line (deferred: `ToolSearch select:Monitor` first).\n'
    + 'A sleeping `until` / `while` loop, a `tail -f` or a chain of bounded waits - in PowerShell a `while` / `do` loop that runs\n'
    + '`Start-Sleep`, or a `Get-Content -Wait` - holds this turn and every message the user queues until it ends (measured: a\n'
    + 'question waited 6m58s; a sentinel that never matched ran the full 600s).';
// The routes of the dispatcher's own blocks, each the step that gets the work done where the block stopped it.
export const SEAT_WRITE_ROUTE = 'run the read form of the command (git diff, git status, a dry run), or put the change in your report for the caller to apply';
export const FOREGROUND_WAIT_ROUTE = 'run the same command with run_in_background: true, or watch the condition with the Monitor tool';
export const ZSH_QUOTE_ROUTE = 'run the command with the bare pattern quoted, as the text gives it';
export const TOO_LONG_ROUTE = 'run a smaller piece of the command that the guards can read';
export const ZSH_ABORTS = 'zsh expands a bare pattern in this command, and aborts the whole command when it matches nothing';
export const CREDENTIAL_MASKED = 'A credential is masked here';

// The seats that only observe (shell-guards-seat.mts), and the git calls beside gitMutates that move a repository.
export const READ_ONLY_SEAT = /^(?:alfred-code:)?(?:[a-z][\w-]*-verifier|[a-z][\w-]*-solution-designer|integration-reviewer|security-auditor|evidence-gatherer|[a-z][\w-]*-analyzer|issue-diagnoser-[a-z][\w-]*)$/;
export const SEAT_GIT_WRITES = new Set(['update-index', 'update-ref', 'symbolic-ref', 'worktree', 'gc', 'prune', 'notes', 'replace', 'filter-branch', 'read-tree', 'checkout-index']);
// The verbs whose dry run writes nothing (a push's and a clean's have readers of their own, `pushDryRun` and `cleanDryRun`), its short spelling (no such flag on `commit`,
// where `-n` is --no-verify), what takes it back - git takes `--no-dry-run` cut as short as `--no-d` on every verb here - and the flags that take no next word.
export const DRY_RUN_VERBS = new Set(['add', 'commit', 'mv', 'prune', 'rm', 'worktree']);
export const SHORT_DRY_RUN = /^-[aAdfqruvxX]*n[aAdfqruvxX]*$/;
export const DRY_RUN_OFF = /^--no-d/;
export const FLAG_WITHOUT_VALUE = /^-[aAdfnqruvxX]+$|^--(?:all|cached|force|quiet|verbose)$/;
// A word the shell rewrites before git sees it: it may turn into any other word.
export const SHELL_BUILT = /[$`{}*?[\]]/;
export const SYMBOLIC_REF_READ_FLAG = /^(?:-q|--quiet|--short|--(?:no-)?recurse)$/;

// The shells whose name the Bash tool's shell is read by.
export const BASH_TOOL_SHELLS = new Set(['bash', 'zsh']);
// The shell text the guards read: past this a guard's work can outlast the hook (`rm` of 100,000 names ran 190 s).
export const PARSED_MAX_CHARS = 256 * 1024;
export const LENGTH_GUARDS = ['guard-catastrophic-rm', 'guard-cross-project-write'];
// An opener line that only writes its quoted-tag heredoc to a file: `cat > f <<'TAG'`, either order, `mkdir -p d &&` first.
const DATA_WORD = `"[^"$\`\\\\]*"|'[^']*'|[\\w./-]+`;
export const DATA_OPENER = new RegExp(`^[ \\t]*(?:mkdir -p [\\w./ -]+&&[ \\t]*)?cat(?:[ \\t]*>>?[ \\t]*(${DATA_WORD}))?[ \\t]*<<-?[ \\t]*(['"])[\\w.-]+\\2(?:[ \\t]*>>?[ \\t]*(${DATA_WORD}))?[ \\t]*$`);

// The most every bounded wait of a command may take together, and the longest command read for a loop or a wait, in Bash and in PowerShell.
export const WAIT_MAX_S = 120;
export const LOOP_MAX_CHARS = 50000;
export const SECONDS_PER_UNIT: Readonly<Record<string, number>> = { '': 1, s: 1, m: 60, h: 3600, d: 86400 };
// The marker of an actor's first background or Monitor call.
export const NOTE_PREFIX = 'alfred-bg-note-';

// What zsh would expand: a tool's own glob as an option's value or as the next word, and a bare word opening with `=`.
const BARE = "[^\\s;|&()<>'\"`\\\\$]*";
const WORD_START = '(^|[\\s;|&(])';
const WORD_END = '(?=$|[\\s;|&()<>])';
export const OPTION_GLOB_RE = new RegExp(`${WORD_START}(--(?:include|exclude|exclude-dir)=)(${BARE}[*?[]${BARE})${WORD_END}`, 'g');
export const FIND_GLOB_RE = new RegExp(`${WORD_START}(-(?:i?name|i?path|i?wholename))(\\s+)(${BARE}[*?[]${BARE})${WORD_END}`, 'g');
export const EQUALS_WORD_RE = new RegExp(`${WORD_START}(=${BARE})${WORD_END}`, 'g');
// A shell test and its closer: `==` in one is an operator.
export const TEST_CLOSERS: Readonly<Record<string, string>> = { '[[': ']]', '((': '))' };

// The sed check reads no file past this size, and no command with more files than this.
export const SED_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const SED_FILES_MAX = 4;

export const NOT_RUN_RE = /^alfred-code [\w-]+: [^\n]* did not run\b[^\n]*$/m;
// deny > defer > ask > allow (code.claude.com/docs/en/agent-sdk/hooks, 'Register multiple hooks').
export const RANK: Readonly<Record<string, number>> = { allow: 1, ask: 2, defer: 3, deny: 4 };
// Two guards outside PROTECTIVE judge one critical act each: a commit, a push or a merge, and a guard switched off. The words a call
// that does one shows, every pattern of a row together; any other call goes on when the guard fails. The first row speaks only where
// the gate's own readers give no answer (publishes): 'git log origin/release' shows its words too. The second row names
// the files the config guard watches (settingsAt, STORE_RE), the two folders named whole (a copy, an extract, a removal, a `cd`) and
// the plugin CLI; a line that only reads them is none of its matter (onlyReads).
export const COMMIT_GATE = 'guard-ungated-commit';
export const CRITICAL_MATTER: Readonly<Record<string, readonly RegExp[]>> = {
    [COMMIT_GATE]: [/\b(?:git|gh|glab|hub|tea|az)\b/i, /\b(?:commit|push|merge|release|create|completed)\b/i],
    'guard-config-protection': [new RegExp([
        String.raw`(?<![\w.-]|\.vscode[\\/])(?:managed-)?settings(?:\.local)?\.json|managed-settings\.d\b`,
        String.raw`\.alfred[\\/](?:\.?variables|workspace\.json|\.sensitive-paths|stack(?:[\\/]rules\b|[\\/]?(?![\w.\\/-])))`,
        String.raw`\.(?:claude|cursor)[\\/]hooks|\.(?:claude|alfred)[\\/]?(?![\w.\\/*-])`,
        String.raw`ALFRED_CODE_|\bclaude(?:\.\w+)?["']?\s+plugins?\b`,
    ].join('|'), 'i')],
};
export const FORGE_PATH = /\/(?:pulls|pullrequests|merge_requests|merges|refs|branches|tags|releases|contents|graphql|repository\/(?:commits|files))\b/i;
// The helper's recommendation line ends each of its prompts (hook-prelude-constants.mts ASK_RECOMMENDATION). Joined prompts keep it once,
// after the last text, so the user reads one recommendation and never a copy beside each harm.
export const RECOMMENDED_LINE_RE = /\nRecommended: [^\n]*$/; // its own line only: a missing-helper ask's mid-line advice stays
export const LATE_ADVICE = 'The machine is slow, nothing is wrong with the call. Wait, then send the same call once more. Do not split or reword it.';
// What a block ask's context names the full reason after (hook-prelude-constants.mts ASK_CONTEXT_MIDDLE).
export const DECLINED_MARK = 'If the user declined: ';
