// The named values of the selection's closure, its prerequisites, its tables and its command line.
import type { Layer, Prereq, When } from './types.mts';

/** The layers in the order the audits and the reconcile list them. */
export const LAYERS: readonly Layer[] = ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins'];
/** The category word of a line to its layer, and back. */
export const CATEGORY_LAYER = { rule: 'rules', agent: 'agents', skill: 'skills', hook: 'hooks', mcp: 'mcps', plugin: 'plugins' } as const;
export const LAYER_CATEGORY = { rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' } as const;
/** The layers the evidence catalog has. */
export const EVIDENCE_LAYERS = ['skills', 'mcps', 'plugins'] as const;

// Phase 1 - always required, a miss is a hard blocker.
export const HARD_PREREQS: Prereq[] = [
    { bin: 'node', need: 'Node.js', how: 'install Node.js (https://nodejs.org)' },
    { bin: 'git', need: 'git', how: 'install git' },
    { bin: 'claude', need: 'Claude Code CLI', how: 'install Claude Code (https://code.claude.com/docs/en/setup)' },
];

// Phase 2 - only checked when 'when' matches the closed selection / options.
// severity: 'blocker' (a kept item will not work) or 'warning' (soft/optional).
export const SCOPED_PREREQS: (Prereq & { when: When })[] = [
    { when: { plugin: 'csharp-lsp' }, bin: 'csharp-ls', severity: 'blocker', need: 'csharp-ls tool', how: 'dotnet tool install -g csharp-ls', init: true },
    // The plugin is an empty package naming `typescript-language-server --stdio`; the server finds tsserver.js in the
    // workspace's TypeScript, else in one installed beside it. TypeScript 7 ships no tsserver.js, so the install pins
    // TypeScript 6, as typescript-language-server 6.0.2's own README does (the docs' bare `typescript` now resolves 7).
    { when: { plugin: 'typescript-lsp' }, bin: 'typescript-language-server', severity: 'blocker', need: 'typescript-language-server', how: 'npm install -g typescript-language-server typescript@6', init: true },
    { when: { skillPrefix: 'dotnet' }, bin: 'dotnet', severity: 'blocker', need: '.NET SDK', how: 'install the .NET SDK (https://dotnet.microsoft.com)' },
    { when: { skillPrefix: 'csharp' }, bin: 'dotnet', severity: 'blocker', need: '.NET SDK', how: 'install the .NET SDK (https://dotnet.microsoft.com)' },
];

/** The commands the prerequisites ask PATH for. */
export const PROBED_BINS = ['node', 'npx', 'git', 'claude', 'dotnet', 'csharp-ls', 'typescript-language-server', 'brew'];
export const TS_SERVER_BIN = 'typescript-language-server';

/** The states of a row no answer can drop. */
export const LOCKED_STATUS = ['locked', 'required', 'dependency'];
/** The statuses of a row no table marks; a FRESH `ignored` row is a parent's that the typed line dropped. */
export const UNMARKED_STATUS: readonly string[] = ['-', 'ignored'];
/** The why of a row the user's typed line dropped (scripts/typed-selection/). */
export const DROPPED_WHY = 'your request';
/** One AskUserQuestion call: at most four questions of at most four options, so 16 rows fill it. */
export const CALL_QUESTIONS = 4;
export const QUESTION_ROWS = 4;
export const CALL_ROWS = CALL_QUESTIONS * QUESTION_ROWS;
/** The step-1 option that already covers a one-row side - walk.md's own labels. */
export const ONE_ROW_LABEL = { fresh: { add: 'Add every ...', drop: 'Only the locked rows' }, delta: { add: 'Add all 1 uninstalled', drop: 'Drop all droppable' } };
/** The end of a table's `total:` line: a paste that shows fewer rows is truncated by its own word. */
export const TRUNCATION_NOTE = 'if fewer rows are visible above, the render was truncated: re-paste it verbatim';

export const EXIT = { failed: 1, usage: 2 } as const;
export const DEAL_MODES = ['fresh', 'add', 'drop'];
export const USAGE = 'usage: stack-select.js --selection <raw.json> [--graph <path>] [--emit <file>] [--hooks-answered] [--dropped <dropped.json>] [--check [--defer-init]] [--forge-cli] | --redundant --installed <inv.json> --recs <recs.json> --stacks <detected> [--only <added.txt>] [--ignored-in <child dir>]';
