// The skill listing budget the stack's settings raise (skill-budget-constants.mts has the key, the fraction and why).
// Add-only, the shape of `worktree.baseRef`: a value in this file, in the sibling settings.json (which the local file
// outranks) or in the account file (which a project file outranks) is the user's and is never hidden by a seed.
// settings.mts is past its size limit, so the decision sits beside it.

import { SKILL_BUDGET_FRACTION, SKILL_BUDGET_KEY } from './skill-budget-constants.mts';

/** the settings files whose own value the seed must not hide */
export type SkillBudgetHolders = { inherited?: unknown, account?: unknown };

const isPlainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const holdsKey = (file: unknown): boolean => isPlainObject(file) && Object.hasOwn(file, SKILL_BUDGET_KEY);

/** Writes the stack's fraction into `data` unless a settings file already holds the key; true when it wrote. */
export function seedSkillBudget(data: Record<string, unknown>, holders: SkillBudgetHolders): boolean
{
    if (Object.hasOwn(data, SKILL_BUDGET_KEY) || holdsKey(holders.inherited) || holdsKey(holders.account)) return false;
    data[SKILL_BUDGET_KEY] = SKILL_BUDGET_FRACTION;
    return true;
}
