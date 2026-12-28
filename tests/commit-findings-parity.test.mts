// The guard keeps a commented copy of the receipt script's parseFindings (hooks cannot import skill scripts).
// One table of inputs runs through both, so a change to one that skips the other fails here.
import test from 'node:test';
import assert from 'node:assert';
import { parseFindings as receiptParse } from '../stack/skills/habits-commit-checkpoint/scripts/receipt-findings.mts';
import { parseFindings as guardParse } from '../stack/hooks/guard-ungated-commit-findings.mts';

const INPUTS: Array<[string, string | null | undefined]> = [
  ['none', 'none'], ['uppercase none', 'NONE'], ['padded none', '  none  '], ['empty', ''], ['undefined', undefined], ['null', null],
  ['both counts', '0 BLOCKER, 2 MATERIAL'], ['all three', '1 BLOCKER, 2 MATERIAL, 3 MINOR'], ['minor only', '4 MINOR'],
  ['lower case plural', '2 blockers and 1 material'], ['no space before word', '2BLOCKER'],
  ['free text', 'looks fine'], ['free text with none', 'review-code none; review-security none'],
  ['unknown severity', '2 CRITICAL'], ['known plus unknown', '1 BLOCKER, 3 CRITICAL'],
  ['words for numbers', 'two BLOCKER'], ['non-ASCII digits', '٣ BLOCKER'], ['fullwidth digits', '２ MATERIAL'],
  ['leftover severity word', '1 BLOCKER, MATERIAL'], ['leftover digit', '1 BLOCKER, 2 things'], ['none beside a count', 'none, 1 BLOCKER'],
];

test('the guard copy of parseFindings agrees with the receipt script on every input', () => {
  for (const [why, input] of INPUTS) assert.deepStrictEqual(guardParse(input as string), receiptParse(input as string), why);
});

test('the table covers a null result and a counted one', () => {
  const results = INPUTS.map(([, v]) => receiptParse(v as string));
  assert.ok(results.some((r) => r === null) && results.some((r) => r !== null && r.material > 0));
});
