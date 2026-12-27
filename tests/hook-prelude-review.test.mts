// hook-prelude-review.test.mts - the old hook names in HOOKS_OFF, briefTargets, the review proof and snapshots, and the
// scoring state the prelude reads.
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { PRELUDE, project, tempDir, type Env } from './hook-prelude-fixture.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');

// Audit 2026-10-20 (hooks minor list): a user's csv naming a hook by its OLD name still switches it off - the plugin
// route never rewrites ALFRED_CODE_HOOKS_OFF. The prelude's inline map is the manifest's renamed.hooks, held equal here.
test('HOOKS_OFF: an old hook name in the csv still switches the renamed hook off', () => {
    const manifest: { renamed?: { hooks?: Record<string, string> } } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
    assert.deepStrictEqual({ ...prelude.HOOK_RENAMED }, (manifest.renamed && manifest.renamed.hooks) || {}, 'the inline map is the manifest\'s renamed.hooks');
    assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer-length' }), true, 'the old name');
    assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer-length.js, history-session' }), true, 'with .js, in a list');
    assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' }), true, 'the new name');
    assert.strictEqual(prelude.hookDisabled('guard-stop-contract.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer-length' }), false, 'no other hook');
});

// 2026-11-22: guard-answer became communication-reminder. Every older spelling a user stored still switches the hook, or its
// scoring part, off - the whole hook by a bare name, the part by `<hook>:<part>`, never the other way round.
test('HOOKS_OFF: every stored spelling of the communication reminder (guard-answer-length, guard-answer, :scorer, :scoring) still switches it off', () => {
    for (const stored of ['guard-answer-length', 'guard-answer-length.js', 'guard-answer', 'Guard-Answer.JS', 'communication-reminder'])
        assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: `history-session, ${stored}` }), true, stored);
    for (const stored of ['guard-answer:scorer', 'guard-answer:scoring', 'guard-answer.js:scoring', 'GUARD-ANSWER:SCORER', 'communication-reminder:scoring'])
        assert.strictEqual(prelude.partOff('communication-reminder', 'scoring', { ALFRED_CODE_HOOKS_OFF: `history-session, ${stored}` }), true, stored);
    for (const stored of ['guard-answer:scorer', 'guard-answer:scoring'])
        assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: stored }), false, `${stored}: a part never stands the hook down`);
    assert.strictEqual(prelude.partOff('communication-reminder', 'scoring', { ALFRED_CODE_HOOKS_OFF: 'guard-answer' }), false, 'a whole-hook entry is no part entry');
    assert.strictEqual(prelude.hookDisabled('guard-stop-contract.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer, guard-answer-length' }), false, 'no other hook');
    assert.strictEqual(prelude.partOff('guard-stop-contract', 'scoring', { ALFRED_CODE_HOOKS_OFF: 'guard-answer:scoring' }), false, 'no other hook\'s part');
});

// E-batch B-m6: memory-session.js's host traps live on as preferences-session's `host` part, and a stored `memory-session` turns
// that part off before any update re-spells it. A part never stands the whole hook down - here or in the config guard, whose
// protective set holds whole-hook names only.
test('B-m6: a stored memory-session turns the host part off before an update', () => {
    const env = { ALFRED_CODE_HOOKS_OFF: 'memory-session' };
    assert.strictEqual(prelude.HOOK_RENAMED['memory-session'], 'preferences-session:host');
    assert.strictEqual(prelude.partOff('preferences-session', 'host', env), true, 'the old name turns the part off');
    assert.strictEqual(prelude.partOff('preferences-session', 'host', { ALFRED_CODE_HOOKS_OFF: 'Memory-Session.js' }), true, 'with .js, any case');
    assert.strictEqual(prelude.partOff('preferences-session', 'tools', env), false, 'no other part');
    assert.strictEqual(prelude.hookDisabled('preferences-session', env), false, 'never the whole hook');
    assert.strictEqual(prelude.hookDisabled('memory-session', env), false, 'nor a hook named by the old spelling');
    // the filter sits in the switches part since the cut
    const guard = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-config-protection-switches.mts'), 'utf8');
    assert.match(guard, /\.filter\(\(n\) => PROTECTIVE_GUARDS\.includes\(n\)\)/, 'the config guard keeps whole-hook names only');
});

