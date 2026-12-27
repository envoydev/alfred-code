// What counts as an answer to an ask of a typed walk (scripts/typed-selection/answer.mts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { optionOf, readNaming, type NamingAsk } from '../scripts/typed-selection/answer.mts';
import type { Catalog } from '../scripts/typed-selection/catalog.mts';

const CATALOG: Catalog = new Map([['sharp', ['skills']], ['sharp-lsp', ['plugins']], ['twin', ['rules', 'skills']]]);
const opt = (label: string, description = 'x') => ({ label, description });
const UNKNOWN: NamingAsk = { asked: 'sharpp', layers: [], options: [opt('sharp (Recommended)', 'its layer: skill'), opt('twin', 'rule'), opt('Leave it out'), opt('Walk the areas instead')] };
const TWO: NamingAsk = { asked: 'twin', layers: ['rules', 'skills'], options: [opt('rule (Recommended)'), opt('skill'), opt('Both')] };
const read = (ask: NamingAsk, answer: string): string =>
{
    const r = readNaming(ask, answer, CATALOG);
    return r === null ? 'none' : typeof r === 'string' ? r : r.map((p) => `${p.name}/${p.layer}`).join(' ') || 'out';
};

const ROWS: [NamingAsk, string, string][] = [
    [UNKNOWN, 'sharp (Recommended)', 'sharp/skills'], [UNKNOWN, 'SHARP', 'sharp/skills'], [UNKNOWN, 'twin', 'twin/rules'], [UNKNOWN, 'Leave it out', 'out'], [UNKNOWN, 'walk the areas instead', 'walk'],
    [UNKNOWN, ' Sharp-LSP ', 'sharp-lsp/plugins'], [{ ...UNKNOWN, options: [] }, 'twin', 'twin/null'], [{ ...UNKNOWN, options: [opt('twin (skill)')] }, 'twin (skill)', 'twin/skills'],
    [{ ...UNKNOWN, options: [opt('Stop here')] }, 'Stop here', 'stop'],
    [TWO, 'rule (Recommended)', 'twin/rules'], [TWO, 'Skill', 'twin/skills'], [TWO, 'Both', 'twin/rules twin/skills'], [TWO, 'sharp', 'sharp/skills'],
    ...['not sure', 'sharpp', 'sharp skill', 'the sharp one', 'sharp, twin', 'sharp (Recommended), twin', 'Leave it out please', 'Walk the areas instead?', ''].map((text): [NamingAsk, string, string] => [UNKNOWN, text, 'none']),
    ...['twin', 'rules', 'the skill', 'rule, skill', 'Both of them'].map((text): [NamingAsk, string, string] => [TWO, text, 'none']),
];
for (const [ask, answer, expected] of ROWS)
    test(`${ask.asked}: '${answer}' reads as ${expected}`, () => assert.strictEqual(read(ask, answer), expected));

test('an option is its whole label: in any case, with or without the mark, and never its first words', () =>
{
    const options = [opt('Keep sharp (Recommended)'), opt('Drop them all together')];
    assert.deepStrictEqual(['keep sharp', 'Keep sharp (Recommended)', 'DROP them  all together'].map((a) => options.indexOf(optionOf(options, a) ?? opt(''))), [0, 0, 1]);
    for (const text of ['Drop them all together, but keep the rule', 'Keep sharp (Recommended), Drop them all together', 'Keep', '']) assert.strictEqual(optionOf(options, text), null, text);
});
