// The skill listing budget the stack's settings raise (skill-budget-constants.mts has the key, the fraction and why).
// Add-only, the shape of `worktree.baseRef`: a value in this file, in the sibling settings.json (which the local file
// outranks) or in the account file (which a project file outranks) is the user's and is never hidden by a seed.
import type { SkillBudgetHolders } from './settings-types.mts';
import { SKILL_BUDGET_FRACTION, SKILL_BUDGET_KEY } from './skill-budget-constants.mts';
import { isPlainObject } from '../core/values.mts';

const holdsKey = (file: unknown): boolean => isPlainObject(file) && Object.hasOwn(file, SKILL_BUDGET_KEY);

/** Writes the stack's fraction into `data` unless a settings file already holds the key; true when it wrote. */
export function seedSkillBudget(data: Record<string, unknown>, holders: SkillBudgetHolders): boolean
{
    if (Object.hasOwn(data, SKILL_BUDGET_KEY) || holdsKey(holders.inherited) || holdsKey(holders.account)) return false;
    data[SKILL_BUDGET_KEY] = SKILL_BUDGET_FRACTION;
    return true;
}
