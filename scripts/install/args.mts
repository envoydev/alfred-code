// The flag surface of the installer: a command body in the wild still passes each flag as it was written, valued ones as
// `--flag value` or `--flag=value`. Everything here refuses BEFORE the run writes anything: a typo that reaches settings.json
// is read back by the next run as a deliberate choice.
//
// An empty string is not a default. It means 'not given', and a later rule decides: the docs versioning from the
// absent-only seed, the scope from the stamp's own `scope:` line, which an update takes once it has read it. Collapsing
// that into a default here would silently overwrite a project's own answer on every update.

import { parseAgents, shownAgents } from '../../stack/hooks/layout.mts';
import { AGENTS_VALUES } from '../../stack/hooks/layout-variables.mts';
import { ASIDE_LINE } from './move-aside-constants.mts';
import { AGENTS_MINE_TEAM } from './agents-mine.mts';
import { ACTIONS, ADD_LINE, ALIASES, BOOLEAN, ENUMS, FLAG_LIST, NOTED_ALIASES, REMOVED, RETIRED_FLAGS, RETIRED_SCOPED, SCOPED_ITEMS, SCOPE_OF, VALUED } from './args-constants.mts';
import type { BooleanFlag, EnumKey, ParsedArgs, StringFlag } from './args-types.mts';

function fail(message: string): never
{
    const err: Error & { usage?: boolean } = new Error(message);
    err.usage = true;
    throw err;
}

const lower = (v: unknown): string => String(v ?? '').toLowerCase();

// Takes a flag as given and answers its current spelling. The same flag under its other spelling is ambiguous, whichever came
// first, so it is refused.
function claim(name: string, given: Set<string>): string
{
    const flag = ALIASES.get(name) || name;
    const old = [...ALIASES].find(([, now]) => now === flag)?.[0];
    const twin = name === flag ? old : flag;
    if (twin && given.has(twin)) fail(`${flag} and ${old} are one flag - pass ${flag} alone`);
    given.add(name);
    return flag;
}

function readFlags(argv: string[]): ParsedArgs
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
        // The flag's value: what follows its `=`, else the next argument.
        const take = (): string | undefined => (name === arg ? argv[++i] : arg.slice(eq + 1));

        if (REMOVED.has(name)) fail(`${name} was removed in 2.0.0 - ${REMOVED.get(name)}; drop the flag`);
        if (BOOLEAN.has(name) && name === arg)
        {
            const flag = claim(name, given);
            if (NOTED_ALIASES.has(name)) out.notes.push(`${name} is the old spelling of ${flag} - read as ${flag}`);
            out[BOOLEAN.get(name) as BooleanFlag] = true;
            continue;
        }
        if (RETIRED_FLAGS.has(name))
        {
            take();
            out.ignored.push(`${name} ignored - ${RETIRED_FLAGS.get(name)}`);
            continue;
        }

        // Repeatable: each is one item the user switched on or off, on top of what the install reads back.
        if (name === '--add' || name === '--drop')
        {
            const value = take();
            if (!value || !ADD_LINE.test(value.trim())) fail(`${name} takes '<skill|agent|rule|hook|mcp|plugin> <name>' (got '${value || ''}')`);
            out[name.slice(2) as 'add' | 'drop'].push(value.trim());
            continue;
        }

        // Repeatable: each --move-aside is one own copy the user said yes to take over - it moves to the backup, nothing is deleted.
        if (name === '--move-aside')
        {
            const value = take();
            if (!value || !ASIDE_LINE.test(value.trim())) fail(`--move-aside takes '<skill|agent|rule|hook> <name>' (got '${value || ''}')`);
            out.moveAside.push(value.trim());
            continue;
        }

        // Repeatable: `--scope-of <item>=<global|project|local>`, one optional item's own scope.
        if (name === '--scope-of')
        {
            const value = lower(take()).trim();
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
            // `--flag=` is a typo, not an omission: the same refusal either way.
            const value = take();
            if (!value) fail(`${name} needs a value`);
            claim(name, given);
            out[VALUED.get(name) as StringFlag] = value;
            continue;
        }

        if (arg.startsWith('-')) fail(`unknown argument '${arg}' (named flags only: ${FLAG_LIST})`);
        if (out.action) fail(`unknown argument '${arg}' (named flags only: ${FLAG_LIST})`);
        out.action = arg;
    }
    return out;
}

function checkAction(out: ParsedArgs): void
{
    if (!out.action) fail(`an action is required, positional: install, update or uninstall (named flags: ${FLAG_LIST})`);
    if (!ACTIONS.includes(out.action)) fail(`the action must be 'install', 'update' or 'uninstall' (got '${out.action}')`);
    for (const flag of ['add', 'drop'] as const)
        if (out[flag].length && !out.installedOnly) fail(`--${flag} needs --installed-only - a walk writes its picks into the --selection file`);
    if (out.all && (out.selection || out.installedOnly)) fail('--all installs the whole library - it goes with neither --selection nor --installed-only, which name what to install');
    if (out.all && out.action === 'uninstall') fail('--all installs the whole library - uninstall removes what the stamp records and takes no --all');
    if (out.planOut && !out.printPlan) fail('--plan-out needs --print-plan - it writes the inventory the plan prints');
}

// The answers with a fixed set of values, lower-cased and checked.
function settleAnswers(out: ParsedArgs): void
{
    // Never an ambient `SCOPE`: another tool's variable would make a project run account-wide.
    out.scope = lower(out.scope);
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
}

function checkAgents(out: ParsedArgs): void
{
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
}

function settleDocsRootLeave(out: ParsedArgs): void
{
    // The entries update's docs-root ask named as the team's own (docs-root-move.mts docsMovePlan `leave`): top-level names, a folder's
    // trailing slash dropped, left where they are while the rest move - so only beside a move.
    out.docsRootLeave = out.docsRootLeaveRaw.split(',').map((s) => s.trim().replace(/[\\/]+$/, '')).filter(Boolean);
    if (out.docsRootLeave.length && out.docsRootMove !== 'move') fail('--docs-root-leave needs --docs-root-move move - it names what stays while the rest move');
    if (out.docsRootLeave.some((n) => /[\\/]/.test(n) || n === '.' || n === '..'))
        fail('--docs-root-leave names top-level entries of the old docs root, comma-separated (architecture/,decisions/)');
}

/**
 * Reads the installer's arguments.
 * @throws An Error with `usage: true`, its message the refusal, for anything the flag surface does not take.
 */
export function parseArgs(argv: string[]): ParsedArgs
{
    const out = readFlags(argv);
    checkAction(out);
    settleAnswers(out);
    checkAgents(out);
    if (out.memoryCopy && !out.memory) fail('--memory-copy goes with --memory - it copies the old memory files into the place that answer picks');
    settleDocsRootLeave(out);
    return out;
}
