// THE FLAG SURFACE - every flag the installer takes, with its spelling, its values, its lower-casing and its refusal
// text: a command body in the wild still passes each one as it was written.
//
// Two spellings are accepted for each valued flag - `--flag value` and `--flag=value` - because a command body uses
// whichever it was written with.
//
// Everything here refuses BEFORE the run writes anything: a typo that reaches settings.json is read back by the next
// run as a deliberate choice, and nothing downstream can tell the difference.
//
// An empty string is not a default. It means 'not given', and a later rule decides - the docs
// versioning from the absent-only seed. Collapsing that into a default here would silently overwrite a project's own
// answer on every update.

import { parseAgents, shownAgents } from '../../stack/hooks/layout.mts';
import { AGENTS_VALUES } from '../../stack/hooks/layout-variables.mts';
import { ASIDE_LINE } from './move-aside-constants.mts';
import { AGENTS_MINE_TEAM } from './agents-mine.mts';

interface EnumSpec { values: string[]; text: string }

export const ENUMS = {
    scope: { values: ['', 'project', 'user', 'local'], text: "--scope must be 'project', 'user' or 'local'" },
    docsVersioning: { values: ['', 'git', 'local'], text: "--docs-versioning must be 'git' or 'local'" },
    // The answer to update's docs-move ask (docs.docsMovePlan `handSet`, 2.8.0): a docs root the user set by hand moves
    // to <data root>/docs only on 'move', `--docs-root-leave` naming what stays. No keep: every docs file of the stack's
    // belongs under the data root (the user's answer of 2026-10-20). Not given, nothing moves and the next update asks.
    docsRootMove: { values: ['', 'move'], text: "--docs-root-move must be 'move'" },
    // Compact instead of offering a fresh session (ALFRED_CODE_AUTO_COMPACT, settings.mts applyEnv): setup's screen-B
    // answer, written over the value already there. Not given, the absent-only seed (`0`) stands.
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
    // Uninstall's answer for an unedited instruction-file seed - /alfred-code:uninstall asks it (the user's ask of
    // 2026-10-23). Not given, the seed stays and the log names this flag; an edited one is the project's either way.
    instructionsSeed: { values: ['', 'keep', 'remove'], text: "--instructions-seed must be 'keep' or 'remove'" },
    // Where the seats come from - the switch: 'plugin' (the core carries them) or 'copy' (copies in .claude/agents). The
    // run writes ALFRED_CODE_SKILLS_VIA_PLUGIN into the project's settings.local.json. Not given, the route stands.
    seatsRoute: { values: ['', 'plugin', 'copy'], text: "--seats-route must be 'plugin' or 'copy'" },
} satisfies Record<string, EnumSpec>;

type EnumKey = keyof typeof ENUMS;
type StringFlag = EnumKey | 'agents' | 'agentsMine' | 'docsRootLeaveRaw' | 'selection' | 'source' | 'planOut' | 'parentPlan';
type BooleanFlag = 'forgeCli' | 'keepPins' | 'installedOnly' | 'printPlan' | 'skillsOnly' | 'memoryCopy' | 'all';
export interface ParsedArgs extends Record<StringFlag, string>, Record<BooleanFlag, boolean>
{
    action: string;
    add: string[];
    drop: string[];
    moveAside: string[];
    scopeOf: Record<string, string>;
    ignored: string[];
    notes: string[];
    docsRootLeave: string[];
}

const VALUED = new Map<string, StringFlag>([
    ['--scope', 'scope'],
    ['--docs-versioning', 'docsVersioning'],
    ['--docs-root-move', 'docsRootMove'], ['--docs-root-leave', 'docsRootLeaveRaw'], ['--auto-compact', 'autoCompact'], ['--memory', 'memory'],
    ['--instructions-at', 'instructionsAt'], ['--instructions-file', 'instructionsFile'], ['--instructions-seed', 'instructionsSeed'], ['--seats-route', 'seatsRoute'],
    ['--agents', 'agents'], ['--agents-mine', 'agentsMine'],
    ['--selection', 'selection'], ['--source', 'source'], ['--plan-out', 'planOut'], ['--parent-plan', 'parentPlan'],
]);

const BOOLEAN = new Map<string, BooleanFlag>([
    ['--forge-cli', 'forgeCli'], ['--github-cli', 'forgeCli'], ['--keep-pins', 'keepPins'],
    ['--installed-only', 'installedOnly'], ['--print-plan', 'printPlan'], ['--skills-only', 'skillsOnly'],
    ['--memory-copy', 'memoryCopy'], ['--all', 'all'],
]);

