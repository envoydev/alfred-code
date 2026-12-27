// `variables.js set`: what is refused before the writer runs, where the agents choice goes, and the answer the stamp keeps.
import { createRequire } from 'node:module';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { AGENTS_KEY, parseAgents } from '../../stack/hooks/layout-variables.mts';
import { accountUnread, mineBlocked, teamState, teamTracked, unreadChoice } from '../install/agents-mine.mts';
import { relPosix } from '../core/paths.mts';
import { teamAgents } from '../install/agents-read.mts';
import * as stamp from '../install/stamp-command.mts';
import * as variables from '../install/variables.mts';
import { KEY as DOCS_VERSIONING_KEY } from '../install/versioning/constants.mts';
import { MODES } from '../variables-env/constants.mts';
import { EXIT } from './constants.mts';
import { complain, say } from './effects.mts';
import { experiencePairs } from './experience.mts';
import type { Args } from './types.mts';

const require = createRequire(import.meta.url);

const isAgentsPair = (pair: string): boolean => pair.startsWith(`${AGENTS_KEY}=`);
const exitOf = (got: { refused: string[] }): number => (got.refused.length ? EXIT.refused : EXIT.ok);

// The lines that refuse the whole call, nothing written: a mode is the user's typed word in the mode file, never a variable line, and the
// agents choice takes the reader's own three spellings, so no later installer call meets a value it refuses (a value of nothing removes the key).
function refusals(pairs: string[]): string[]
{
    const modes = pairs.map((pair) => pair.slice(0, pair.indexOf('='))).filter((key) => layout.MODE_KEYS.includes(key))
        .map((key) => `${key} is a mode - type /alfred-code:mode:${MODES[key]?.command} ${MODES[key]?.typed}`);
    if (modes.length) return modes;
    // Free text never stands on a shell line; the empty word removes the key as any other's does.
    const typed = layout.EXPERIENCE_KEYS.filter((key) => pairs.some((pair) => pair.startsWith(`${key}=`) && pair.length > key.length + 1));
    if (typed.length) return typed.map((key) => `${key} is free text - write it as JSON into a file and pass --from <file>; ${key}= removes it`);
    const wrong = pairs.filter(isAgentsPair).map((pair) => parseAgents(pair.slice(AGENTS_KEY.length + 1)).error).find(Boolean);
    return wrong ? [wrong] : [];
}

// `--mine`: one developer's own agents value, in settings.local.json. A call that names another key is set()'s refusal, whole, with its own line.
function setMine(args: Args, root: string, dataRoot: string, env: NodeJS.ProcessEnv): number
{
    if (args.pairs.every(isAgentsPair))
    {
        const where = { configDir: env.CLAUDE_CONFIG_DIR, dataRoot };
        // The write is in settings.local.json, which outranks the account file: a broken one is said and stops nothing.
        const unread = unreadChoice(root, { ...where, team: true, from: teamAgents(root, where).from, ownServes: true });
        const blocked = mineBlocked(root, teamState(root, dataRoot), unread);
        if (blocked) { complain([blocked]); return EXIT.refused; }
        const account = accountUnread(env.CLAUDE_CONFIG_DIR);
        if (account) say([`!! agents: the account settings.json cannot be read (${account}) - fix it; your choice in .claude/settings.local.json is written all the same`]);
    }
    return exitOf(variables.set(args.root, args.pairs, { env, mine: true }));
}

// D3b: a docs versioning typed here is an answer the installer's remover never takes for a seed - read-merge-write of the
// stamp's `answered-env:` line (markLine replaces the whole line); the key set to nothing leaves it. No stamp, no write. A stamp
// that cannot be written is one `!!` line - the value already stands in `variables.json`.
function recordAnswer(args: Args, got: { refused: string[] }): void
{
    const pair = args.pairs.find((p) => p.startsWith(`${DOCS_VERSIONING_KEY}=`));
    if (!pair || got.refused.includes(DOCS_VERSIONING_KEY)) return;
    const file = stamp.stampFiles({ projectRoot: args.root }).read;
    if (!file) return;
    const held = stamp.readAnsweredEnv(file).filter((k) => k !== DOCS_VERSIONING_KEY);
    const next = pair.length > DOCS_VERSIONING_KEY.length + 1 ? [...held, DOCS_VERSIONING_KEY] : held;
    try { stamp.markLine(file, 'answered-env', next.length ? [...new Set(next)].sort().join(',') : null); }
    catch (err)
    {
        const why = err instanceof Error ? ('code' in err && err.code ? String(err.code) : err.message) : String(err);
        const rel = relPosix(path.resolve(args.root), file);
        complain([`!! ${rel} could not be written (${why}) - the value is set, but its answer is not recorded, so an update may take it for a seed`]);
    }
}

// `--from`: the team's experience values. Both keys are the team's here, so a developer's own value held beside them never takes the write.
function setFrom(args: Args, env: NodeJS.ProcessEnv): number
{
    const read = experiencePairs(args.from);
    if ('why' in read) { complain([`!! variables: ${read.why} - nothing written`]); return EXIT.refused; }
    return exitOf(variables.set(args.root, read.pairs, { scope: args.scope || undefined, env, teamKeys: [...layout.EXPERIENCE_KEYS] }));
}

export function runSet(args: Args, env: NodeJS.ProcessEnv): number
{
    if (args.from) return setFrom(args, env);
    const refused = refusals(args.pairs);
    if (refused.length) { complain(refused); return EXIT.refused; }
    const root = path.resolve(args.root);
    const dataRoot = variables.rootOf(root);
    if (args.mine) return setMine(args, root, dataRoot, env);
    // Loaded here, never at the top: the gate's imports pull in hook-prelude, which applies the variable chain to process.env at load,
    // and `show` must read the launch env as it was before that (a static import made every inherited value read as `env`).
    const { gateDocsVersioning } = require('./docs-versioning.mts') as typeof import('./docs-versioning.mts');
    const gated = gateDocsVersioning(args);
    if (gated !== null) return gated;
    // In a team project a plain set of the agents key is the team's value, held developer value or not; every other key routes as before.
    const teamKeys = teamTracked(root, dataRoot) ? [AGENTS_KEY] : [];
    const got = variables.set(args.root, args.pairs, { scope: args.scope || undefined, env, teamKeys });
    recordAnswer(args, got);
    return exitOf(got);
}