// The user's 'Fix ALL left gaps' (2026-10-22): a seat covers what its brief names, a review counts at its result line,
// and the snapshot matches byte for byte only.
test('briefTargets: a whole-change git diff, else the paths a brief names that exist, else nothing', () =>
{
    const { briefTargets } = prelude;
    const dir = fs.realpathSync.native(tempDir('prelude-brief-'));
    fs.mkdirSync(path.join(dir, 'src'));
    for (const f of ['src/a.ts', 'src/b.ts', 'notes.md']) fs.writeFileSync(path.join(dir, f), 'x\n');
    const t = (prompt: unknown) => briefTargets(prompt, dir);
    for (const p of ['Read the change with `git diff HEAD` and review it', 'git diff', 'run git diff --cached --stat', 'git -C . diff HEAD; then report'])
    {
        assert.strictEqual(t(p), null, `whole change: ${p}`);
    }
    assert.deepStrictEqual(t('review `git diff HEAD -- src/a.ts` only'), [path.join(dir, 'src', 'a.ts')], 'a pathspec narrows to its path');
    assert.deepStrictEqual(t('review `git diff main..HEAD`'), [], 'a commit range reads none of the uncommitted change');
    assert.deepStrictEqual(t('review git diff HEAD~3 HEAD'), [], 'two revisions compare commits');
    // audit 2026-12-25 B10-11
    assert.deepStrictEqual(t('review `git diff src/a.ts` only'), [path.join(dir, 'src', 'a.ts')], 'a path with no -- is a pathspec too');
    assert.deepStrictEqual(t('git diff --stat src'), [path.join(dir, 'src')], 'a folder without a slash');
    assert.strictEqual(t('git diff main'), null, 'a revision covers the whole change');
    assert.strictEqual(t('Read the git diff.'), null, 'the stop of the sentence names no folder');
    assert.deepStrictEqual(t('Review git diff src/a.ts.'), [path.join(dir, 'src', 'a.ts')], 'nor is it part of the path');
    assert.deepStrictEqual(t('check src/a.ts:12 and (src/b.ts).'), [path.join(dir, 'src', 'a.ts'), path.join(dir, 'src', 'b.ts')], 'paths with a line suffix or punctuation');
    for (const p of ['Run git diff. Then report.', 'Run git diff. Then review src/missing.ts']) assert.strictEqual(t(p), null, `the command ends where its sentence does: ${p}`);
    for (const p of ['run git diff, then read src/a.ts', 'Run git diff, focusing on src/a.ts', 'Run git diff. Restrict the review to src/a.ts.',
        'Instead of git diff, read src/a.ts.', 'Don’t run git diff. Read src/a.ts.','Do not run git diff. Review src/a.ts.', 'Never use git diff, read src/a.ts', "Don't run git diff. Read src/a.ts",
        'Run git diff. Report only on src/a.ts.', 'git diff, limited to src/a.ts', 'Run git diff. Just the change in src/a.ts matters.'])
        assert.deepStrictEqual(t(p), [path.join(dir, 'src', 'a.ts')], `a brief that narrows the diff keeps its paths: ${p}`);
    for (const p of ['Run git diff. Review only lib/*.js.', 'Run git diff. Review only lib/old.js.', 'Instead of git diff, run the tests.',
        'Run git diff. Review the lib folder only.', 'Run git diff, focusing on the auth module.'])
        assert.deepStrictEqual(t(p), [], `a brief that narrows with no path there is no review of the whole change: ${p}`);
    assert.deepStrictEqual(t('look at notes.md, e.g. the intro'),[path.join(dir, 'notes.md')], 'a bare file name that exists');
    assert.deepStrictEqual(t('the src/ folder'), [path.join(dir, 'src')], 'a folder');
    assert.deepStrictEqual(t('review the parser change'), [], 'no path and no diff: nothing');
    assert.deepStrictEqual(t('review src/missing.ts'), [], 'a path that does not exist');
    assert.deepStrictEqual(t(''), [], 'an empty brief');
    assert.deepStrictEqual(t(undefined), [], 'no brief');
});