// The flags 2.0.0 took out with the servers they configured (the sentry and context7-local cut, R26
// and R32): refused in one line, whatever the value, so a command body that still passes one fails
// before anything is written rather than reading as a choice nothing honours.
const REMOVED = new Map([
    ['--context7', 'context7 is the hosted server only'],
    ['--sentry-slug', 'the sentry server left the stack'],
    ['--sentry-auth', 'the sentry server left the stack'],
]);

// The flags a release took out with what they configured - the servers in 2.10.1 (the stack ships no MCP server), the
// data root's folder after 3.10.0 (it is always `.alfred`): ACCEPTED with their value and ignored, one line each
// (`ignored`, which the installer logs) - not refused like the 2.0.0 ones, because a session started before the update
// still runs the older command body, which passes them to this snapshot's installer.
const RETIRED_FLAGS = new Map([
    ['--memory-level', 'the memory server left the stack in 2.10.1'],
    ['--browsers', 'the browser servers left the stack in 2.10.1'],
    ['--browser-enabled', 'the browser servers left the stack in 2.10.1'],
    ['--playwright-browsers', 'the browser servers left the stack in 2.10.1'],
    ['--playwright-enabled', 'the browser servers left the stack in 2.10.1'],
    ['--data-path', 'the data root is always .alfred'],
    ['--data-move', 'the data root is always .alfred'],
    ['--docs-move', 'the data root is always .alfred'],
]);

// 2.2.0: the OPTIONAL items, each installed at its own scope - global (the CLI's `user`, every project on the
// account), this project (the run's own scope; `project` when the run is a user-scope one) or local (this checkout
// alone). Never managed: no run installs there. The core follows --scope.
export const SCOPED_ITEMS = ['typescript-lsp', 'csharp-lsp', 'claude-hud'];
// The servers that took a scope of their own until 2.10.1 (and the three that followed --scope): an older walk still passes
// `--scope-of <server>=...`, so the line is ignored like a retired flag, never refused.
const RETIRED_SCOPED = new Set(['browser', 'chrome-control', 'msedge-control', 'firefox-control', 'webkit-control',
    'windows-control', 'macos-control', 'mobile-control', 'alfred-navigation', 'alfred-documentation', 'alfred-memory']);
const SCOPE_OF = /^([a-z0-9-]+)=(global|user|project|local)$/;

// An old spelling and the flag it now is. `--github-cli` named --forge-cli before the forge-neutral rename (E-batch fn-11): a
// walk copied before it still passes the old one, which reads as the new and says so on a `notes` line.
const ALIASES = new Map([['--github-cli', '--forge-cli']]);
const NOTED_ALIASES = new Set(['--github-cli']);

export const FLAG_LIST = '--scope, --docs-versioning, --docs-root-move, --docs-root-leave, --auto-compact, --memory, --memory-copy, --instructions-at, --instructions-file, --instructions-seed, --seats-route, --agents, --agents-mine, --forge-cli, --keep-pins, --selection, --all, --installed-only, --add, --drop, --scope-of, --move-aside, --print-plan, --plan-out, --parent-plan, --skills-only, --source';

// One selection line, the shape the walks write: `<category> <name>`.
const ADD_LINE = /^(skill|agent|rule|hook|mcp|plugin) [A-Za-z0-9._-]+$/;

function fail(message: string): never
{
    const err: Error & { usage?: boolean } = new Error(message);
    err.usage = true;
    throw err;
}

const lower = (v: unknown): string => String(v ?? '').toLowerCase();

