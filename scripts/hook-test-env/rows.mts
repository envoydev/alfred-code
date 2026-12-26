// The texts and rows a suite feeds a hook, and the comparison of two ledger snapshots.
import path from 'node:path';
import { LIVE_SESSION_FILE } from './constants.mts';
import type { AnswerField } from './types.mts';

/** The files `after` holds that are new or larger than in `before`, sorted, a live session's own file left out. */
export const ledgerGrowth = (before: Map<string, number>, after: Map<string, number>): string[] => [...after]
    .filter(([file, size]) => !LIVE_SESSION_FILE.test(path.basename(file)) && size > (before.get(file) ?? -1))
    .map(([file]) => file)
    .sort();

/**
 * Text in another script, for a suite that judges a reply the hooks cannot read as English: no word of another language may
 * stand in plugin code or its tests.
 * @param count - How many pseudo-words of lower-case Cyrillic letters (U+0430 to U+044F).
 * @param seed - The same seed gives the same words.
 * @returns The words, built from code points and joined by spaces.
 */
export function foreignWords(count: number, seed = 1): string
{
    let state = (seed >>> 0) || 1;
    const next = (): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return state >>> 16; };
    const words: string[] = [];
    for (let i = 0; i < count; i += 1)
        words.push(String.fromCodePoint(...Array.from({ length: 3 + (next() % 6) }, () => 0x0430 + (next() % 32))));
    return words.join(' ');
}

/**
 * Who gave an ask's answer, as Claude Code writes it on the answer row (measured by meta/probes/answer-source.mts); spread into
 * an answer row.
 * @param source - `user_temporary` for a pick, `hook` for a hook's answer; `null` writes no field, as an older client did.
 */
export const userPick = (source: string | null = 'user_temporary'): AnswerField =>
    (source === null ? {} : { permissionDecision: { decision: 'accept', source, grantScope: 'once', reasonCode: 'unknown' } });
