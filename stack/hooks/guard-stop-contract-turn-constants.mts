// guard-stop-contract-turn-constants.mts - how much of a transcript each read takes, the bounds of a hold, and the patterns a turn's rows and commands are told by.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import { LEFT_ADVICE, WHOLE_ANSWER } from './guard-stop-contract-pending-constants.mts';

const KB = 1024;
const MB = 1024 * KB;
/** the bytes one read takes, by what it looks for: the head and the tail of a turn, the closing message, the turn's work, a call's result, the widest retry, one step of a whole read */
export const READ_BYTES = { head: 64 * KB, turn: 256 * KB, closing: 512 * KB, work: 2 * MB, result: 4 * MB, wide: 8 * MB, step: 4 * MB } as const;
/** the end of a close, where its offer stands, in characters */
export const CLOSE_END_CHARS = 1500;
/** how much of a close is read for its done claim, in characters */
export const CLOSE_WHOLE_CHARS = 16 * KB;
/** the end of a run's output that says how it went, in characters */
export const RUN_OUTPUT_CHARS = 4 * KB;
export const HOUR_MS = 3600 * 1000;
/** how long a close that is not on disk yet is waited for */
export const FLUSH_WAIT_MS = 300;
/** the away holds per typed prompt, tool calls between them or not */
export const AWAY_HOLD_CAP = 3;

export const RECOMMENDED_RE = /\(Recommended\)/i;
export const EXECUTION_LINE_RE = /(?:^|\n|[.;!?]\s+)[^\S\n]*(?:[-*+]\s*)?\**Execution\**\s*:/i;
export const STRATEGY_SKILL_RE = /(?:^|:)(?:alfred-)?habits-execution-strategy$/;
/** what a call that no person was asked about returns: a sibling gate's denial or a hook's error */
export const ASKFIXED_DENIED_RE = /alfred-code layer-table gate|PreToolUse:AskUserQuestion hook (?:error|blocking error)|hook blocked|Blocked: /;
/** Git's own options before the subcommand (`git -C <dir> status`, `git --no-pager log`), dropped before a command is read */
export const GIT_OWN_OPTIONS_RE = /\bgit(?:\s+(?:(?:-C|-c|--git-dir|--work-tree)\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s"';|&-][^\s"';|&]*)|--?[a-zA-Z][\w-]*(?:=[^\s;|&]*)?))+(?=\s)/g;
export const LOCAL_GIT_READ_RE = /\bgit\s+(status|diff|log|show|rev-parse|rev-list|ls-files|fetch)\b/;
// Not a run: a read, a navigation, a write verb, git, a shell keyword or builtin, and the PowerShell cmdlets of the same
// families (Invoke-Pester and the like stay runs).
export const NOT_A_RUN_RE = new RegExp('^(?:' + [
  'cat', 'bat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'find', 'fd', 'ls', 'll', 'dir', 'tree', 'wc', 'file',
  'stat', 'du', 'df', 'echo', 'printf', 'pwd', 'which', 'where', 'whereis', 'type', 'cd', 'pushd', 'popd', 'true', 'false', ':', 'sleep', 'wait',
  'date', 'whoami', 'hostname', 'uname', 'id', 'export', 'set', 'unset', 'alias', 'source', '\\.', 'diff', 'cmp', 'comm', 'sort', 'uniq', 'cut',
  'tr', 'paste', 'column', 'nl', 'od', 'xxd', 'hexdump', 'strings', 'jq', 'yq', 'sed', 'awk', 'gawk', 'tee', 'cp', 'mv', 'rm', 'rmdir', 'mkdir',
  'touch', 'truncate', 'chmod', 'chown', 'ln', 'install', 'rsync', 'git', 'gh', 'open', 'xdg-open', 'start', 'code', 'clear', 'basename',
  'dirname', 'realpath', 'readlink', 'mktemp', 'history', 'kill', 'pkill', 'killall', 'ps', 'pgrep', 'lsof', 'xargs', 'base64', 'shasum',
  'sha256sum', 'md5', 'md5sum', 'cksum', 'zip', 'unzip', 'tar', 'gzip', 'gunzip', 'exit', 'return', 'read', 'for', 'while', 'until', 'do',
  'done', 'if', 'then', 'else', 'elif', 'fi', 'case', 'esac', 'in', 'function', 'test', '\\[\\[?',
  '(?:get|set|add|out|write|select|where|foreach|measure|test|new|remove|copy|move|rename|resolve|split|join|format|sort|group|compare|convertto|convertfrom|clear|push|pop)-[a-z]+',
].join('|') + ')$', 'i');

/** what a hold says under auto-run, for a done close and for a prose question: an ask would only be answered or parked by the ask route (D1.3) */
export const DONE_AUTO_TEXT = 'Auto-run is on: where the user\'s request covers the next action, decide it and do it in this turn. Work they did not ask for or ruled out, and an act that waits for the user (a commit or push their rules reserve, an outward act, a deletion), is left undone and goes under \'Left for you\' in the close - never into an ask.\n' + `${LEFT_ADVICE} ${WHOLE_ANSWER}`;
export const PROSE_AUTO_TEXT = 'Auto-run is on: this turn ends on a question. Where the user\'s request covers it, decide it and go on. Work they did not ask for or ruled out, a commit, push, merge, publish, post, spend or deletion their rules reserve, is not the run\'s to decide: leave it undone and list it under \'Left for you\' in the close - never put it as an ask.\n' + `${LEFT_ADVICE} ${WHOLE_ANSWER}`;
