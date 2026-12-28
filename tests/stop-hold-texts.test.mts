// Every Stop hold of the engine, and where the user's answer stands after it. A hold sends the model back, and the user sees
// only what the turn ends on: each hold's text says how the whole answer gets there, or is listed here with why it need not.
// Three ways a new text can arrive, each counted: a hold id (`blockDetail`), a named text (`*_TEXT`, `*_NOTE`) and a write
// to stderr. Comments are stripped first, so a sentence named only in one counts for nothing.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import * as C from '../stack/hooks/guard-stop-contract-pending-constants.mts';
import { SUMMARY_LAST } from '../stack/hooks/docs-session-constants.mts';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const CLOSED = /secret|shell-writes-state|shell-writes-find|guard-cross-project-write-command/;
const hookFiles = fs.readdirSync(HOOKS).filter((name) => name.endsWith('.mts') && !CLOSED.test(name));
const read = (name: string) => fs.readFileSync(path.join(HOOKS, name), 'utf8');
// the compiler's own reading of what is a comment: an apostrophe or a slash in one is no string and no regex
const code = (name: string) => ts.transpileModule(read(name), { fileName: name, compilerOptions: { removeComments: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText;

// The exits and block writes that hold a Stop, a SubagentStop or a seat's hand-back, per file.
const SITES: Record<string, number> = {
  'guard-stop-contract-command.mts': 15,
  'check-turn-build-command.mts': 1,
  'docs-session-stop.mts': 1,
  'docs-session-seats.mts': 1,
};
// The writes to stderr of the stop contract (`process.stderr.write` and `writeSync(2, ...)`), per part.
const WRITES: Record<string, number> = {
  'guard-stop-contract-command.mts': 7,
  'guard-stop-contract-stop-1.mts': 4,
  'guard-stop-contract-stop-2.mts': 7,
};

type Name = 'WHOLE_ANSWER' | 'ANSWER_AGAIN' | 'ANSWER_BEFORE_ASK';
type Hold = { id: string, file: string, from: string, to: string, detail?: string[] } & ({ says: Name[] } | { why: string });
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
  { id: 'ask-first', file: 'guard-stop-contract-command.mts', from: "'ask-first'", to: 'process.exit(2)', says: ['WHOLE_ANSWER'] },
  // two forms, the typed `present` and the rest, and each one asks for the answer
  { id: 'auto-continue', file: 'guard-stop-contract-stop-1.mts', from: 'export function autoContinueText', to: END, says: ['ANSWER_AGAIN', 'ANSWER_AGAIN', 'WHOLE_ANSWER', 'WHOLE_ANSWER'] },
  { id: 'away-done-close', file: 'guard-stop-contract-turn-constants.mts', from: 'export const DONE_AUTO_TEXT', to: ';\n', says: ['WHOLE_ANSWER'] },
  { id: 'away-prose-ask', file: 'guard-stop-contract-turn-constants.mts', from: 'export const PROSE_AUTO_TEXT', to: ';\n', says: ['WHOLE_ANSWER'] },
  { id: 'resume-block', file: 'guard-stop-contract-stop-2.mts', from: 'export function holdResumeBlock', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'fresh-session', detail: ['fresh-session', 'fresh-session-post-cycle'], file: 'guard-stop-contract-stop-2.mts', from: 'export function offerFreshSession', to: END, says: ['ANSWER_BEFORE_ASK'] },
  { id: 'question-turn-offer', file: 'guard-stop-contract-stop-2.mts', from: 'export function holdQuestionOffer', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'done-close', file: 'guard-stop-contract-stop-2.mts', from: 'export function holdDoneClose', to: END, says: ['ANSWER_BEFORE_ASK'] },
  { id: 'prose-ask', detail: ['prose-ask', 'ends-on-question'], file: 'guard-stop-contract-stop-2.mts', from: 'export function holdProseAsk', to: END, says: ['ANSWER_BEFORE_ASK'] },
  { id: 'turn-check', file: 'check-turn-build-command.mts', from: 'function failureText', to: END, says: ['WHOLE_ANSWER'] },
  { id: 'docs-stop', file: 'docs-session-stop.mts', from: 'state.asked = true', to: END, why: 'SUMMARY_LAST says it in its own words: the docs line goes first' },
  { id: 'docs-seat', file: 'docs-session-seats.mts', from: 'export function subagentStop', to: END, why: SEAT },
];

// Every named text of the three Stop hooks: what it says, or why it owes nothing.
const DENY = 'the reason of a denied ask (PreToolUse): the turn goes on';
const TEXTS: Record<string, { says: RegExp } | { why: string }> = {
  DONE_AUTO_TEXT: { says: /\bWHOLE_ANSWER\b/ },
  PROSE_AUTO_TEXT: { says: /\bWHOLE_ANSWER\b/ },
  AUTO_LINE_NOTE: { says: /send your whole last answer again, as the last text of this turn/ },
  PARK_TEXT: { why: DENY },
  DECIDE_TEXT: { why: DENY },
  REPEAT_TEXT: { why: DENY },
  COVERED_TEXT: { why: DENY },
  HOLD_TEXT: { why: DENY },
  AWAY_COMMIT_TEXT: { why: DENY },
  QUOTED_TEXT: { why: 'a pattern, not a text' },
  SHELL_TAKES_TEXT: { why: 'a pattern, not a text' },
};

const counted = (part: string | RegExp, files: string[], source: (name: string) => string) => {
  const found: Record<string, number> = {};
  for (const name of files) { const n = source(name).split(part).length - 1; if (n) found[name] = n; }
  return found;
};

test('every Stop hold site and every write of the stop contract is a counted one: a new hold joins the list above', () => {
  assert.deepStrictEqual(counted('guard-ask: Stop hold', hookFiles, read), SITES);
  assert.deepStrictEqual(counted(/process\.stderr\.write\(|\bwriteSync\(2,/g, hookFiles.filter((n) => n.startsWith('guard-stop-contract')), code), WRITES);
});

test('every hold id the stop contract records has its row', () => {
  const listed = new Set(HOLDS.flatMap((h) => h.detail ?? [h.id]));
  const unlisted: string[] = [];
  for (const name of hookFiles.filter((n) => n.startsWith('guard-stop-contract'))) {
    for (const call of code(name).matchAll(/(?<!function )\bblockDetail\(ctx,\s*([^\n]*)/g)) {
      const args = call[1] ?? '';
      // the id itself: a literal, or the two arms of a ternary
      const one = /^'([\w-]+)',/.exec(args);
      const two = /^.*?\?\s*'([\w-]+)'\s*:\s*'([\w-]+)',/.exec(args);
      const ids = one ? [one[1]] : two ? [two[1], two[2]] : [];
      if (!ids.length) unlisted.push(`${name}: an id this walk cannot read: ${args}`);
      for (const id of ids) if (!listed.has(id as string)) unlisted.push(`${name}: ${id}`);
    }
  }
  assert.deepStrictEqual(unlisted, []);
});

test('every named text of a Stop hook has its row', () => {
  const wrong: string[] = [];
  const seen = new Set<string>();
  for (const name of hookFiles.filter((n) => /^(?:guard-stop-contract|docs-session|check-turn-build)/.test(n))) {
    for (const m of code(name).matchAll(/\b(?:const|let)\s+([A-Z][A-Z_]*_(?:TEXT|NOTE))\b[\s\S]*?;\n/g)) {
      const [line, id = ''] = m;
      const row = TEXTS[id];
      seen.add(id);
      if (!row) wrong.push(`${name}: ${id} has no row`);
      else if ('says' in row && !row.says.test(line)) wrong.push(`${name}: ${id} does not say ${row.says}`);
    }
  }
  assert.deepStrictEqual(wrong, []);
  assert.deepStrictEqual(Object.keys(TEXTS).filter((id) => !seen.has(id)), [], 'a row whose text is gone');
});

test('every Stop hold says how the answer stays in view, or says why it need not', () => {
  const wrong: string[] = [];
  for (const hold of HOLDS) {
    const source = code(hold.file);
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
  assert.equal(C.ANSWER_BEFORE_ASK, 'Put your whole last answer again as text right before the question, in the same message: the user sees only the new message.');
  assert.match(C.WHOLE_ANSWER, /as the last text of this turn/);
  assert.match(C.ANSWER_AGAIN, /whole answer again/);
  assert.match(SUMMARY_LAST.join(' '), /whole last answer again, as the last text of this turn/);
});
