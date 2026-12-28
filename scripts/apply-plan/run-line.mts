// The one installer call of `apply-plan plan`, and whether there is anything to run. Pure: the delta and the answers in, lines out.
import { parseAgents, shownAgents } from '../../stack/hooks/layout.mts';
import { AGENTS_VALUES } from '../../stack/hooks/layout-variables.mts';
import { AGENTS_MINE_TEAM } from '../install/agents-mine.mts';
import { DROP_WORD, FLAG, INSTRUCTIONS_NAME_LINE, INSTRUCTIONS_PLACE_LINE, NOTHING_TO_APPLY, NO_DELTA, PLAIN_WORD, RUN_HEAD, UNSETTLED } from './constants.mts';
import type { Answers, Delta, InstructionsChange } from './types.mts';

/** One word or value for Bash: single quotes, a quote inside it as `'\''`. */
export const quoteForBash = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;
// A flag value the template shows bare stays bare while it is plain.
const bare = (text: string): string => (PLAIN_WORD.test(text) ? text : quoteForBash(text));

/**
 * Refuses an `--agents` or `--agents-mine` value the installer would refuse (args.mts), so no free text reaches the run line.
 * @throws an Error with the installer's own text.
 */
export function refuseBadAgents(answers: Answers): void
{
    if (answers.agents !== undefined)
    {
        const read = parseAgents(answers.agents);
        if (read.error !== '' || !read.saved) throw new Error(`--agents takes claude, cursor or claude,cursor (got ${shownAgents(answers.agents)})`);
    }
    if (answers.agentsMine === undefined) return;
    if (answers.agentsMine !== AGENTS_MINE_TEAM && !AGENTS_VALUES.includes(answers.agentsMine))
        throw new Error(`--agents-mine takes claude, cursor, claude,cursor or team (got ${shownAgents(answers.agentsMine)})`);
    if (answers.agents !== undefined) throw new Error('--agents-mine and --agents cannot be given together - --agents is the team\'s value, --agents-mine your own');
}

/** The instructions answers against the preflight's lines of the project: with no line to read, any answer is a change. */
export function instructionsChange(facts: string, answers: Answers): InstructionsChange
{
    const differs = (answer: string | undefined, now: string | undefined): boolean => answer !== undefined && (now === undefined || UNSETTLED.has(now) || now !== answer);
    return {
        name: differs(answers.instructionsFile, INSTRUCTIONS_NAME_LINE.exec(facts)?.[1]),
        place: differs(answers.instructionsAt, INSTRUCTIONS_PLACE_LINE.exec(facts)?.[1]),
    };
}

const leftOffLines = (delta: Delta): string[] => [...delta.keptOff.map((line) => `kept-off ${line}`), ...delta.keepParked.map((line) => `keep-parked ${line}`)];

/** The raw delta as `derive-state --delta` prints it: `none` for no change, then the lines the run leaves off. */
export function deltaLines(delta: Delta): string[]
{
    const changes = [...delta.add.map((line) => `add ${line}`), ...delta.drop.map((line) => `drop ${line}`)];
    return [...(changes.length > 0 ? changes : [NO_DELTA]), ...leftOffLines(delta)];
}

/** `run: <the installer call>` or `nothing to apply`, then the lines the run leaves off. */
export function planLines(delta: Delta, scope: string, answers: Answers, instructions: InstructionsChange): string[]
{
    const kept = new Set(answers.keptForChild.map((line) => line.replace(DROP_WORD, '')));
    const isDropped = (line: string): boolean => !kept.has(line);
    const drops = delta.drop.filter(isDropped);
    const flag = (name: string, value: string | undefined): string[] => (value === undefined ? [] : [`${name} ${bare(value)}`]);
    const changing = [
        ...answers.scopeOf.flatMap((item) => flag(FLAG.scopeOf, item)),
        ...flag(FLAG.docsVersioning, answers.docsVersioning),
        ...(instructions.name ? flag(FLAG.instructionsFile, answers.instructionsFile) : []),
        ...(instructions.place ? flag(FLAG.instructionsAt, answers.instructionsAt) : []),
        ...flag(FLAG.memory, answers.memory), ...(answers.memory !== undefined && answers.memoryCopy ? [FLAG.memoryCopy] : []),
        ...flag(FLAG.seatsRoute, answers.seatsRoute), ...flag(FLAG.agents, answers.agents), ...flag(FLAG.agentsMine, answers.agentsMine),
    ];
    // A parked plugin, a kept pin and a drop kept for a child are no reason to run.
    if (delta.add.length + drops.length + changing.length + answers.otherChanges === 0) return [NOTHING_TO_APPLY, ...leftOffLines(delta)];
    const call = [
        RUN_HEAD, `${FLAG.scope} ${bare(scope)}`, '--installed-only',
        ...delta.add.map((line) => `--add ${quoteForBash(line)}`),
        ...[...drops, ...delta.keepParked.filter(isDropped)].map((line) => `--drop ${quoteForBash(line)}`),
        ...(answers.keepPins ? [FLAG.keepPins] : []), ...changing,
    ];
    return [`run: ${call.join(' ')}`, ...leftOffLines(delta)];
}
