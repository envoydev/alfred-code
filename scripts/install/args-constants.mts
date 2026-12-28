// The named values of the flag surface (install/args.mts): every flag, its values and its refusal text.
import type { BooleanFlag, EnumSpec, StringFlag } from './args-types.mts';

export const ENUMS = {
    scope: { values: ['', 'project', 'user', 'local'], text: "--scope must be 'project', 'user' or 'local'" },
    docsVersioning: { values: ['', 'git', 'local'], text: "--docs-versioning must be 'git' or 'local'" },
    // The answer to update's docs-move ask (docs-root-move.mts docsMovePlan `handSet`): a docs root the user set by hand moves
    // to <data root>/docs only on 'move', `--docs-root-leave` naming what stays. No keep: every docs file of the stack's
    // belongs under the data root. Not given, nothing moves and the next update asks.
    docsRootMove: { values: ['', 'move'], text: "--docs-root-move must be 'move'" },
    // Compact instead of offering a fresh session (ALFRED_CODE_AUTO_COMPACT): the walk's answer, 'on' written into
    // the checkout's own mode block and 'off' taking the key out (modes.mts). Not given, the value there stands.
    autoCompact: { values: ['', 'on', 'off'], text: "--auto-compact must be 'on' or 'off'" },
    // Claude Code's own memory: its default place, the docs root (`autoMemoryDirectory` in settings.local.json), or off
    // for the user's own memory server. Not given, the value there stands.
    memory: { values: ['', 'default', 'docs', 'custom'], text: "--memory must be 'default', 'docs' or 'custom'" },
    // Where the project's instruction files (AGENTS.md, CLAUDE.md) live - init's and configure's answer: a seed is written
    // there and a file at the other place moves (seeds.placeInstructionFiles). Not given, nothing moves and a seed goes to
    // .claude/.
    instructionsAt: { values: ['', 'root', 'claude'], text: "--instructions-at must be 'root' or 'claude'" },
    // The instruction file's name - init's and configure's answer: a seed takes it, a file of the other name at the root
    // and in .claude/ is renamed (seeds.renameInstructionFiles), and the stamp keeps it. Not given, the stamp's answer
    // stands, else AGENTS.md.
    instructionsFile: { values: ['', 'agents', 'claude'], text: "--instructions-file must be 'agents' or 'claude'" },
    // Uninstall's answer for an unedited instruction-file seed - /alfred-code:uninstall asks it. Not
    // given, the seed stays and the log names this flag; an edited one is the project's either way.
    instructionsSeed: { values: ['', 'keep', 'remove'], text: "--instructions-seed must be 'keep' or 'remove'" },
    // Where the seats come from - the switch: 'plugin' (the core carries them) or 'copy' (copies in .claude/agents). The
    // run writes ALFRED_CODE_SKILLS_VIA_PLUGIN into the project's settings.local.json. Not given, the route stands.
    seatsRoute: { values: ['', 'plugin', 'copy'], text: "--seats-route must be 'plugin' or 'copy'" },
} satisfies Record<string, EnumSpec>;

export const ACTIONS: readonly string[] = ['install', 'update', 'uninstall'];

export const VALUED = new Map<string, StringFlag>([
    ['--scope', 'scope'],
    ['--docs-versioning', 'docsVersioning'],
    ['--docs-root-move', 'docsRootMove'], ['--docs-root-leave', 'docsRootLeaveRaw'], ['--auto-compact', 'autoCompact'], ['--memory', 'memory'],
    ['--instructions-at', 'instructionsAt'], ['--instructions-file', 'instructionsFile'], ['--instructions-seed', 'instructionsSeed'], ['--seats-route', 'seatsRoute'],
    ['--agents', 'agents'], ['--agents-mine', 'agentsMine'],
    ['--selection', 'selection'], ['--source', 'source'], ['--plan-out', 'planOut'], ['--parent-plan', 'parentPlan'],
]);

export const BOOLEAN = new Map<string, BooleanFlag>([
    ['--forge-cli', 'forgeCli'], ['--github-cli', 'forgeCli'], ['--keep-pins', 'keepPins'],
    ['--installed-only', 'installedOnly'], ['--print-plan', 'printPlan'], ['--skills-only', 'skillsOnly'],
    ['--memory-copy', 'memoryCopy'], ['--all', 'all'],
]);

// The flags 2.0.0 took out with the servers they configured: refused in one line, whatever the value, so a command body that
// still passes one fails before anything is written rather than reading as a choice nothing honours.
export const REMOVED = new Map([
    ['--context7', 'context7 is the hosted server only'],
    ['--sentry-slug', 'the sentry server left the stack'],
    ['--sentry-auth', 'the sentry server left the stack'],
]);

// The flags a later release took out: ACCEPTED with their value and ignored, one line each, because a session started before the
// update still runs the older command body, which passes them to this snapshot's installer.
export const RETIRED_FLAGS = new Map([
    ['--memory-level', 'the memory server left the stack in 2.10.1'],
    ['--browsers', 'the browser servers left the stack in 2.10.1'],
    ['--browser-enabled', 'the browser servers left the stack in 2.10.1'],
    ['--playwright-browsers', 'the browser servers left the stack in 2.10.1'],
    ['--playwright-enabled', 'the browser servers left the stack in 2.10.1'],
    ['--data-path', 'the data root is always .alfred'],
    ['--data-move', 'the data root is always .alfred'],
    ['--docs-move', 'the data root is always .alfred'],
]);

// The OPTIONAL items, each installed at its own scope - global (the CLI's `user`, every project on the account), this project
// (the run's own scope; `project` when the run is a user-scope one) or local (this checkout alone). Never managed: no run
// installs there. The core follows --scope.
export const SCOPED_ITEMS = ['typescript-lsp', 'csharp-lsp', 'claude-hud'];
// The servers that took a scope of their own until 2.10.1 (and the three that followed --scope): an older walk still passes
// `--scope-of <server>=...`, so the line is ignored like a retired flag, never refused.
export const RETIRED_SCOPED = new Set(['browser', 'chrome-control', 'msedge-control', 'firefox-control', 'webkit-control',
    'windows-control', 'macos-control', 'mobile-control', 'alfred-navigation', 'alfred-documentation', 'alfred-memory']);
export const SCOPE_OF = /^([a-z0-9-]+)=(global|user|project|local)$/;

// An old spelling and the flag it now is: a walk copied before the rename still passes the old one, which reads as the new.
// A noted one says so on a `notes` line.
export const ALIASES = new Map([['--github-cli', '--forge-cli']]);
export const NOTED_ALIASES = new Set(['--github-cli']);

export const FLAG_LIST = '--scope, --docs-versioning, --docs-root-move, --docs-root-leave, --auto-compact, --memory, --memory-copy, --instructions-at, --instructions-file, --instructions-seed, --seats-route, --agents, --agents-mine, --forge-cli, --keep-pins, --selection, --all, --installed-only, --add, --drop, --scope-of, --move-aside, --print-plan, --plan-out, --parent-plan, --skills-only, --source';

// One selection line, the shape the walks write: `<category> <name>`.
export const ADD_LINE = /^(skill|agent|rule|hook|mcp|plugin) [A-Za-z0-9._-]+$/;
