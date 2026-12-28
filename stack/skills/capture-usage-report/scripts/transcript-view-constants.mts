// transcript-view-constants.mts - the named values of transcript-view-command.mts: the usage text, the patterns and the size each view is cut at.

export const USAGE = 'usage: transcript-view.js pack <transcript> <usage.json> [--out <file>] [--max <chars>]\n'
    + '       transcript-view.js timeline <transcript> [--from <L>] [--to <L>]\n'
    + '       transcript-view.js show <transcript> <L>[,<L>|<a>-<b>...] [--chars <n>]\n'
    + '       transcript-view.js grep <transcript> <regex> [--role user|assistant|result]\n';
export const EXIT_CODE = { usage: 2 } as const;
export const TRANSCRIPT_SUFFIX = '.jsonl';
// The openings of a user row the harness wrote, not the user.
export const HARNESS = /^\s*(?:<system-reminder>|<task-notification>|<local-command-|<command-message>|Stop hook feedback:|Caveat: )/;
export const COMMAND_NAME = /<command-name>([^<]+)<\/command-name>/;
export const COMMAND_TAG = /<command-name>/;
export const LINE_SPEC = /^L?(\d+)(?:-L?(\d+))?$/;
export const ROLE = /^(user|assistant|result)$/;
export const ASK_TOOL = 'AskUserQuestion';
export const DISPATCH_TOOLS: readonly string[] = ['Agent', 'Task'];
// The characters of one row a view shows, by what the row holds.
export const WIDTH = { text: 160, typed: 200, result: 100, system: 120, match: 260, packTyped: 300, ask: 400, answer: 300, run: 200, error: 240 } as const;
export const LIMIT = { pack: 60000, packFloor: 1000, show: 2000, showFloor: 100, showSpan: 200, matches: 200, matchMargin: 100, largeResults: 5, momentRows: 4 } as const;
