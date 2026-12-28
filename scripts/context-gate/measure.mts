// What the context gate decides, from facts it was handed: pure - no file, no process, no environment.
import { LINE_EARLIER_WALK, LINE_OFF, LINE_RAN_HERE, LINE_UNREADABLE, SESSION_ID_RE, VALIDATE, WALK_FLAG, WALKS } from './constants.mts';
import type { GateFacts, UsageCounts, Walk } from './types.mts';

// The walk named by `--walk <name>`, or null when the flag or its value is missing or unknown.
export function parseWalk(argv: readonly string[]): Walk | null
{
    const at = argv.indexOf(WALK_FLAG);
    const value = at === -1 ? undefined : argv[at + 1];
    return WALKS.find((walk) => walk === value) ?? null;
}

// The session id when it has the UUID shape, else null.
export function validSessionId(raw: string | undefined): string | null
{
    return raw !== undefined && SESSION_ID_RE.test(raw) ? raw : null;
}

// The context one reply carried: input + cache read + cache write.
export function contextSum(usage: UsageCounts): number
{
    return (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
}

const thousands = (tokens: number): string => `${Math.round(tokens / 1000)}k`;

// The gate's one line. Off first (nothing to measure), then the 'Run here' answer the user gave in this session, then the figure against the trigger
// (past it asks, at it skips, as the hook does), then the earlier guided walk of validate, which asks at any size, then the unreadable case.
export function gateLine(facts: GateFacts): string
{
    if (facts.off) return LINE_OFF;
    if (facts.ranHere) return LINE_RAN_HERE;
    if (!facts.transcript) return LINE_UNREADABLE;
    if (facts.sum !== null && facts.at !== null && facts.sum > facts.at) return `context: ${thousands(facts.sum)}, trigger ${facts.triggerText} - ask`;
    if (facts.walk === VALIDATE && facts.priorWalk) return LINE_EARLIER_WALK;
    if (facts.sum === null || facts.at === null) return LINE_UNREADABLE;
    return `context: ${thousands(facts.sum)}, trigger ${facts.triggerText} - skip`;
}
