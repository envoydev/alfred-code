#!/usr/bin/env node
// The stack's variables from the command line (workspace roles and variables, D5): the walks set values through this
// in place of a hand merge into settings, and show what each key reads as.
//
//   node scripts/variables.js set --root <dir> [--scope project|user|local] [--track-docs | --anyway] KEY=value ...   (KEY= removes the key)
//   node scripts/variables.js set --root <dir> ALFRED_CODE_AGENTS=value --mine   (one developer's own value, in settings.local.json)
//   node scripts/variables.js show --root <dir>
//   node scripts/variables.js recommend --root <dir> [--scope project|user|local] [--child]   (the docs-versioning answer)
//   node scripts/variables.js agents --root <dir>   (the saved agents choice as the installer reads it - yours and the team's where both
//                                                    exist - then whether a .cursor folder is there and whether the variables file is the team's)
//   node scripts/variables.js env --root <dir> --catalog <environment.json> --migrations <migrations.json> [--for validate|configure]   (each catalog row's state; --for prints a walk's rows)
//
// set exits 1 when a pair is refused (the key is named, never the value - a bad ALFRED_CODE_AGENTS shows as layout-variables.mts shownAgents
// gives it: letters, commas and spaces up to 40 characters quoted, any other value by its length), 2 on a bad call, 3 when git docs versioning
// meets docs git ignores and no way out was picked (--track-docs un-ignores the docs folder alone, --anyway sets as before).
import { existsSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as layoutLib from '../stack/hooks/layout.mts';
import { AGENTS_KEY, parseAgents } from '../stack/hooks/layout-variables.mts';
import { agentsDataRoot, teamAgents } from './install/agents-read.mts';
import * as variablesLib from './install/variables.mts';
import * as stamp from './install/stamp-command.mts';
import { envRows, formatEnv } from './variables-env.mts';
import { configureView, validateView } from './variables-env-view.mts';
import { VIEWS, type View } from './variables-env-view-constants.mts';
import { KEY as DOCS_VERSIONING_KEY } from './install/versioning/constants.mts';
import { normaliseValue, chainAnswers } from './install/versioning/rank.mts';

const require = createRequire(import.meta.url);

// The plain-JS modules infer option objects from their defaults, which drops the keys this file passes; these state the members it calls.
interface VariablesApi
{
    show(projectRoot: string, options?: { env?: NodeJS.ProcessEnv }): { key: string; value: string; source: string }[];
    set(projectRoot: string, pairs: string[], options?: { scope?: string | undefined; env?: NodeJS.ProcessEnv; teamKeys?: string[]; mine?: boolean }): { refused: string[] };
    rootOf(place: string): string;
}
interface LayoutApi
{
    MODE_KEYS: readonly string[];
    variablesOf(projectRoot: string, options?: { env?: NodeJS.ProcessEnv; dataRoot?: string }): { notes: string[] };
}
interface Advice
{
    value: string;
    reason: string;
    firm?: boolean;
}
interface WorkspaceApi
{
    chainValues(projectRoot: string, options?: { env?: NodeJS.ProcessEnv }): Record<string, unknown>;
}
interface DocsApi
{
    docsVersioningAdvice(input: { projectRoot: string; docsPath: string; scope: string; child: boolean }): Advice;
}
const variables = variablesLib as VariablesApi;
const layout = layoutLib as LayoutApi;
const ENTRY_FILE = fileURLToPath(new URL('./variables.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const USAGE = [
    'usage: node scripts/variables.js set --root <dir> [--scope project|user|local] [--track-docs | --anyway] KEY=value ...',
    `       node scripts/variables.js set --root <dir> ${AGENTS_KEY}=value --mine`,
    '       node scripts/variables.js show --root <dir>',
    '       node scripts/variables.js recommend --root <dir> [--scope project|user|local] [--child]',
    '       node scripts/variables.js agents --root <dir>',
    '       node scripts/variables.js env --root <dir> --catalog <environment.json> --migrations <migrations.json> [--for validate|configure]',
].join('\n');
const SCOPES = ['project', 'user', 'local'];
const isDirectory = (place: string): boolean => { try { return statSync(place).isDirectory(); } catch { return false; } };

interface Args
{
    cmd: string;
    root: string;
    scope: string;
    pairs: string[];
    child: boolean;
    trackDocs: boolean;
    anyway: boolean;
    mine: boolean;
    catalog: string;
    migrations: string;
    view: View | '';
}

export function parse(argv: string[]): Args | null
{
    const [cmd, ...rest] = argv;
    if (cmd === undefined || !['set', 'show', 'recommend', 'agents', 'env'].includes(cmd)) return null;
    const out: Args = { cmd, root: process.cwd(), scope: '', pairs: [], child: false, trackDocs: false, anyway: false, mine: false, catalog: '', migrations: '', view: '' };
    for (let i = 0; i < rest.length; i++)
    {
        const word = rest[i] as string;
        if (word === '--root' || word === '--scope' || (cmd === 'env' && (word === '--catalog' || word === '--migrations' || word === '--for')))
        {
            const value = rest[++i];
            if (value === undefined || value.startsWith('--')) return null;
            if (word === '--root') out.root = path.resolve(value);
            else if (word === '--catalog') out.catalog = path.resolve(value);
            else if (word === '--migrations') out.migrations = path.resolve(value);
            else if (word === '--for') { const view = VIEWS.find((v) => v === value); if (!view) return null; out.view = view; }
            else if ((cmd === 'set' || cmd === 'recommend') && SCOPES.includes(value)) out.scope = value;
            else return null;
        }
        else if (cmd === 'set' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) out.pairs.push(word);
        else if (cmd === 'recommend' && word === '--child') out.child = true;
        else if (cmd === 'set' && word === '--track-docs') out.trackDocs = true;
        else if (cmd === 'set' && word === '--anyway') out.anyway = true;
        else if (cmd === 'set' && word === '--mine') out.mine = true;
        else return null;
    }
    if (cmd === 'env' && (!out.catalog || !out.migrations)) return null;
    if (out.trackDocs && out.anyway) return null;
    return cmd === 'set' && !out.pairs.length ? null : out;
}

// Workspace versioning D10: the value a linked child inherits from its workspace root, as the walk's default - the
// chain's normalised value, where no firm answer of the project's own layout outranks it (rankVersioning's order).
function inheritedVersioning(root: string, advice: Advice, env: NodeJS.ProcessEnv)
{
    const chain = normaliseValue((require('./install/workspace.mts') as WorkspaceApi).chainValues(path.resolve(root), { env })[DOCS_VERSIONING_KEY]);
    return chainAnswers({ chain, advice });
}

// `env` is the launch env: the prelude the entry loads for its blocking stdio also applies the stack's variables to
// process.env, which would make show name every inherited value `env`.
export function main(env: NodeJS.ProcessEnv = process.env): number
{
    const args = parse(process.argv.slice(2));
    if (!args)
    {
        console.error(USAGE);
        return 2;
    }
    if (args.cmd === 'recommend')
    {
        const scope = args.scope || 'project';
        const docsPath = (require('./install/copy.mts') as typeof import('./install/copy.mts')).resolveDocsRoot(args.root, scope);
        const advice = (require('./install/docs.mts') as DocsApi).docsVersioningAdvice({ projectRoot: args.root, docsPath, scope, child: args.child });
        const inherited = args.child ? inheritedVersioning(args.root, advice, env) : undefined;
        console.log(inherited ? `docs-versioning: from root ${inherited}` : `docs-versioning: recommend ${advice.value} - ${advice.reason}`);
        return 0;
    }
    if (args.cmd === 'agents')
    {
        // Read-only: the one read the installer makes (`readAgents`), so a walk shows what an install or an update will read.
        const { agentsPlace, agentsView } = require('./install/agents-mine.mts') as typeof import('./install/agents-mine.mts');
        const dataRoot = agentsDataRoot(args.root);
        const { shown, lines } = agentsView(args.root, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot });
        // The file of each invalid value, as the preflight names it; the unread notes stay last.
        const read = shown.team && (shown.mine || shown.mineUnread) ? shown.team : shown.full;
        const bad = [read, shown.mine].flatMap((r) => (r && r.error !== '' ? [`!! ${r.error} (in ${agentsPlace(path.resolve(args.root), dataRoot, r)})`] : []));
        const notes = lines.findIndex((line) => line.startsWith('variables:'));
        lines.splice(notes < 0 ? lines.length : notes, 0, ...new Set(bad));
        for (const line of lines) console.log(line);
        console.log(`cursor-folder: ${isDirectory(path.join(args.root, '.cursor')) ? 'yes' : 'no'}`);
        // Configure's ask keys on this: the plain line can show an account value while the team key is absent.
        const key = shown.keyUnknown ? 'unknown' : shown.team?.saved ? 'set' : 'absent';
        console.log(`team-file: ${shown.team ? `yes - key ${key}` : 'no'}`);
        return 0;
    }
    if (args.cmd === 'env')
    {
        try
        {
            const got = envRows({ root: args.root, catalog: args.catalog, migrations: args.migrations, env });
            if (args.view === 'validate') process.stdout.write(validateView(got));
            else if (args.view === 'configure') process.stdout.write(configureView(got));
            else console.log(formatEnv(got));
        }
        catch (err)
        {
            console.error(`variables env: ${(err as Error).message}`);
            return 1;
        }
        return 0;
    }
    if (args.cmd === 'show')
    {
        for (const row of variables.show(args.root, { env })) console.log(`${row.key}=${row.value} (${row.source})`);
        for (const note of layout.variablesOf(args.root, { env, dataRoot: variables.rootOf(path.resolve(args.root)) }).notes) console.log(note);
        return 0;
    }
    // A mode is the user's typed word in the mode file, never a variable line: the whole call is refused, nothing written.
    const MODES: Record<string, string> = { ALFRED_CODE_AUTO_RUN: 'auto-run on|off', ALFRED_CODE_AUTO_COMPACT: 'auto-compact on|off',
        ALFRED_CODE_SCORING: 'scoring on|off', ALFRED_CODE_SCORING_LEVEL: 'scoring on|off <level>', ALFRED_CODE_SCORING_ROUNDS: 'scoring on|off <level> <rounds>',
        ALFRED_CODE_SCORING_END: 'scoring on|off <level> level [stall]', ALFRED_CODE_SCORING_STALL: 'scoring on|off <level> level <stall>', ALFRED_CODE_SCORING_FLOOR: 'scoring on <level> floor', ALFRED_CODE_GUARD_LEVEL: 'guard-level high|medium|low' };
    const modes = args.pairs.map((p) => p.slice(0, p.indexOf('='))).filter((k) => layout.MODE_KEYS.includes(k));
    for (const key of modes) console.error(`${key} is a mode - type /alfred-code:mode:${MODES[key]}`);
    if (modes.length) return 1;
    // The agents choice takes the reader's own three spellings, so no later installer call meets a value it refuses; a value of nothing removes the key.
    for (const pair of args.pairs.filter((p) => p.startsWith(`${AGENTS_KEY}=`)))
    {
        const { error } = parseAgents(pair.slice(AGENTS_KEY.length + 1));
        if (error) { console.error(error); return 1; }
    }
    const root = path.resolve(args.root);
    const dataRoot = variablesLib.rootOf(root);
    const mineLib = require('./install/agents-mine.mts') as typeof import('./install/agents-mine.mts');
    if (args.mine)
    {
        // A call that names another key is set()'s refusal, whole, with its own line.
        if (args.pairs.every((p) => p.startsWith(`${AGENTS_KEY}=`)))
        {
            const where = { configDir: env.CLAUDE_CONFIG_DIR, dataRoot };
            // The write is in settings.local.json, which outranks the account file: a broken one is said and stops nothing.
            const unread = mineLib.unreadChoice(root, { ...where, team: true, from: teamAgents(root, where).from, ownServes: true });
            const blocked = mineLib.mineBlocked(root, mineLib.teamState(root, dataRoot), unread);
            if (blocked) { console.error(blocked); return 1; }
            const account = mineLib.accountUnread(env.CLAUDE_CONFIG_DIR);
            if (account) console.log(`!! agents: the account settings.json cannot be read (${account}) - fix it; your choice in .claude/settings.local.json is written all the same`);
        }
        return variables.set(args.root, args.pairs, { env, mine: true }).refused.length ? 1 : 0;
    }
    // Loaded here, never at the top: the gate's imports pull in hook-prelude, which applies the variable chain to process.env at load,
    // and `show` must read the launch env as it was before that (a static import made every inherited value read as `env`).
    const gated = (require('./variables-docs-versioning.mts') as typeof import('./variables-docs-versioning.mts')).gateDocsVersioning(args);
    if (gated !== null) return gated;
    // In a team project a plain set of the agents key is the team's value, held developer value or not; every other key routes as before.
    const teamKeys = mineLib.teamTracked(root, dataRoot) ? [AGENTS_KEY] : [];
    const got = variables.set(args.root, args.pairs, { scope: args.scope || undefined, env, teamKeys });
    recordAnswer(args, got);
    return got.refused.length ? 1 : 0;
}

// D3b: a docs versioning typed here is an answer the installer's remover never takes for a seed - read-merge-write of the
// stamp's `answered-env:` line (markLine replaces the whole line); the key set to nothing leaves it. No stamp, no write. A stamp
// that cannot be written is one `!!` line - the value already stands in `variables.json`.
function recordAnswer(args: Args, got: { refused: string[] })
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
        const failure = err as NodeJS.ErrnoException;
        const rel = path.relative(path.resolve(args.root), file).split(path.sep).join('/');
        console.error(`!! ${rel} could not be written (${failure.code || failure.message}) - the value is set, but its answer is not recorded, so an update may take it for a seed`);
    }
}

if (IS_MAIN)
{
    const launch = { ...process.env };
    // A pipe's write is async on POSIX: blocking first, so process.exit never cuts the output short.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(launch));
}

