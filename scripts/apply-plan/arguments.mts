// The command line of the apply chain as a `Parsed`. Pure: words in, values out.
import { COUNT, FLAG, MODE, MODE_FLAGS, NO_OTHER_CHANGES, REPORT_PATTERNS, USAGE } from './constants.mts';
import type { Answers, Parsed, ReportKind } from './types.mts';

const isMode = (word: string | undefined): word is keyof typeof MODE => word !== undefined && Object.hasOwn(MODE, word);
const isReportKind = (word: string | undefined): word is ReportKind => word !== undefined && Object.hasOwn(REPORT_PATTERNS, word);

/** The flags of one mode by name, or null where a word is no flag of it or a value is missing. */
function readFlags(words: readonly string[], known: { value: readonly string[]; bool: readonly string[] }): { values: Map<string, string[]>; given: Set<string> } | null
{
    const values = new Map<string, string[]>();
    const given = new Set<string>();
    for (let i = 0; i < words.length; i++)
    {
        const flag = words[i] as string;
        if (known.bool.includes(flag)) { given.add(flag); continue; }
        const value = words[i + 1];
        if (!known.value.includes(flag) || value === undefined) return null;
        values.set(flag, [...(values.get(flag) ?? []), value]);
        i += 1;
    }
    return { values, given };
}

/** The flags of one call as a `Parsed`, or the usage text when the call is malformed. */
export function parseArgs(argv: readonly string[]): Parsed | string
{
    const [mode, ...words] = argv;
    if (!isMode(mode)) return USAGE;
    const flags = readFlags(words, MODE_FLAGS[mode]);
    if (flags === null) return USAGE;
    const { values, given } = flags;
    const one = (flag: string): string | undefined => values.get(flag)?.[0];
    const many = (flag: string): string[] => values.get(flag) ?? [];
    const optional = <Key extends string>(key: Key, flag: string): Partial<Record<Key, string>> =>
    {
        const value = one(flag);
        return value === undefined ? {} : { [key]: value } as Record<Key, string>;
    };

    const repo = one(FLAG.repo);
    const selection = one(FLAG.selection);
    const installed = one(FLAG.installed);
    if (mode === MODE.check)
    {
        if (repo === undefined || selection === undefined) return USAGE;
        return { mode, repo, selection, hooksAnswered: given.has(FLAG.hooksAnswered), ...optional('graph', FLAG.graph), ...(given.has(FLAG.grouped) ? { grouped: true } : {}) };
    }
    if (mode === MODE.final)
    {
        const accepted = one(FLAG.accepted);
        const out = one(FLAG.out);
        if (installed === undefined || accepted === undefined || out === undefined) return USAGE;
        return { mode, installed, accepted, out, ...optional('graph', FLAG.graph) };
    }
    if (mode === MODE.report)
    {
        const body = one(FLAG.reportFor);
        const log = one(FLAG.log);
        const delta = one(FLAG.delta);
        if (log === undefined || delta === undefined || !isReportKind(body)) return USAGE;
        return { mode, for: body, log, delta };
    }
    const picked = one(FLAG.picked);
    const scope = one(FLAG.scope);
    const deltaOut = one(FLAG.deltaOut);
    if (repo === undefined || installed === undefined || selection === undefined || picked === undefined || scope === undefined || deltaOut === undefined) return USAGE;
    const others = one(FLAG.otherChanges) ?? NO_OTHER_CHANGES;
    if (others !== NO_OTHER_CHANGES && !COUNT.test(others)) return USAGE;
    const answers: Answers = {
        keepPins: given.has(FLAG.keepPins), scopeOf: many(FLAG.scopeOf), ...optional('docsVersioning', FLAG.docsVersioning),
        ...optional('instructionsFile', FLAG.instructionsFile), ...optional('instructionsAt', FLAG.instructionsAt),
        ...optional('memory', FLAG.memory), memoryCopy: given.has(FLAG.memoryCopy), ...optional('seatsRoute', FLAG.seatsRoute),
        ...optional('agents', FLAG.agents), ...optional('agentsMine', FLAG.agentsMine),
        keptForChild: many(FLAG.keptForChild), otherChanges: others === NO_OTHER_CHANGES ? 0 : Number(others),
    };
    return { mode, repo, installed, selectionTxt: selection, picked, scope, deltaOut, ...optional('root', FLAG.root), answers };
}
