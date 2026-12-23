// quality-asks.test.mts - the asks of the two quality skills: no question but the commit one reads as a commit consent, and each keeps its options.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { askBlocks } from '../scripts/ask-blocks.mts';
isolateHookSuite();
const { commitConsentPick } = await import('../stack/hooks/guard-stop-contract-steps-4.mts');
const SKILLS = path.join(import.meta.dirname, '..', 'stack', 'skills');
const read = (rel: string): string => fs.readFileSync(path.join(SKILLS, rel), 'utf8');
const FILES = ['capture-quality/SKILL.md', 'loop-quality/SKILL.md', 'loop-quality/references/workspace-run.md', 'loop-quality/references/substantial-tier.md'].filter((f) => fs.existsSync(path.join(SKILLS, f)));

test('no question of a run reads as a commit consent but the commit question', () =>
{
    for (const file of FILES)
        for (const { question, options } of askBlocks(read(file)))
            for (const option of options.filter((o) => o.recommended))
                assert.strictEqual(commitConsentPick(question, option.label), /^(?:Commit now|Commit each finished type locally)/.test(option.label), `${file}: ${question} -> ${option.label}`);
});
test('a doc\'s state stands on the unit\'s line, never in a question', () =>
{
    for (const file of FILES) for (const { question } of askBlocks(read(file))) assert.doesNotMatch(question, /stale \(|commits? behind/, `${file}: ${question}`);
});
test('capture-quality keeps each state\'s options and adds the mixed ones', () =>
{
    const labels = (opener: string) => askBlocks(read('capture-quality/SKILL.md')).filter((b) => b.question.startsWith(opener)).map((b) => b.options.map((o) => o.label));
    assert.deepStrictEqual(labels('waits for you: which projects should this run on'), [['<the first project> (Recommended)', '<the next project>']]);
    assert.deepStrictEqual(labels('Run <part> on <n> projects'), [['What each project needs (Recommended)', 'Run every project in full', 'Skip it'],
        ['What each project needs (Recommended)', 'Run every project in full', 'Report from the existing docs only', 'Skip it']]);
    assert.deepStrictEqual(labels('ARCHITECTURE-ASSESSMENT.md is current'), [['Verify and rewrite at this HEAD (Recommended)', 'Run it in full', 'Skip it']]);
});
// A typed command that skipped the script would run its first project and drop the others.
test('the form without a run is a calling flow\'s alone, a typed mode word included', () =>
{
    const callers = read('capture-quality/SKILL.md').split('\n## 4. Callers\n')[1]?.split('\n## ')[0] ?? '';
    assert.match(callers, /A command the person typed always goes through `plan` \(section 1\)[^\n]*its mode word only takes the mode question away/);
    assert.doesNotMatch(callers, /may type the same form/);
});
// A session that lost its project since the plan learns it from `next`, so that call stands before the first write.
test('a capture takes its unit with next before its first write', () =>
{
    const units = read('capture-quality/SKILL.md').split('\n## 3. The units\n')[1]?.split('\n## ')[0] ?? '';
    assert.match(units, /`node \.claude\/hooks\/quality-run\.js next <run id>` before the unit's first write[^\n]*On exit 2 write nothing/);
});
