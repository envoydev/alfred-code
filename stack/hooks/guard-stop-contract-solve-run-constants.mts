// guard-stop-contract-solve-run-constants.mts - what marks a solve-task run in a transcript row, and the shape of the kept flow state.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

/** the shape of the kept flow state (FlowFacts): a file of another version is read as absent, and the transcript is read whole again */
export const FLOW_VERSION = 13;

/** the flow's own start: its slash marker in a typed row, or its Skill call */
export const FLOW_MARK_RE = /<command-name>\s*\/?(?:[a-z0-9-]+:)?(?:alfred-)?task-solve(?:-cross)?\s*<\/command-name>|"skill"\s*:\s*"[^"]*task-solve(?:-cross)?"/;
export const AUTO_RUN_COMMAND_RE = /<command-name>\s*\/?(?:[a-z0-9-]+:)?(?:alfred-)?mode-auto-run\s*<\/command-name>/;
/** a pick whose label starts 'Start /task-solve' (any plugin prefix, never -cross) */
export const START_PICK_RE = /"="Start\s+\/(?:[a-z0-9-]+:)?(?:alfred-)?task-solve(?![\w-])/;
export const SAID_RE = /\bSize\**\s*:\s*\**\s*(trivial|small|standard|cross)\b/gi;
export const REPRO_HEAD_RE = /(?:^|\n)[ \t]*(?:\d+[\t→:][ \t]*)?#{2,4}[ \t]*Repro(?:duction)?\b/i;
/** a CLOSED plan owes no Repro: its Completed line, prefix- and bold-tolerant as the Read readers are */
export const COMPLETED_LINE_RE = /(?:^|\n)[ \t]*(?:\d+[\t→:][ \t]*)?[-*]?\s*\**Completed:/;
// a file directly under plans/ (PF1 flat plan - until 4.0.0) or a plan folder's <id>/<id>.md
export const PLAN_RE = /(?:^|[\\/])plans[\\/](?:([^\\/]+)[\\/]\1\.md|[^\\/]+)$/;