export function parseArgs(argv: string[]): ParsedArgs
{
    const out: ParsedArgs = {
        action: '', scope: '',
        docsVersioning: '', docsRootMove: '', docsRootLeaveRaw: '', autoCompact: '', memory: '', instructionsAt: '', instructionsFile: '', instructionsSeed: '', seatsRoute: '', agents: '', agentsMine: '',
        selection: '', source: '', planOut: '', parentPlan: '',
        forgeCli: false, keepPins: false, installedOnly: false, printPlan: false, skillsOnly: false, memoryCopy: false, all: false,
        add: [], drop: [], moveAside: [], scopeOf: {}, ignored: [], notes: [], docsRootLeave: [],
    };

    const given = new Set<string>();
    for (let i = 0; i < argv.length; i++)
    {
        const arg = argv[i] as string;
        const eq = arg.indexOf('=');
        const name = arg.startsWith('--') && eq > -1 ? arg.slice(0, eq) : arg;

        if (REMOVED.has(name)) fail(`${name} was removed in 2.0.0 - ${REMOVED.get(name)}; drop the flag`);
        if (BOOLEAN.has(name) && name === arg)
        {
            const flag = ALIASES.get(name) || name;
            const old = [...ALIASES].find(([, now]) => now === flag)?.[0];
            const twin = name === flag ? old : flag;
            if (twin && given.has(twin)) fail(`${flag} and ${old} are one flag - pass ${flag} alone`);
            given.add(name);
            if (NOTED_ALIASES.has(name)) out.notes.push(`${name} is the old spelling of ${flag} - read as ${flag}`);
            out[BOOLEAN.get(name) as BooleanFlag] = true;
            continue;
        }
        if (RETIRED_FLAGS.has(name))
        {
            if (!(eq > -1 && name !== arg)) i++;
            out.ignored.push(`${name} ignored - ${RETIRED_FLAGS.get(name)}`);
            continue;
        }

        // Repeatable: each --add is an item the user said yes to, each --drop one they switched off,
        // on top of what the install reads back.
        if (name === '--add' || name === '--drop')
        {
            const value = eq > -1 && name !== arg ? arg.slice(eq + 1) : argv[++i];
            if (!value || !ADD_LINE.test(value.trim())) fail(`${name} takes '<skill|agent|rule|hook|mcp|plugin> <name>' (got '${value || ''}')`);
            out[name.slice(2) as 'add' | 'drop'].push(value.trim());
            continue;
        }

        // Repeatable: each --move-aside is one own copy the user said yes to take over - it moves to the backup, nothing is deleted.
        if (name === '--move-aside')
        {
            const value = eq > -1 && name !== arg ? arg.slice(eq + 1) : argv[++i];
            if (!value || !ASIDE_LINE.test(value.trim())) fail(`--move-aside takes '<skill|agent|rule|hook> <name>' (got '${value || ''}')`);
            out.moveAside.push(value.trim());
            continue;
        }

        // Repeatable: `--scope-of <item>=<global|project|local>`, one optional item's own scope.
        if (name === '--scope-of')
        {
            const value = lower(eq > -1 && name !== arg ? arg.slice(eq + 1) : argv[++i]).trim();
            const m = SCOPE_OF.exec(value) as [string, string, string] | null;
            if (!m) fail(`--scope-of takes '<item>=<global|project|local>' (got '${value}')`);
            if (RETIRED_SCOPED.has(m[1])) { out.ignored.push(`--scope-of ${m[1]} ignored - the server left the stack in 2.10.1`); continue; }
            if (!SCOPED_ITEMS.includes(m[1]))
                fail(`--scope-of: '${m[1]}' has no scope of its own - one of ${SCOPED_ITEMS.join(', ')}; the core follows --scope`);
            out.scopeOf[m[1]] = m[2] === 'project' || m[2] === 'local' ? m[2] : 'user';
            continue;
        }

        if (VALUED.has(name))
        {
            // `--flag=` is a flag given a value that happens to be empty, which is a typo, not an
            // omission - the same refusal either way.
            const value = eq > -1 && name !== arg ? arg.slice(eq + 1) : argv[++i];
            if (!value) fail(`${name} needs a value`);
            // The flag's other spelling already given: ambiguous, whichever came first.
            const flag = ALIASES.get(name) || name;
            const old = [...ALIASES].find(([, now]) => now === flag)?.[0];
            const twin = name === flag ? old : flag;
            if (twin && given.has(twin)) fail(`${flag} and ${old} are one flag - pass ${flag} alone`);
            given.add(name);
            out[VALUED.get(name) as StringFlag] = value;
            continue;
        }

        if (arg.startsWith('-')) fail(`unknown argument '${arg}' (named flags only: ${FLAG_LIST})`);
        if (out.action) fail(`unknown argument '${arg}' (named flags only: ${FLAG_LIST})`);
        out.action = arg;
    }

    if (!out.action) fail(`an action is required, positional: install, update or uninstall (named flags: ${FLAG_LIST})`);
    if (!['install', 'update', 'uninstall'].includes(out.action)) fail(`the action must be 'install', 'update' or 'uninstall' (got '${out.action}')`);
    for (const flag of ['add', 'drop'] as const)
        if (out[flag].length && !out.installedOnly) fail(`--${flag} needs --installed-only - a walk writes its picks into the --selection file`);
    if (out.all && (out.selection || out.installedOnly)) fail('--all installs the whole library - it goes with neither --selection nor --installed-only, which name what to install');
    if (out.all && out.action === 'uninstall') fail('--all installs the whole library - uninstall removes what the stamp records and takes no --all');
    if (out.planOut && !out.printPlan) fail('--plan-out needs --print-plan - it writes the inventory the plan prints');

    // I3 (R47): the flag, else '' - NOT a default of 'project' here, the same 'an empty string means
    // not given' rule this file's own header states for docsVersioning. `update` without
    // it takes the scope the LAST install actually used, from the stamp's own `scope:` line
    // (alfred-code-command.mts, once it has read the stamp); an `install` (nothing to read yet) resolves '' to
    // 'project' right there too. Collapsing to 'project' HERE, before that stamp read, is exactly the
    // bug this fixes - a later update on a user/local install silently fell back to project scope.
    // A-M4: never an ambient `SCOPE` - another tool's variable made a project run account-wide.
    out.scope = lower(out.scope || '');
    // 'global' is the 2.x name for the CLI's own 'user' scope - a 1.x command body still passes it,
    // and it is aliased here so nothing downstream ever sees a fourth spelling.
    if (out.scope === 'global') out.scope = 'user';
    out.docsVersioning = lower(out.docsVersioning);
    out.docsRootMove = lower(out.docsRootMove);
    out.autoCompact = lower(out.autoCompact);
    out.memory = lower(out.memory);
    out.instructionsAt = lower(out.instructionsAt);
    out.instructionsFile = lower(out.instructionsFile);
    out.instructionsSeed = lower(out.instructionsSeed);
    out.seatsRoute = lower(out.seatsRoute);
    if (out.instructionsSeed && out.action !== 'uninstall') fail('--instructions-seed is uninstall\'s answer - install and update never remove the seed');

    for (const [key, { values, text }] of Object.entries(ENUMS))
        if (!values.includes(out[key as EnumKey])) fail(`${text} (got '${out[key as EnumKey]}')`);
    // The agents the project's stack serves (ALFRED_CODE_AGENTS): exactly claude, cursor or claude,cursor, kept as given - a
    // case change, a space, a repeat or a different order is malformed, like a saved value (stack/hooks/layout-variables.mts
    // is the one reader). Not in ENUMS: the loop above checks lower-cased values, and `agents` is never lower-cased.
    if (out.agents)
    {
        if (out.action === 'uninstall') fail('--agents is install\'s and update\'s answer - uninstall removes what the stamp records whatever the value');
        const read = parseAgents(out.agents);
        if (read.error !== '' || !read.saved) fail(`--agents takes claude, cursor or claude,cursor (got ${shownAgents(out.agents)})`);
    }
    // One developer's own choice in a team project: the same three literals as kept, or 'team' to remove it.
    if (out.agentsMine)
    {
        if (out.action === 'uninstall') fail('--agents-mine is install\'s and update\'s answer - uninstall removes the key where it holds one of the three values');
        if (out.agentsMine !== AGENTS_MINE_TEAM && !AGENTS_VALUES.includes(out.agentsMine))
            fail(`--agents-mine takes claude, cursor, claude,cursor or team (got ${shownAgents(out.agentsMine)})`);
        if (out.agents) fail('--agents-mine and --agents cannot be given together - --agents is the team\'s value, --agents-mine your own');
    }
    if (out.memoryCopy && !out.memory) fail('--memory-copy goes with --memory - it copies the old memory files into the place that answer picks');
    // The entries update's docs-root ask named as the team's own (docs.docsMovePlan `leave`): top-level names, a folder's
    // trailing slash dropped, left where they are while the rest move - so only beside a move.
    out.docsRootLeave = out.docsRootLeaveRaw.split(',').map((s) => s.trim().replace(/[\\/]+$/, '')).filter(Boolean);
    if (out.docsRootLeave.length && out.docsRootMove !== 'move') fail('--docs-root-leave needs --docs-root-move move - it names what stays while the rest move');
    if (out.docsRootLeave.some((n) => /[\\/]/.test(n) || n === '.' || n === '..'))
        fail('--docs-root-leave names top-level entries of the old docs root, comma-separated (architecture/,decisions/)');

    return out;
}