test('REVIEW_PROOF / reviewProof: the result line a review opens, by kind', () =>
{
    const { REVIEW_PROOF, reviewProof } = prelude;
    const kinds = (text: string) => Object.entries(REVIEW_PROOF).filter(([, proof]) => proof.test(text)).map(([kind]) => kind);
    for (const text of ['Findings: none', 'table\nFindings: 1 BLOCKER, 0 MATERIAL, 0 MINOR', '**Findings:** none', '**Findings**: 2 HIGH', '| Findings | none |', '- Findings - none'])
    {
        assert.deepStrictEqual(kinds(text), ['findings'], text);
    }
    for (const text of ['**Outcome**: SATISFIED on round 2', 'Outcome: PLATEAU', '**Outcome** - CAPPED on round 4']) assert.deepStrictEqual(kinds(text), ['outcome'], text);
    for (const text of ['No findings so far', 'findings: none', 'the Findings: field', 'Outcomes: x', '']) assert.deepStrictEqual(kinds(text), [], `no result line: ${text}`);
    assert.strictEqual(reviewProof('alfred-code:loop-test-coverage-quality'), 'outcome'); // legacy
    assert.strictEqual(reviewProof('loop-architecture-quality'), 'outcome'); // legacy
    for (const name of ['review-code', 'review-security', 'task-verify-code', 'task-verify-plan']) assert.strictEqual(reviewProof(name), 'findings', name);
});

test('heldByReview: a snapshot vouches byte for byte only', () =>
{
    const { heldByReview } = prelude;
    const sha = (s: string) => crypto.createHash('sha1').update(s).digest('hex');
    const reviews = [{ ts: 1, id: 'r', files: { '/p/a.py': sha('if x:\n    y()\n') } }];
    assert.strictEqual(heldByReview(reviews, '/p/a.py', Buffer.from('if x:\n    y()\n')), true, 'the same bytes');
    assert.strictEqual(heldByReview(reviews, '/p/a.py', Buffer.from('if x:\ny()\n')), false, 'a line moved out of the if');
    assert.strictEqual(heldByReview(reviews, '/p/a.py', Buffer.from('if x:\n    y( )\n')), false, 'spacing inside the line');
    assert.strictEqual(heldByReview(reviews, '/p/b.py', Buffer.from('if x:\n    y()\n')), false, 'another file');
    assert.strictEqual(heldByReview([], '/p/a.py', Buffer.from('x')), false, 'no review');
});

