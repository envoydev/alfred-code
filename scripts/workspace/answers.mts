// The answers the cascade passes each project's installer: what may stand in the file, and how one answer joins the ones held. Pure.
import { parseArgs } from '../install/args.mts';
import { ANSWER_FLAGS, REPEATED_FLAG } from './constants.mts';

const isUsageError = (e: unknown): e is Error & { usage: unknown } => e instanceof Error && 'usage' in e;
export const isStringList = (list: unknown): list is string[] => Array.isArray(list) && list.every((v) => typeof v === 'string');

/** Whether `rel` names the top project or a path inside it. */
export const isProjectRel = (rel: string): boolean => rel === '.' || (/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(rel) && rel.split('/').every((p) => p !== '.' && p !== '..'));

/** [flag, value, ...] checked as the installer checks it: what the answers are that refuses them, or null. */
export function answersRefused(list: unknown): string | null
{
    if (!isStringList(list) || list.length % 2) return 'are not <flag> <value> pairs';
    const unknown = list.find((word, i) => i % 2 === 0 && !ANSWER_FLAGS.includes(word));
    if (unknown !== undefined) return `hold ${unknown} - not an answer the cascade passes`;
    // As the cascade passes them: after --installed-only, which an --add needs.
    try { parseArgs(['update', '--installed-only', ...list]); }
    catch (e) { if (isUsageError(e) && e.usage) return `do not pass the installer: ${e.message}`; throw e; }
    return null;
}

/** The answers held for a project with the given ones laid over them: each --add is its own item, any other flag holds one value, the newest. */
export function mergeAnswers(prior: unknown, given: readonly string[]): unknown[]
{
    const merged: unknown[] = Array.isArray(prior) ? [...prior] : [];
    for (let i = 0; i < given.length; i += 2)
    {
        const [flag, value] = [given[i], given[i + 1]];
        const held = merged.findIndex((word, j) => j % 2 === 0 && word === flag && (flag !== REPEATED_FLAG || merged[j + 1] === value));
        if (held < 0) merged.push(flag, value);
        else merged[held + 1] = value;
    }
    return merged;
}
