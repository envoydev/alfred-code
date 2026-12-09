// The stack's skill listing budget (code.claude.com/docs/en/settings-reference, `skillListingBudgetFraction`: a number above 0
// and at most 1, default 0.01, a setting any settings file takes). At 1% of a 200K window the listing held 8 of the 27
// descriptions of a TypeScript install and 7 of 40 on a .NET one; 2% keeps every stack description.

export const SKILL_BUDGET_KEY = 'skillListingBudgetFraction';
export const SKILL_BUDGET_FRACTION = 0.02;