// Review 2026-10-23: two seats dispatched in one message start two hooks at once, and one shared snapshot file read,
// extended and renamed by each kept only the last one's; and the hashing had no total cap inside a 10s hook.
test('snapshotReview: one file per call, so calls started together all keep theirs; a total byte cap per call', async () =>
{
    const { snapshotReview, readReviewSnapshots, REVIEW_SNAPSHOT } = prelude;
    const dir = fs.realpathSync.native(tempDir('prelude-snap-'));
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git('init', '-q');
    for (const f of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(dir, f), 'base\n');
    fs.writeFileSync(path.join(dir, '.gitignore'), '/.alfred/\n');   // as an install ignores its data root
    git('add', '-A'); git('commit', '-qm', 'base', '--no-verify');
    for (const f of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(dir, f), 'changed!\n');   // 9 bytes each
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^ALFRED_CODE_/.test(k)) delete env[k];
    const call = (id: string) => new Promise((resolve) =>
    {
        const kid = spawn(process.execPath, ['-e', `require(${JSON.stringify(PRELUDE)}).snapshotReview(${JSON.stringify(dir)}, 'sess', { toolUseId: ${JSON.stringify(id)} })`], { stdio: 'ignore', env });
        kid.on('exit', resolve);
    });
    await Promise.all(Array.from({ length: REVIEW_SNAPSHOT.kept }, (_, i) => call(`call${i}`)));
    const ids = readReviewSnapshots(dir, 'sess', env).map((r) => r.id).sort();
    assert.deepStrictEqual(ids, Array.from({ length: REVIEW_SNAPSHOT.kept }, (_, i) => `call${i}`), 'every call started together keeps its snapshot');
    assert.ok(readReviewSnapshots(dir, 'sess', env).every((r) => Object.keys(r.files).length === 2), 'each holds both changed files');
    // one more, later: the oldest goes, the newest `kept` stay
    snapshotReview(dir, 'sess', { env, now: Date.now() + 60000, toolUseId: 'late' });
    const after = readReviewSnapshots(dir, 'sess', env).map((r) => r.id);
    assert.strictEqual(after.length, REVIEW_SNAPSHOT.kept, 'pruned back to kept');
    assert.strictEqual(after[0], 'late', 'newest first');
    assert.deepStrictEqual(readReviewSnapshots(dir, 'other', env), [], 'another session reads none of them');
    // the total cap: 9 + 9 bytes over a 12-byte budget records one file, the other is left to its time
    assert.ok(snapshotReview(dir, 'cap', { env, toolUseId: 'c', limits: { ...REVIEW_SNAPSHOT, total: 12 } }));
    const [capped] = readReviewSnapshots(dir, 'cap', env);
    assert.ok(capped !== undefined, 'the capped session recorded a snapshot');
    assert.strictEqual(Object.keys(capped.files).length, 1, 'past the total, a file is not recorded');
    // garbage beside them holds nothing and breaks nothing
    fs.writeFileSync(path.join(dir, '.alfred', 'state', 'sessions', 'review-snapshot-cap@junk.json'), '{not json');
    assert.strictEqual(readReviewSnapshots(dir, 'cap', env).length, 1, 'an unreadable snapshot file is skipped');
    fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
// the scoring's shared state (mode-output-scoring): parses, the switch, the skill copy, the stack reader, row marks
// ---------------------------------------------------------------------------------------------
const { skillCopyState, oursLoadable, scoringLevel, scoringRounds, scoringOutputs, scoringState, scoringHeldFile, safeSession, stackNamed, producerMarks, sweepScoringFolders } = prelude;
const scoringWrite = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const scoringRoot = fs.realpathSync(tempDir('scoring-root-'));
scoringWrite(path.join(scoringRoot, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
// no CLAUDE_PLUGIN_ROOT, so neverSetUp is false; an empty config dir, so no account skill or override reaches in
const scoringBase = { CLAUDE_PROJECT_DIR: scoringRoot, CLAUDE_CONFIG_DIR: tempDir('scoring-cfg-') };
const scoringOn = { ...scoringBase, ALFRED_CODE_SCORING: '1' };
const pickState = (s: ReturnType<typeof scoringState>) => ({ usable: s.usable, on: s.on, source: s.source });

test('scoring parses: the level, the run cap and the outputs list', () => {
    const levelCases: [string | undefined, number][] = [['60', 60], ['80', 80], ['100', 100], ['59', 80], ['101', 80], ['abc', 80], ['', 80], [undefined, 80], ['8.5', 80]];
    for (const [v, want] of levelCases)
        assert.strictEqual(scoringLevel({ ALFRED_CODE_SCORING_LEVEL: v }), want, `level ${v}`);
    const roundCases: [string | undefined, number][] = [['1', 1], ['10', 10], ['3', 3], ['0', 3], ['11', 3], ['abc', 3], ['', 3], [undefined, 3], ['2.5', 3]];
    for (const [v, want] of roundCases)
        assert.strictEqual(scoringRounds({ ALFRED_CODE_SCORING_ROUNDS: v }), want, `rounds ${v}`);
    const all = ['designer-plan', 'root-cause', 'inline-plan'];
    // B1 (2026-11-03): unset, empty or a list naming no valid output is the catalog default, plan files only (an empty
    // value is unset - the ruling of the run B follow-ups); all three names grade every output
    assert.deepStrictEqual(scoringOutputs({}), { outputs: ['designer-plan'], ignored: [] }, 'no key at all');
    const outputCases: [string | null | undefined, string[], string[]][] = [[undefined, ['designer-plan'], []], [null, ['designer-plan'], []], ['', ['designer-plan'], []], [' , ', ['designer-plan'], []],
        ['designer-plan,root-cause,inline-plan', all, []], ['designer-plan,root-cause', ['designer-plan', 'root-cause'], []],
        [' Root-Cause , inline-plan', ['root-cause', 'inline-plan'], []], ['topic-explainer', ['designer-plan'], ['topic-explainer']],
        ['foo,Foo,bar', ['designer-plan'], ['foo', 'bar']],
        ['foo,root-cause', ['root-cause'], ['foo']], ['inline-plan,designer-plan,inline-plan', ['designer-plan', 'inline-plan'], []]];
    // a null value is not what process.env holds, and the reader still takes it for unset
    for (const [v, outputs, ignored] of outputCases)
        assert.deepStrictEqual(scoringOutputs({ ALFRED_CODE_SCORING_OUTPUTS: v } as Env), { outputs, ignored }, `outputs ${v}`);
});

test('scoring parses: the end and the stall, a garbage value reading the default (R2, R9)', () => {
    const endCases: [string | undefined, string][] = [['level', 'level'], ['rounds', 'rounds'], [' LEVEL ', 'level'], ['sideways', 'rounds'], ['', 'rounds'], [undefined, 'rounds'], ['3', 'rounds']];
    for (const [v, want] of endCases) assert.strictEqual(prelude.scoringEnd({ ALFRED_CODE_SCORING_END: v }), want, `end ${v}`);
    const stallCases: [string | undefined, number][] = [['1', 1], ['10', 10], ['3', 3], ['0', 3], ['11', 3], ['abc', 3], ['', 3], [undefined, 3], ['2.5', 3]];
    for (const [v, want] of stallCases) assert.strictEqual(prelude.scoringStall({ ALFRED_CODE_SCORING_STALL: v }), want, `stall ${v}`);
});
test('scoringState carries the end and the stall, the defaults rounds and 3, and a garbage value reads them', () => {
    const plain = scoringState(scoringRoot, 's1', scoringOn);
    assert.deepStrictEqual([plain.end, plain.stall], ['rounds', 3]);
    const level = scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_SCORING_END: 'level', ALFRED_CODE_SCORING_STALL: '5' });
    assert.deepStrictEqual([level.end, level.stall], ['level', 5]);
    const garbage = scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_SCORING_END: 'x', ALFRED_CODE_SCORING_STALL: '99' });
    assert.deepStrictEqual([garbage.end, garbage.stall], ['rounds', 3]);
    const off = scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_HOOKS_OFF: 'communication-reminder' });
    assert.deepStrictEqual([off.usable, off.end, off.stall], [false, 'rounds', 3], 'an unusable state still holds the shape');
});

