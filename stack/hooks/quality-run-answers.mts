// quality-run-answers.mts - the answers of the opening ask, as a unit holds them.
import { SHORT, type Skill } from './quality-args.mts';
import { ANSWERS } from './quality-run-constants.mts';
import { refuse } from './quality-run-output.mts';
import type { Unit } from './quality-run-types.mts';

const slotOf = (answer: string): string => ANSWERS.find((a) => a.kind === answer.split(' ')[0])?.slot ?? '';
export function withAnswer(unit: Pick<Unit, 'part' | 'answers'>, skill: Skill, kind: string, words: string): string[]
{
    const own = ANSWERS.filter((a) => (!a.skill || a.skill === skill) && (a.parts as readonly string[]).includes(unit.part));
    const hit = own.find((a) => a.kind === kind) ?? refuse(`'${kind}' is no answer for this unit: ${SHORT[unit.part]} in ${skill}-quality takes ${own.map((a) => a.kind).join(', ') || 'none'}`);
    if (!hit.words.test(words)) return refuse(`--answer ${kind} takes ${hit.takes}`);
    const text = kind === 'bar' ? words.replace(/^(\d+)(?: (\w+))?$/, (_, n: string, metric = 'line') => `bar ${n}% ${metric}`) : [kind, words].filter(Boolean).join(' ');
    return [...(unit.answers ?? []).filter((a) => slotOf(a) !== hit.slot), text];
}
// What a capture that a loop calls is told of the loop's unit: a recompute is its full run, and a reuse is the loop's own.
export const handedOn = (answers: readonly string[] = []): string[] => answers.filter((a) => a !== 'reuse').map((a) => (a === 'recompute' ? 'full' : a));
