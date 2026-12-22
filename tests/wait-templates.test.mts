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

function templates(): { file: string; text: string }[]
{
    return ['stack/skills', 'setup-plugin'].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.md'))
        .flatMap((name) =>
        {
            const file = `${dir}/${name.split(path.sep).join('/')}`;
            return [...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/'waits for you: ([^']+)'/g)].map((m) => ({ file, text: m[1] ?? '' }));
        }));
}

test('every shipped waits-for-you template parks with no hint', async (t) =>
{
    const found = templates();
    assert.deepStrictEqual(found.filter((f) => f.text.startsWith('<') && f.file !== DESCRIBES_THE_CONTRACT), [], 'a template leaves its reason free');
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
