// Every Stop hold of the engine, and where the user's answer stands after it. A hold sends the model back, and the user sees
// only what the turn ends on: each hold's text says how the whole answer gets there, or is listed here with why it need not.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../stack/hooks/guard-stop-contract-pending-constants.mts';
import { SUMMARY_LAST } from '../stack/hooks/docs-session-constants.mts';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const read = (name: string) => fs.readFileSync(path.join(HOOKS, name), 'utf8');

// The exits and block writes that hold a Stop, a SubagentStop or a seat's hand-back, per file.
const SITES: Record<string, number> = {
  'guard-stop-contract-command.mts': 14,
  'check-turn-build-command.mts': 1,
  'docs-session-stop.mts': 1,
  'docs-session-seats.mts': 1,
};

type Name = 'WHOLE_ANSWER' | 'ANSWER_AGAIN' | 'ANSWER_BEFORE_ASK';
type Hold = { id: string, file: string, from: string, to: string } & ({ says: Name[] } | { why: string });
const SEAT = 'a seat reads it and reports to its dispatcher: no answer of the user\'s is its last message';
const END = '\n}\n';
const HOLDS: Hold[] = [
  { id: 'parked-acts', file: 'guard-stop-contract-steps-3.mts', from: 'export function parkedHoldText', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'leftover-shells', file: 'guard-stop-contract-background.mts', from: 'export function leftoverHoldText', to: END, why: SEAT },
  { id: 'subagent-wait', file: 'guard-stop-contract-stop-1.mts', from: 'export function holdWaitingSeat', to: END, why: SEAT },
  { id: 'scoring', file: 'guard-stop-contract-stop-1.mts', from: 'where no seat can grade', to: ';\n', says: ['WHOLE_ANSWER'] },
  { id: 'agent-cap-continue', file: 'guard-stop-contract-command.mts', from: "'agent-cap-continue'", to: 'process.exit(2)', says: ['ANSWER_AGAIN'] },
  { id: 'rotate-ask', file: 'guard-stop-contract-command.mts', from: "'rotate-ask'", to: 'process.exit(2)', says: ['ANSWER_BEFORE_ASK'] },
  { id: 'auto-fields', file: 'guard-stop-contract-stop-1.mts', from: 'export function holdMissingFields', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'auto-continue', file: 'guard-stop-contract-stop-1.mts', from: 'export function autoContinueText', to: END, says: ['ANSWER_AGAIN', 'WHOLE_ANSWER'] },
  { id: 'away-done-close', file: 'guard-stop-contract-turn-constants.mts', from: 'export const DONE_AUTO_TEXT', to: ';\n', says: ['WHOLE_ANSWER'] },
  { id: 'away-prose-ask', file: 'guard-stop-contract-turn-constants.mts', from: 'export const PROSE_AUTO_TEXT', to: ';\n', says: ['WHOLE_ANSWER'] },
  { id: 'resume-block', file: 'guard-stop-contract-stop-2.mts', from: 'export function holdResumeBlock', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'fresh-session', file: 'guard-stop-contract-stop-2.mts', from: 'export function offerFreshSession', to: END, says: ['ANSWER_BEFORE_ASK'] },
  { id: 'question-turn-offer', file: 'guard-stop-contract-stop-2.mts', from: 'export function holdQuestionOffer', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'done-close', file: 'guard-stop-contract-stop-2.mts', from: 'export function holdDoneClose', to: END, says: ['ANSWER_BEFORE_ASK'] },
  { id: 'prose-ask', file: 'guard-stop-contract-stop-2.mts', from: 'export function holdProseAsk', to: END, says: ['ANSWER_BEFORE_ASK'] },
  { id: 'turn-check', file: 'check-turn-build-command.mts', from: 'function failureText', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'docs-stop', file: 'docs-session-stop.mts', from: 'state.asked = true', to: END, why: 'SUMMARY_LAST says it in its own words: the docs line goes first' },
  { id: 'docs-seat', file: 'docs-session-seats.mts', from: 'export function subagentStop', to: END, why: SEAT },
];

test('every Stop hold site is a counted one: a new hold joins the list above', () => {
  const found: Record<string, number> = {};
  for (const name of fs.readdirSync(HOOKS)) {
    if (!name.endsWith('.mts') || /secret|shell-writes-state|shell-writes-find|guard-cross-project-write-command/.test(name)) continue;
    const n = read(name).split('guard-ask: Stop hold').length - 1;
    if (n) found[name] = n;
  }
  assert.deepStrictEqual(found, SITES);
});

test('every Stop hold says how the answer stays in view, or says why it need not', () => {
  const wrong: string[] = [];
  for (const hold of HOLDS) {
    const source = read(hold.file);
    const at = source.indexOf(hold.from);
    assert.ok(at >= 0, `${hold.id}: '${hold.from}' is in ${hold.file}`);
    const end = source.indexOf(hold.to, at);
    const body = source.slice(at, end < 0 ? source.length : end);
    if ('why' in hold) continue;
    const said = (body.match(/\b(?:WHOLE_ANSWER|ANSWER_AGAIN|ANSWER_BEFORE_ASK)\b/g) || []).sort();
    if (said.join() !== [...hold.says].sort().join()) wrong.push(`${hold.id}: says [${said.join()}], wants [${hold.says.join()}]`);
  }
  assert.deepStrictEqual(wrong, []);
});

test('the three texts: one for a turn that ends, one for a question, one for a run that goes on', () => {
  const before = (C as Record<string, unknown>).ANSWER_BEFORE_ASK;
  assert.equal(before, 'Put your whole last answer again as text right before the question, in the same message: the user sees only the new message.');
  assert.match(C.WHOLE_ANSWER, /as the last text of this turn/);
  assert.match(C.ANSWER_AGAIN, /whole answer again/);
  assert.match(SUMMARY_LAST.join(' '), /whole last answer again, as the last text of this turn/);
});
