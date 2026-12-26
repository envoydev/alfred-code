// The settings the stack seeds beside the env - no AI attribution, the worktree base, the skill listing budget - and the ledger rows
// of the ones this file holds as the stack's.
import type { SettingsWriteContext } from './settings-write-context.mts';
import type { Rows, WriteOptions } from './settings-types.mts';
import { ATTRIBUTION_OFF } from './settings-write-constants.mts';
import { priorSettings } from './settings-write-steps.mts';
import { SKILL_BUDGET_KEY } from './skill-budget-constants.mts';
import { seedSkillBudget } from './skill-budget.mts';
import { valueHash } from './stamp-command.mts';
import { isPlainObject } from '../core/values.mts';

/** what the file held of the seeded settings before the run */
type SeedsBefore = { attribution: string[], baseRef: boolean, skillBudget: boolean };

export const seedsBefore = ({ data }: SettingsWriteContext): SeedsBefore => ({
    attribution: isPlainObject(data.attribution) ? Object.keys(data.attribution) : [],
    baseRef: isPlainObject(data.worktree) && Object.hasOwn(data.worktree, 'baseRef'),
    skillBudget: Object.hasOwn(data, SKILL_BUDGET_KEY),
});

// The git preferences forbid AI attribution; the `attribution` setting enforces it. Key by key and add-only:
// a value the project set stays, and at local scope a settings.json value is never hidden by a seed.
export function seedAttribution(ctx: SettingsWriteContext, attribution: WriteOptions['attribution']): void
{
    if (!attribution || !(ctx.data.attribution === undefined || isPlainObject(ctx.data.attribution))) return;
    const inherited = isPlainObject(attribution.inherited) ? attribution.inherited : {};
    const seeded = [];
    for (const [key, value] of ATTRIBUTION_OFF)
    {
        if ((ctx.data.attribution && Object.hasOwn(ctx.data.attribution, key)) || Object.hasOwn(inherited, key)) continue;
        (ctx.data.attribution ??= {})[key] = value;
        seeded.push(key);
    }
    if (!seeded.length) return;
    ctx.changed = true;
    ctx.log(`  ${ctx.label}: attribution off (${seeded.join(', ')}) - no AI attribution in commits or PRs`);
}

// A seat dispatched with isolation 'worktree' branches from the REMOTE default branch unless
// `worktree.baseRef` is "head" (code.claude.com/docs/en/worktrees), so it would build without the run's
// own commits. Add-only, the attribution shape: a value the project set stays, other `worktree` keys
// are kept, and at local scope a settings.json value is never hidden by a seed.
export function seedWorktreeBase(ctx: SettingsWriteContext, worktreeBase: WriteOptions['worktreeBase']): void
{
    if (!worktreeBase || !(ctx.data.worktree === undefined || isPlainObject(ctx.data.worktree))) return;
    const inherited = isPlainObject(worktreeBase.inherited) ? worktreeBase.inherited : {};
    if ((ctx.data.worktree && Object.hasOwn(ctx.data.worktree, 'baseRef')) || Object.hasOwn(inherited, 'baseRef')) return;
    (ctx.data.worktree ??= {}).baseRef = 'head';
    ctx.changed = true;
    ctx.log(`  ${ctx.label}: worktree.baseRef head - an isolated seat's worktree branches from this HEAD, not the remote default branch`);
}

// Claude Code lists a skill's description only while the listing fits 1% of the window; the stack raises it to 2%
// (skill-budget.mts): add-only, so an older install gets it on its next run and a value the user set stays.
export function seedListingBudget(ctx: SettingsWriteContext, skillBudget: WriteOptions['skillBudget']): void
{
    if (!skillBudget || !seedSkillBudget(ctx.data, skillBudget)) return;
    ctx.changed = true;
    ctx.log(`  ${ctx.label}: ${SKILL_BUDGET_KEY} ${String(ctx.data[SKILL_BUDGET_KEY])} - the skill listing keeps every stack description in a 200K window`);
}

// The ledger rows of the seeded settings: a key seeded this run, or listed at the value written. With no ledger an attribution key
// at the seed value is the stack's; no release before the ledger wrote the other two, so nothing of theirs is adopted.
export function managedSeeds(ctx: SettingsWriteContext, before: SeedsBefore): Rows
{
    const { data } = ctx;
    const settingsRows = priorSettings(ctx);
    const rows: Rows = {};
    const listed = (at: string, json: string): boolean => settingsRows !== null && settingsRows[at] === valueHash(json);
    if (isPlainObject(data.attribution))
        for (const [key, value] of ATTRIBUTION_OFF)
        {
            if (!Object.hasOwn(data.attribution, key)) continue;
            const at = `attribution.${key}`;
            const json = JSON.stringify(data.attribution[key]);
            if (!before.attribution.includes(key) || (settingsRows ? listed(at, json) : json === JSON.stringify(value))) rows[at] = valueHash(json);
        }
    if (isPlainObject(data.worktree) && Object.hasOwn(data.worktree, 'baseRef'))
    {
        const json = JSON.stringify(data.worktree.baseRef);
        if (!before.baseRef || listed('worktree.baseRef', json)) rows['worktree.baseRef'] = valueHash(json);
    }
    if (Object.hasOwn(data, SKILL_BUDGET_KEY))
    {
        const json = JSON.stringify(data[SKILL_BUDGET_KEY]);
        if (!before.skillBudget || listed(SKILL_BUDGET_KEY, json)) rows[SKILL_BUDGET_KEY] = valueHash(json);
    }
    return rows;
}
