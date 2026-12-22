// Every 'waits for you: <text>' template a skill or the setup plugin ships names a held reason, so its ask parks with no design hint (the user's ruling,
// 2026-12-21). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { live, parkText, q, reason, send, typedAgo } from './auto-run-asks-fixture.mts';

const ROOT = path.join(import.meta.dirname, '..');
// issue-diagnoser describes the hook's own contract ('waits for you: <why>') and sends no ask with it
const DESCRIBES_THE_CONTRACT = 'stack/skills/issue-diagnoser/SKILL.md';

type Template = { file: string; text: string };

function templatesIn(file: string, content: string): Template[]
{
    return [...content.matchAll(/'waits for you: ([^']+)'/g)].map((m) => ({ file, text: m[1] ?? '' }));
}

const freeReasons = (found: Template[]): Template[] => found.filter((f) => f.text.startsWith('<') && !(f.file === DESCRIBES_THE_CONTRACT && f.text === '<why>'));

function templates(): Template[]
{
    return ['stack/skills', 'setup-plugin'].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.md'))
        .flatMap((name) =>
        {
            const file = `${dir}/${name.split(path.sep).join('/')}`;
            return templatesIn(file, fs.readFileSync(path.join(ROOT, file), 'utf8'));
        }));
}

test('the contract description is the one free reason let through', () =>
{
    const content = "an ask that opens 'waits for you: <why>' waits; put it with 'waits for you: <reason>'";
    assert.deepStrictEqual(freeReasons(templatesIn(DESCRIBES_THE_CONTRACT, content)), [{ file: DESCRIBES_THE_CONTRACT, text: '<reason>' }]);
});

test('every shipped waits-for-you template parks with no hint', async (t) =>
{
    const found = templates();
    assert.deepStrictEqual(freeReasons(found), [], 'a template leaves its reason free');
    const reasons = [...new Set(found.filter((f) => !f.text.startsWith('<')).map((f) => f.text))].sort();
    assert.deepStrictEqual(reasons, ['a hard stop.', 'a standing rule.']);
    for (const [i, fixed] of reasons.entries())
        await t.test(fixed, () =>
        {
            const sid = `wait-template-${i}`;
            const question = `waits for you: ${fixed} Go on?`;
            const r = send(live(sid), sid, [q(question, ['Safe (Recommended)', 'Other'])], typedAgo());
            assert.strictEqual(reason(r), parkText(question));
        });
});
