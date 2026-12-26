// guard-stop-contract-background-constants.mts - the patterns of background work: a server, a watch, a launch, its end.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// --- 2.1.6 H4: the main session's OWN background work ------------------------------------------------
// A close that reports a step done while work THIS session launched is still out - an async Agent, a
// run_in_background shell, a Monitor still watching - is a status line: that work's completion notice is what
// re-invokes the session, so nothing waits on the user. Two such closes were blocked in one orchestrating
// session (2026-09-29), each naming the agents still running and that their reports would wake it. The
// SubagentStop branch asks the same question of a subagent (`reportsBack`, guard-stop-contract-stop-1.mts); here it is asked of the
// transcript's newest 8MB. A launch is a tool_use whose result says it went to the background (an Agent's
// `async_launched`, a shell's background task id, a Monitor's task id); it ends when a <task-notification>
// naming its tool-use id or task id carries a <status> - a Monitor also on its expiry - or a TaskStop names it.
// A SendMessage to an agent this window has seen (launched, or named by a notice) relaunches it (review m3). A
// `run_in_background` dev server, preview or watcher (`dev`, `serve`, `start`, `watch`, `preview`, `--watch`,
// `tail -f`) never completes, so it is no work that reports back (review B2).
// true: live work; false: none; null: unknown - no transcript, a window short of the file's start that holds
// none (a launch may sit before it), or a notice for work this transcript never launched: a hand-off session
// inherits its predecessor's agents (measured: the orchestrator whose closes were blocked was one).
// A background shell that serves or watches never completes, so it is no work whose notice will wake the session (review
// B2; re-verify N-B2 added `dotnet run`, `docker compose up` without `-d`, `uvicorn --reload`, `hugo server`). A `dev`
// between two slashes is a path segment, never a server: `2>/dev/null` made a finite `docker info ... sleep 5` poll a
// server, and its live wait was blocked as a done-close (audit 2026-10-20 C02, 5e550016); `bin/dev` stays one.
export const NEVER_ENDS_RE = /\b(?:(?<!\/)dev|dev(?!\/)|serve|server|start|watch|preview)\b|--(?:watch|reload)\b|\btail\s+-[fF]\b|\bdotnet\s+(?:run|watch)\b|\bdocker(?:-compose|\s+compose)\s+up\b(?![^;&|]*\s(?:-d|--detach)\b)|\b(?:uvicorn|gunicorn|hypercorn|nodemon|live-server|http-server)\b|\bflask\s+run\b|\brails\s+s(?:erver)?\b|\bhttp\.server\b/;
// ...and the list of servers is never complete (re-verify 2 R2-B1: `runserver`, `port-forward`, `ngrok`, `node app.js`,
// `docker run -p` each held the exemption open), but the list of work that finishes is longer still: a script no list names
// (`python3 tools/lanes.py run x > log`) held a wait blocked for 20 minutes (session audit 2026-11-27 B11, S02). So a
// background shell counts as live work unless it serves or watches (`serverShell`), and it stops counting once it is older
// than BACKGROUND_STALE_MS (`backgroundStale`; the call's `timeout` is no bound for it): a server nobody listed, or a hung
// command, then holds only until that limit. FINITE_RE, the old gate, is gone.
export const BACKGROUND_STALE_MS = 60 * 60 * 1000;
export const NEVER_ENDS_EXTRA_RE = /\s-w\b|--watch\w*|\bdocker\s+run\b[^;&|\n]*\s(?:-p|--publish)\b|\bvite\b(?!\s+build)|(?:(?:^|[;&|]\s*|\b(?:npx|bunx|dlx|exec)\s+)storybook\b|\bstorybook\s+dev\b|(?<![\w-])start-storybook\b|\b(?:npm|pnpm|yarn)\b(?![^;&|\n]*\s(?:install|i|add|ci|remove|uninstall|update|up)\b)[^;&|\n]*?\s(?:run\s+)?storybook\b(?![-\w])|\b(?:nx|turbo)\s+run\s+(?:\S*:)?storybook\b(?![-\w]))(?![\s:-]build\b)|\bjupyter\s+(?:notebook|lab)\b|\bkubectl\s+proxy\b|\bssh\b[^;&|\n]*\s-N\b|\bng\s+test\b(?![^;&|]*--watch=false)|\blogs?\s+-f\b|port-forward|\bngrok\b|runserver/;
// A CI watch ENDS with the run it watches (`gh run watch`, `gh pr checks --watch`): read as a never-ending watcher, a close
// waiting on an armed one was blocked while it ran for 9 more minutes (audit 2026-10-10 C15, 5e550036).
// On any forge it is the concept (forge.mts `pipeline.watch`: `gh run watch`, `glab ci status --live`, a CLI nobody
// listed); the regex is the reading when the classifier is missing.
export const FINITE_WATCH_RE = /\bgh\s+(?:run\s+watch|pr\s+checks\b[^;&|\n]*--watch)\b/;
// A shell variable named like a server word is no server (usage audit 2026-11-03 U07: `start=$(date +%s); npm test; echo
// $(( $(date +%s) - start ))` read as `start`): assignments, arithmetic expansions and variable references are left out
// of the server read - `PORT=3000 npm start` still names its server.
export const SHELL_ARITH_RE = /\$\(\((?:[^()]|\([^()]*\))*\)\)/g;
export const SHELL_ASSIGN_RE = /(?:^|[;&|\s])[A-Za-z_]\w*=(?:\$\([^)]*\)|"[^"]*"|'[^']*'|\S+)/g;
export const SHELL_VAR_RE = /\$\{?[A-Za-z_]\w*\}?/g;
// A folder a call runs in ('--prefix packages/server', '-C', '--cwd', 'cd') and the stack's own plan and receipt scripts are no
// server's name either ('plan-status.js start').
export const SHELL_FOLDER_RE = /((?:(?<![\w-])(?:--prefix|--cwd)(?:=|\s+))|(?<![\w-])-C\s+|(?<![\w./-])cd\s+)(?:"[^"]*"|'[^']*'|[^\s;&|)]+)/g;
export const OWN_SCRIPT_RE = /(?<![^\s;&|])[^\s;&|]*\b(?:plan-status|receipt)\.js\b[^;&|\n]*/g;
export const MONITOR_END_RE = /\bMonitor (?:expired|stopped|ended|exited)\b|\bexpired after\b/i;
// The harness's own task registry is read before the transcript, which lags the turn: a Stop payload's `background_tasks`
// (code.claude.com/docs/en/hooks, 'Stop input': present when the registry is reachable, empty when nothing is in flight;
// at SubagentStop it is the PARENT's, so it is read at Stop only - audit 2026-10-08). A subagent, workflow, teammate, cloud
// session, MCP task or monitor ends and reports; a shell counts on the same terms as above, never a server or watcher.
// null: no registry in the payload.
export const SETTLED_STATUS = /^(?:completed?|done|failed|killed|stopped|cancell?ed|error|finished)$/i;
// The words a close uses for such work when the transcript cannot be read: an agent, a review or an
// implementer as the running noun, or a waiter that wakes the session. Read ONLY when liveBackgroundWork()
// answers null - a readable transcript with nothing out keeps the measured stall ('done, and the X is still
// running') blocking whatever it is called.
// Retune 3.7.1: the seats and checks a close names as running are the same work ('Seat B ... is still running', 'The backend
// Measurements check is still running', 'The idle-compaction audit is running' - 4 corpus closes held with no registry).
export const RUNNING_NOUN_RE = /\b(?:agents?|reviews?|reviewers?|implementers?|seats?|subagents?|forks?|workers?|verifiers?|designers?|analy[sz]ers?|checks?|checkers?|suites?|audits?|scans?|matrix|loops?|builds?|jobs?)\b[^.\n]{0,40}\b(?:(?:still |now |currently )?(?:running|executing|in progress|queued)|(?:still |currently )(?:building|working)|in the background|backgrounded)\b/i;
export const WAKE_RE = /\b(?:wakes? me|(?:when|once|as soon as) (?:it|they|either|both|each) (?:reports?|lands?|finish(?:es)?|completes?))\b/i;
// how a seat's own transcript shows a shell in the background, and how one ends (leftoverShells)
export const MOVED_SHELL_RE = /^Command (?:running in background with ID: |[^\n]{0,120}?moved to the background \(ID: )([\w-]+)/;
export const MONITOR_SHELL_RE = /^Monitor started \(task ([\w-]+)/;
export const ENDED_STATUS_RE = /^(?:completed|failed|killed|stopped)$/;
export const STATUS_TAG_RE = /<status>\s*(\w+)\s*<\/status>/;
export const LAUNCH_TOOL_RE = /^(?:Agent|Task|Bash|PowerShell|Monitor|SendMessage)$/;
export const STOP_TOOL_RE = /^(?:TaskStop|KillShell|KillBash)$/;
// the registry's kinds that end and report; a shell is judged by its command
export const REPORTING_TASK_RE = /^(?:subagent|workflow|teammate|cloud session|mcp task|monitor)$/;
// how much of a left-over shell's command the hold quotes
export const TOLD_COMMAND_CHARS = 200;
