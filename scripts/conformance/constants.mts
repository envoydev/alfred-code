// The named values of the conformance scorer (scripts/conformance.mts).
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..', '..');
export const CLAIMS_FILE = path.join(ROOT, 'meta', 'conformance.json');
export const FIXTURES = path.join(ROOT, 'scripts', 'fixtures', 'conformance');
export const AREAS = ['navigation', 'scoring', 'preferences', 'awareness', 'questions', 'answers', 'flow', 'decisions'];
// Where each state source is read, data-root-relative: the claims' evidence and a not-visible row's missing path.
export const STATE_SOURCES = { history: 'state/history/<sid>.json', scoring: 'state/sessions/scoring/<sid>/', ledger: 'statistics/hook-blocks/<sid>.jsonl' };
// What may close a window of each form.
export const CLOSES = { session: ['end'], turn: ['prompt'], skill: ['stop', 'prompt', 'end'], event: ['event', 'prompt', 'end'] };
// How many violated windows a claim's result names.
export const LOCATORS = 5;
// The kinds of mark a person typed.
export const TYPED: ReadonlySet<string> = new Set(['prompt', 'command']);