test('scoringState: env only - no session file, no file field, and every switch that makes it unusable (AC13, AC20)', () => {
    assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's1', scoringOn)), { usable: true, on: true, source: 'env' });
    assert.ok(!Object.hasOwn(scoringState(scoringRoot, 's1', scoringOn), 'file'), 'no file field');
    const retired: Record<string, unknown> = prelude;
    for (const name of ['scoringFile', 'readScoringFile', 'compactFile']) assert.strictEqual(retired[name], undefined, name);
    // B1 (2026-11-03): an unset or empty switch is the catalog default, on; only an explicit value but 1 is off
    for (const v of [undefined, ''])
        assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's1', { ...scoringBase, ALFRED_CODE_SCORING: v })), { usable: true, on: true, source: 'env' }, `switch ${v}`);
    assert.deepStrictEqual(scoringState(scoringRoot, 's1', scoringBase).outputs, ['designer-plan'], 'unset outputs: plan files only');
    for (const v of ['0', 'yes', ' 2 '])
        assert.strictEqual(scoringState(scoringRoot, 's1', { ...scoringBase, ALFRED_CODE_SCORING: v }).on, false, `switch ${v}`);
    scoringWrite(path.join(scoringRoot, '.alfred', 'state', 'sessions', 'SCORING-s2'), 'on\nat: x\n');   // a v1 switch file left behind
    assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's2', { ...scoringBase, ALFRED_CODE_SCORING: '0' })), { usable: true, on: false, source: 'env' }, 'a v1 file is not read');
    for (const off of ['communication-reminder', 'communication-reminder:scoring', 'guard-stop-contract', 'guard-stop-contract:scoring'])
        assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_HOOKS_OFF: off })), { usable: false, on: false, source: 'env' }, off);
    const s = scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_SCORING_LEVEL: '95', ALFRED_CODE_SCORING_ROUNDS: '5', ALFRED_CODE_SCORING_OUTPUTS: 'root-cause' });
    assert.deepStrictEqual([s.level, s.rounds, s.outputs], [95, 5, ['root-cause']]);
});

