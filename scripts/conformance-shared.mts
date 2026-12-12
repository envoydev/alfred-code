// The named values and small predicates the windows and the claims share.
import path from 'node:path';
import type { FormName, Step, StateStep, RunEvent } from './conformance-types.mts';

export const ROOT = path.join(import.meta.dirname, '..');
export const CLAIMS_FILE = path.join(ROOT, 'meta', 'conformance.json');
export const FIXTURES = path.join(import.meta.dirname, 'fixtures', 'conformance');
export const AREAS = ['navigation', 'scoring', 'preferences', 'awareness', 'questions', 'answers', 'flow', 'decisions'];
// Where each state source is read, data-root-relative: the claims' evidence and a not-visible row's missing path.
export const STATE_SOURCES = { history: 'state/history/<sid>.json', scoring: 'state/sessions/scoring/<sid>/', ledger: 'statistics/hook-blocks/<sid>.jsonl' };
export type StateSource = keyof typeof STATE_SOURCES;
export const CLOSES: Record<FormName, string[]> = { session: ['end'], turn: ['prompt'], skill: ['stop', 'prompt', 'end'], event: ['event', 'prompt', 'end'] };
export const LOCATORS = 5;
export const TEXT = '@text';
export const TYPED = new Set(['prompt', 'command']);
export const isStateStep = (s: Step): s is StateStep => s.type === 'x_state';
const esc = (s: unknown): string => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A Skill call names the skill bare or as `<plugin>:<skill>`; a typed command row spells it the same way after a `/`.
export const callsSkill = (e: RunEvent, skill: unknown): boolean => { const n = String((e.input && e.input.skill) || '').replace(/^\//, ''); return n === skill || n.endsWith(`:${skill}`); };
export const commandRow = (skill: unknown): RegExp => new RegExp(`^\\s*<command-name>/?(?:[\\w-]+:)?${esc(skill)}</command-name>`);
