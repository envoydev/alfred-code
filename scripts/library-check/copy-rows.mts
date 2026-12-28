// The rows of the stamped copies as decisions on gathered facts: values in, rows out. effects.mts gathers the facts from the project.
import { MODE_ON, MOVED_IN, REFUSED_MODES, STATE } from './constants.mts';
import type { BlockedRow, CheckRow, CopyFact, Overrides, RefusedSkill, RuleText } from './types.mts';

const newer = (a: unknown, b: unknown): boolean =>
{
    const pa = String(a).split('.').map(Number);
    const pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
};

const stateOf = ({ recorded, have, shipped }: CopyFact): string =>
{
    if (!have) return STATE.missing;
    if (have !== recorded) return STATE.drift;
    return shipped && shipped !== recorded ? STATE.behind : STATE.ok;
};

export const copyRows = (facts: CopyFact[], { settings, local }: Overrides): CheckRow[] => facts.map((fact) =>
{
    const row: CheckRow = { kind: fact.kind.slice(0, -1), name: fact.name, state: stateOf(fact) };
    if (fact.kind === 'skills') row.mode = local[fact.name] || settings[fact.name] || MODE_ON;
    if (fact.shadowed) row.shadowedByAccount = true;
    return row;
});

// M75 (2.1.5 audit): `skillOverrides` is the per-project lever for a locked skill, but a shipped rule
// that still sends the model to that skill makes the call fail - 'off' and 'user-invocable-only' both
// refuse a model Skill call. A rule names a skill as a backticked name.
export const refusedSkills = ({ settings, local }: Overrides, valid: (name: string) => boolean): RefusedSkill[] => Object.entries({ ...settings, ...local })
    .filter(([name, mode]) => REFUSED_MODES.has(mode) && valid(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([skill, mode]) => ({ skill, mode }));

export const blockedRows = (refused: RefusedSkill[], rules: RuleText[]): BlockedRow[] => refused
    .map(({ skill, mode }) => ({ skill, mode, rules: rules.filter(({ text }) => text.includes(`\`${skill}\``)).map(({ name }) => name) }))
    .filter((row) => row.rules.length > 0);

// Whether the copies are older than the running stack, and whether they are from before the 2.1.0 move: such a stamp names no
// `seats-route:`.
export function ageOf({ version, sourceVersion, seatsRoute }: { version: string; sourceVersion: unknown; seatsRoute: string | null }): { stale: boolean; moved: boolean }
{
    const stale = Boolean(sourceVersion && version && newer(sourceVersion, version));
    return { stale, moved: stale && !newer(MOVED_IN, sourceVersion) && newer(MOVED_IN, version) && !seatsRoute };
}