test('skillCopyState and scoringState: no copy and off are unusable; user-invocable-only is usable but not on (AC19, R24)', () => {
    for (const name of ['settings.local.json', 'settings.json'])
        for (const [v, state, usable] of [['off', 'off', false], ['user-invocable-only', 'user-invocable-only', true], ['on', 'on', true]]) {
            scoringWrite(path.join(scoringRoot, '.claude', name), JSON.stringify({ skillOverrides: { 'mode-output-scoring': v } }));
            assert.strictEqual(skillCopyState(scoringRoot, 'mode-output-scoring', scoringOn), state, `${name} ${v}`);
            assert.deepStrictEqual([scoringState(scoringRoot, 's1', scoringOn).usable, scoringState(scoringRoot, 's1', scoringOn).on], [usable, v === 'on'], `${name} ${v}`);
            assert.strictEqual(oursLoadable(scoringRoot, 'mode-output-scoring', scoringOn), v === 'on');
            fs.rmSync(path.join(scoringRoot, '.claude', name));
        }
    fs.rmSync(path.join(scoringRoot, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
    assert.strictEqual(skillCopyState(scoringRoot, 'mode-output-scoring', scoringOn), 'absent');
    assert.strictEqual(scoringState(scoringRoot, 's1', scoringOn).usable, false);
    scoringWrite(path.join(scoringRoot, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
});

test('stackNamed: the slash form, the bare name after a usage word, a command-args row; code, quotes and talk are not (final review 4)', () => {
    for (const t of ['/task-version-upgrade /mode-output-scoring upgrade to .NET 10', '/mode-output-scoring explain closures',
        'using mode-output-scoring, explain closures', 'explain closures with the mode-output-scoring', 'run mode-output-scoring on this plan',
        '<command-name>/habits-explain-topic</command-name><command-args>/mode-output-scoring explain x</command-args>'])
        assert.ok(stackNamed(t), t);
    for (const t of ['what does `/mode-output-scoring` do', '```\n/mode-output-scoring\n```', '> /mode-output-scoring x',
        'my-mode-output-scoring-notes', 'mode-output-scorings', '| mode-output-scoring | row |',
        'why did mode-output-scoring not run?', 'mode-output-scoring graded my plan at 71 - why?', 'is the mode-output-scoring on'])
        assert.ok(!stackNamed(t), t);
});

test('producerMarks: a Skill call, a typed command, a command inside a tool result, a non-marked name and a cut row', () => {
    const skill = (s: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: s } }] } });
    const typed = (t: unknown) => JSON.stringify({ type: 'user', message: { role: 'user', content: t } });
    assert.deepStrictEqual(producerMarks(skill('task-implement')), ['task-implement']);
    assert.deepStrictEqual(producerMarks(skill('alfred-code:task-verify-plan')), ['task-verify-plan']);
    assert.deepStrictEqual(producerMarks(typed('<command-name>/mode-output-scoring</command-name>')), ['mode-output-scoring']);
    assert.deepStrictEqual(producerMarks(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: '<command-name>/task-implement</command-name>' }] } })), []);
    assert.deepStrictEqual(producerMarks(skill('javascript')), []);
    assert.deepStrictEqual(producerMarks('{"type":"assistant","mess'), []);
});

