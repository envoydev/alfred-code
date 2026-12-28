// The named values of the update preflight: its flags, its usage, and the patterns it reads the compare and the install log with.
import { EXIT as COMPARE_EXIT } from '../stamp-compare/constants.mts';
import type { ItemCategory, RenamedCategory } from './types.mts';

export const USAGE = `usage: update-preflight.js --snapshot <extracted-repo-dir> [--stamp <stamp-file>] [--root <install root>] [--settings <settings.json>] [--config-dir <account dir>] [--repo <owner/name>] [--fixture <compare.json>] [--listing <plugin-list.json>] [--marketplace <name>]
       update-preflight.js --offers [--root <install root>] [--stamp <stamp-file>]
       update-preflight.js --asks [--root <install root>] [--stamp <stamp-file>]
       update-preflight.js --log <installer-log> [--hooks <n>] [--running <the session's version, or its plugin root>] [--root <install root>] [--stamp <stamp-file>]
       update-preflight.js --respell [--apply] [--root <install root>] [--snapshot <dir>]
       update-preflight.js --inventory <installed.json>`;

// This script's own exit codes - a call with no mode, a flag with no value; every other one is stamp-compare's, passed through.
export const EXIT = Object.freeze({ usage: 1, noValue: 2 });
export const COMPARE_UNREACHABLE_EXIT = COMPARE_EXIT.unreachable;
// The flags the full read hands on to stamp-compare.js.
export const COMPARE_FLAGS = ['--repo', '--fixture'] as const;
export const LISTING_TIMEOUT_MS = 60000;

// ---- what the release changed ----
// A compare the API cut at its file cap lists only part of the release (stamp-compare.js prints the `TRUNCATED` line),
// so a count taken from it could read 0 for items past the cap. The line says it was not counted instead.
export const TRUNCATED_LINE_RE = /^TRUNCATED\b/;
export const NOT_COUNTED_HERE_LINE = 'changed-here: not counted (the compare stops at 300 files)';
export const NOT_COUNTED_CHANGED_LINE = 'changed: not counted (the compare stops at 300 files)';
// A compare with no stamp to start from (exit 2) knows no delta: the walk takes no fast path on it, and the close claims no counts.
export const UNKNOWN_CHANGED_LINE = 'changed: unknown';
export const COMPARE_NO_STAMP_EXIT = COMPARE_EXIT.noStamp;
// A hook's code on the plugin route: its thin `.js` entry and the `.mts` modules beside it. A `<hook>-command.mts` is
// switched off with its hook, so HOOKS_OFF is read for the hook's name.
export const HOOK_CODE_RE = /\.(js|mts)$/;
export const COMMAND_MODULE_RE = /-command\.mts$/;

// ---- the items a release adds ----
// From the compare's own lines: a skill is new when its SKILL.md is, a seat, rule or hook when its one file is. A file added
// inside an existing skill is no new item.
export const COMPARE_LINE_RE = /^(added|renamed)\t([^\t]+)(?:\t<- (.+))?$/;
export const ITEM_PATHS: readonly (readonly [ItemCategory, RegExp])[] = [
    ['skill', /^stack\/skills\/([^/]+)\/SKILL\.md$/],
    ['agent', /^stack\/agents\/([^/]+)\.md$/],
    ['rule', /^stack\/rules\/([^/]+)\.md$/],
    ['hook', /^stack\/hooks\/([^/]+)\.(js|mts)$/],
];
// The kind of the snapshot's `renamed` map (meta/stack-manifest.json) that names each category, and the file it stands for.
export const RENAMED_KINDS: readonly (readonly [RenamedCategory, string])[] = [['skill', 'skills'], ['agent', 'agents'], ['rule', 'rules']];
export const ITEM_FILE: Readonly<Record<RenamedCategory, (name: string) => string>> = {
    skill: (name) => `stack/skills/${name}/SKILL.md`, agent: (name) => `stack/agents/${name}.md`, rule: (name) => `stack/rules/${name}.md`,
};
export const STACK_HOOK_RE = /^(guard-|docs-session|memory-session|instrument-).*\.js$/;
export const SHIPPED_HOOKS_RE = /^shipped-hooks: (.*)$/m;

// ---- the policy revision ----
export const POLICY_REV_RE = /policy-rev: ([0-9a-f]+)/;
export const AWARENESS_DOC = ['awareness', 'AGENTS-AWARENESS.md'] as const;
// The rules the awareness doc replaced, the pre-2.1.6 name last; an update moves them.
export const AWARENESS_RULES = ['alfred-agent-awareness.md', 'baseline-project-agent-capabilities.md'] as const;
export const SNAPSHOT_POLICY = ['stack', 'skills', 'capture-awareness', 'references', 'agents.md'] as const;

// ---- the install log (`--log`) ----
// A session holds what it loaded at its start, so a restart is owed only for what this run CHANGED under it (audit
// 2026-10-10, session 5e550061). The summary's `mcps=<n>` is the selection's size, printed on every run, so it said
// restart on every update; a line that changed a registration or a plugin is the signal - a retired server's
// registration the update removed included.
export const SESSION_CHANGED: readonly RegExp[] = [
    /(?:^|\s)mcp \[(?:project|local|user)\]: /m, // a copy-route registration
    /(?:^|\s)mcp (?:repaired|pruned|removed): /m,
    /(?:^|\s)mcp refreshed \[/m,
    /(?:^|\s)plugin (?:install|enable|enabled|disabled|uninstalled|moved) \[/m,
    /(?:^|\s)plugin pruned \(/m,
    /(?:^|\s)renamed: plugin /m,
    /(?:^|\s)plugin [A-Za-z0-9_.-]+: (?:\S+ -> \S+$|.*\(installed this run\))/m,
];
// A moved docs root: the session's loaded alfred-docs-root rule still names the old one. A folder carried into
// .alfred (fixed-root.mts): the session's hooks still write under it.
export const ROOT_MOVED: readonly RegExp[] = [/docs root: moved /, /^==> +data root: moved /m];
// The installer's own rename and prune lines, counted and named (audit 2026-10-11, session 5e550051: the close said
// 'Renamed: 35 skills' and 'the 26 old skill copies' from memory while the log held 34 of each - and neither the
// step-7 grep nor this mode carried a prune line).
export const RENAMED_LINE_RE = /(?:^|\s)renamed: (skill|agent|rule|hook|mcp|plugin) (\S+) -> (\S+)/;
export const PRUNED_LINE_RE = /(?:^|\s)(skill|agent|rule|hook|mcp|plugin) pruned(?: \([^)]*\))?(?: \[[a-z]+\])?: (\S+)/;
// A retired copy the stamp does not record, kept as the project's own: the installer's `!! <kind> kept: <name> - retired
// upstream, but the stamp does not record it ...` line (alfred-code-copy.mts UNRECORDED_RETIRED).
export const RETIRED_KEPT_RE = /!! (skill|agent|rule|hook) kept: (\S+) - retired upstream, but the stamp does not record it/;
export const WARN_MARK = '!!';
export const VERSION_RE = /^v?\d+\.\d+\.\d+/;

// ---- the inventory (`--inventory`) ----
export const INVENTORY_CATEGORIES = ['rules', 'agents', 'skills', 'hooks', 'plugins'] as const;
export const INVENTORY_HEAD = ['| category | count | items |', '|---|---|---|'] as const;

/** The one line of a release that brings nothing new to this install. */
export const NO_NEW_ITEMS = ['new: none'];
