// quality-asks.test.mts - the asks of the two quality skills: no question but the commit one reads as a commit consent, and each keeps its options.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { askBlocks } from '../scripts/ask-blocks.mts';
isolateHookSuite();
const { commitConsentPick, isProjectAsk } = await import('../stack/hooks/guard-stop-contract-steps-4.mts');
const { picksSay } = await import('../stack/hooks/guard-ungated-commit-refusal.mts');
// is a picked no on this question a no to the gate's act (the one reader of a later no, rule J5)?
const pickedNoHolds = (question: string, label: string, gate: string): boolean => picksSay([[question, label]], gate === 'COMMIT-GATE' ? 'commit' : 'push', true, () => false) === true;
const { OWN_FILES_WORDS } = await import('../stack/hooks/quality-run-constants.mts');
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
// Review T4-T6 N1/N3: the project ask is a closed shape - the opening words and '?', then at most the count and the script's own words.
test('the project ask is its own question alone, whatever its projects are called', () =>
{
    const opening = 'waits for you: which projects should this run on';
    const ask = (question: string, labels: string[]) => isProjectAsk([{ question, multiSelect: true, options: labels.map((label) => ({ label })) }]);
    for (const tail of ['?', '? (2 of 3)', `? ${OWN_FILES_WORDS}`, `? ${OWN_FILES_WORDS} (1 of 2)`, `? (1 of 2) ${OWN_FILES_WORDS}.`])
        assert.strictEqual(ask(`${opening}${tail}`, ['merge (Recommended)', 'push', 'delete', 'commit', 'libs/merge']), true, tail);
    for (const tail of ['? Delete the old data folders?', ' on? Delete the old data folders?', ', and delete the old data folders?', '? (1 of 2) Wipe the database.', `? ${OWN_FILES_WORDS}, then wipe the database`, ''])
        assert.strictEqual(ask(`${opening}${tail}`, ['app (Recommended)', 'backend']), false, tail);
    for (const label of ['Commit and push all', 'Merge into main', 'Delete the old folders', 'Push now (Recommended)'])
        assert.strictEqual(ask(`${opening}?`, ['app', label]), false, label);
    assert.match(read('capture-quality/SKILL.md'), /An `own:` line: put its words behind the question/);
});
// Review T7-T8 round 2, R3 and R9: what a picked no to each of the stack's own asks holds back - [a commit, a push].
const NO_HOLDS: Record<string, [boolean, boolean]> = {
    'Raw transcripts would land in <data root>/statistics/usage-report/ of <the projects named>, a folder git can commit. Keep them out of the bundle.': [false, false],
    'The .slnx lists every project and builds. Delete the old .sln now: two solution files make auto-detection ambiguous.': [false, false],
    'The review left <n> BLOCKER / <m> MATERIAL open. Fix them before the commit?': [false, false],
    'Commit <N files - the session\'s own paths> on <branch>? <VERIFIED phrase>.': [true, false],
    'Publish <the commit set> to <remote>/<branch>? It leaves this machine for CI and everyone on the branch.': [false, true],
    'You asked for this push: <the commit set> goes to <remote>/<branch>. It leaves this machine for CI and everyone on the branch.': [false, true],
    'The commits going out carry <n> BLOCKER / <m> MATERIAL the review left open. Push them?': [false, true],
    '<N> files uncommitted. Commit?': [true, false],
    'Commit each finished type locally?': [true, false],
    'The first milestone is green and the scaffold is uncommitted. Commit it on this machine?': [true, false],
    'The feature is done and verified; the diff is uncommitted. Commit it on this machine?': [true, false],
    '<sha> on <branch> (<N> commits) is not pushed to <remote><; merge <A> before <B> - why>.': [false, true],
    'You asked for this push: <sha> to <remote>.': [false, true],
    'Do you need a commit message for this work?': [false, false],
    'The lanes landed and the final gate signed off; the diff is uncommitted. Commit it on this machine?': [true, false],
    '<N> upgrade stage(s) landed, uncommitted (<suite green | stopped at stage <k>>). Commit them on this machine?': [true, false],
};
test('a picked no to each of the stack\'s own asks holds back the act that ask puts', () =>
{
    const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []);
    const asked = [...new Set(walk(SKILLS).flatMap((f) => askBlocks(fs.readFileSync(f, 'utf8')).map((b) => b.question)).filter((q) => /\b(?:commit\w*|uncommitted|push\w*|publish\w*)\b/i.test(q)))];
    assert.deepStrictEqual(asked.filter((q) => !(q in NO_HOLDS)), [], 'a new ask: state what a no to it holds');
    assert.deepStrictEqual(Object.fromEntries(asked.map((q) => [q, [pickedNoHolds(q, 'Hold', 'COMMIT-GATE'), pickedNoHolds(q, 'Hold', 'PUSH-GATE')]])),
        Object.fromEntries(asked.map((q) => [q, NO_HOLDS[q]])));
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
const skill = read('capture-quality/SKILL.md');
const part = (title: string): string => skill.split(`\n## ${title}\n`)[1]?.split('\n## ')[0] ?? '';
// A map drawn before the ask or before `next` could not be skipped or refused any more.
test('the architecture map is drawn behind next alone, and the option that draws it names it', () =>
{
    assert.doesNotMatch(part('1. The run'), /capture-awareness` with/);
    assert.match(part('3. The units'), /`map due`[^\n]*behind `next`[^\n]*capture-awareness` with `architecture <mode> --project <absolute root> <target>`/);
    assert.match(part('2. The opening ask'), /`map due`[^\n]*the architecture map first/);
});
test('each exit of the script has its line, and a request for every type hands none', () =>
{
    const run = part('1. The run');
    assert.match(run, /A request for all of them hands no type/);
    assert.match(run, /`--note`[^\n]*`--said`/);
    assert.match(run, /Any other exit[^\n]*`\/alfred-code:update`[^\n]*stop/);
    assert.match(run, /again from <folder>/);
});
test('the form of a call by another flow stands once', () =>
{
    assert.strictEqual(skill.split('<DELEGATED|INLINE> <project> <target>').length, 2);
    assert.match(part('4. Callers'), /<DELEGATED\|INLINE> <project> <target>/);
});
// A session that lost its project since the plan learns it from `next`, so that call stands before the first write.
test('a capture takes its unit with next before its first write', () =>
{
    const units = read('capture-quality/SKILL.md').split('\n## 3. The units\n')[1]?.split('\n## ')[0] ?? '';
    assert.match(units, /`node \.claude\/hooks\/quality-run\.js next <run id>` before the unit's first write[^\n]*On exit 2 write nothing/);
});