test('safeSession: separators, dot names and spaces never leave the scoring folder (R31)', () => {
    for (const [id, want] of [['abc-1.2', 'abc-1.2'], ['a/../b', 'a_.._b'], ['..', '_'], ['.', '_'], ['a b', 'a_b'], ['a\\b', 'a_b']])
        assert.strictEqual(safeSession(id), want, id);
    const heldDir = (id: string) => { const held = scoringHeldFile(scoringRoot, id, scoringBase); assert.ok(held !== null, `a held file for ${id}`); return path.dirname(held); };
    assert.strictEqual(heldDir('../x'), heldDir('y'));
});

test('sweepScoringFolders: an 8-day-old session folder goes, a fresh one stays, once a day', () => {
    const dir = tempDir('scoring-sweep-');
    const age = (f: string) => { const s = (Date.now() - 8 * 86400000) / 1000; fs.utimesSync(f, s, s); };
    const old = path.join(dir, 'old', 'x', 'ab12cd34.draft.md'); const fresh = path.join(dir, 'new', 'x', 'cd34ab12.draft.md');
    scoringWrite(old, 'd'); scoringWrite(fresh, 'd'); age(old);
    assert.strictEqual(sweepScoringFolders(dir, { now: Date.now() }), 1);
    assert.deepStrictEqual([fs.existsSync(path.join(dir, 'old')), fs.existsSync(fresh)], [false, true]);
    const later = path.join(dir, 'old2', 'x', 'ef56ab12.draft.md'); scoringWrite(later, 'd'); age(later);
    assert.strictEqual(sweepScoringFolders(dir, { now: Date.now() }), 0, "the day's stamp holds a second call");
    assert.ok(fs.existsSync(later));
});

test('sweepScoringFolders stands down on a folder inside the project that a link takes outside', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-link-out-'));
    try {
        const project = path.join(root, 'project');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        const old = path.join(outside, 'scoring', 'oldsess', 'slug', 'ab12cd34.draft.md');
        scoringWrite(old, 'd');
        const s = (Date.now() - 8 * 86400000) / 1000; fs.utimesSync(old, s, s);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(outside, link, 'junction');
        assert.strictEqual(sweepScoringFolders(path.join(link, 'scoring'), { now: Date.now(), project }), 0);
        assert.ok(fs.existsSync(old), 'the draft folder outside the project is not removed');
        assert.deepStrictEqual(fs.readdirSync(path.join(outside, 'scoring')).filter((name) => name.startsWith('.alfred-sweep-')), [], 'and no stamp is written there');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('sweepScoringFolders follows a link that stays inside the project', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-link-in-'));
    try {
        const project = path.join(root, 'project');
        const target = path.join(project, 'store');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        const old = path.join(target, 'scoring', 'oldsess', 'slug', 'ab12cd34.draft.md');
        scoringWrite(old, 'd');
        const s = (Date.now() - 8 * 86400000) / 1000; fs.utimesSync(old, s, s);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(target, link, 'junction');
        assert.strictEqual(sweepScoringFolders(path.join(link, 'scoring'), { now: Date.now(), project }), 1);
        assert.ok(!fs.existsSync(path.join(target, 'scoring', 'oldsess')));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
