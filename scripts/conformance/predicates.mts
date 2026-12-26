// The small tests the windows and the claims share. Pure.
import type { RunEvent, StateStep, Step } from './types.mts';

export const isStateStep = (step: Step): step is StateStep => step.type === 'x_state';

const escaped = (text: unknown): string => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A Skill call names the skill bare or as `<plugin>:<skill>`; a typed command row spells it the same way after a `/`.
export function callsSkill(event: RunEvent, skill: unknown): boolean {
  const name = String((event.input && event.input.skill) || '').replace(/^\//, '');
  return name === skill || name.endsWith(`:${skill}`);
}
export const commandRow = (skill: unknown): RegExp => new RegExp(`^\\s*<command-name>/?(?:[\\w-]+:)?${escaped(skill)}</command-name>`);
