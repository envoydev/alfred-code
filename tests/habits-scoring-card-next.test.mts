// habits-scoring-card-next.test.mts - the scorecard's next and decide verbs: stalls, the run cap, --auto and the fix-on-pass offer.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { answers, at, card100, cli, decide, dir, graded, kv, log, next, start, type GradedOptions } from './habits-scoring-card-fixture.mts';

// sc-6: start holds the cap next holds - --rounds, else ALFRED_CODE_SCORING_ROUNDS, else 3 - over the attempt's grades plus
// its bought runs; a retry grades the same round, and a bought run's revision is owed past it
test('sc-6: start refuses past the run cap', () => {
    const runs: [string, string[], Record<string, string>, number][] = [['c6a', ['--rounds', '3'], {}, 3], ['c6b', [], {}, 3], ['c6c', [], { ALFRED_CODE_SCORING_ROUNDS: '2' }, 2]];
    for (const [slug, extra, env, cap] of runs) {
        const go = (more: string[] = []) => cli(['start', ...at(slug), '--output', 'designer-plan', ...extra, ...more], env);
        let id = '';
        for (let i = 0; i < cap; i++) { const r = go(); assert.strictEqual(r.status, 0, `${slug} start ${i}: ${r.stderr}`); id = kv(r).id; }
        const over = go();
        assert.strictEqual(over.status, 2, slug); assert.match(over.stderr, new RegExp(`run cap of ${cap}\\b`), slug);
        assert.strictEqual(go(['--retry-of', id]).status, 0, `${slug}: a retry grades the same round`);
        fs.appendFileSync(log(slug), `bought ${id}\n`);
        assert.strictEqual(go().status, 0, `${slug}: the bought run starts`);
        assert.strictEqual(go().status, 2, `${slug}: one bought run is one start`);
    }
});
// sc-7: at the cap, a closable ceiling is the cap's doing - never 'nothing closable left'; SKILL.md's template names it
test('sc-7: the ask at the cap says the cap is reached', () => {
    for (const t of [50, 60, 70]) graded('c7', { total: t });
    const out = next('c7');
    assert.match(out[0] ?? '', /^ask-continue /);
    assert.strictEqual(out[1], 'Ceiling: 100/100 (level 80) - the run cap is reached');
    const s = start('c7b'); fs.writeFileSync(s['score-file'], card100(60));                          // no unmet check tagged: nothing closable
    assert.deepStrictEqual(next('c7b').slice(0, 2), [`ask-continue ${s.id} recommend accept`, 'Ceiling: 60/100 (level 80) - nothing closable left']);
});
// E-batch minor (Task 8's ruling): a stall with closable points left said 'nothing closable left'; the line names why the
// loop stopped whenever the ceiling sits above the score and no decision caps it
test('the stall ask names the stall, and a ceiling under 5 above the total says so', () => {
    graded('st1', { total: 60 }); assert.strictEqual(next('st1')[0], 'revise');
    graded('st1', { total: 62 });
    const out = next('st1');
    assert.match(out[0] ?? '', /^ask-continue /);
    assert.strictEqual(out[1], 'Ceiling: 100/100 (level 80) - the last revision rose by under 5');
    const s = start('st2');
    const tags: Record<string, string> = {}; for (let n = 79; n <= 81; n++) tags[`c${n}`] = '[closable]';
    fs.writeFileSync(s['score-file'], card100(78, [], { tags }));
    assert.deepStrictEqual(next('st2').slice(0, 2), [`ask-continue ${s.id} recommend accept`, 'Ceiling: 81/100 (level 80) - under 5 points closable']);
    const skill = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'mode-output-scoring', 'SKILL.md'), 'utf8');
    assert.match(skill, /the next revision can reach at most <ceiling> - <the needs line, why it stopped, or nothing closable left>/);
});
test('next --auto: accept at a stop with or without a BLOCKER, never answer, never revise (R4)', () => {
    for (const t of [50, 52, 53]) graded('u1', { total: t, blocker: true, ceiling: 70 });
    assert.strictEqual(next('u1', ['--auto'])[0]?.replace(/ask-continue \w+ /, ''), 'recommend accept');
    assert.strictEqual(decide('u1', 'revise').status, 0); assert.strictEqual(next('u1', ['--auto'])[0], 'revise');
    graded('u1', { total: 54, blocker: true, ceiling: 70 });
    assert.strictEqual(next('u1', ['--auto'])[0]?.replace(/ask-continue \w+ /, ''), 'recommend accept');
    for (const t of [70, 72, 73]) graded('u2', { total: t, ceiling: 78 });                       // needs present
    assert.strictEqual(next('u2', ['--auto'])[0]?.replace(/ask-continue \w+ /, ''), 'recommend accept');
    assert.strictEqual(cli(['next', ...at('u3')]).status, 2);                                     // a slug never started
});
test('next without --auto: revise is recommended at most once per attempt (AC26)', () => {
    for (const t of [50, 52, 53]) graded('v1', { total: t, blocker: true });
    assert.match(next('v1')[0] ?? '', /recommend revise$/); decide('v1', 'revise'); next('v1');
    graded('v1', { total: 54, blocker: true });
    assert.match(next('v1')[0] ?? '', /recommend keep$/);
});
test('decide: accept releases below the level, marked; revise buys one run; keep is final; nothing asked exits 2 (AC21, R28)', () => {
    const id = graded('d1', { total: 60, ceiling: 78 }); next('d1'); decide('d1', 'accept');
    assert.deepStrictEqual(next('d1').slice(0, 2), [`release ${id}`, 'Scored: 60/100 (level 80) - accepted below the level - 1 run(s) - independent - designer-plan']);
    assert.match(fs.readFileSync(log('d1'), 'utf8'), new RegExp(`^released ${id} accepted below the level$`, 'm'));
    graded('d2', { total: 60, ceiling: 78 }); next('d2'); decide('d2', 'revise');
    assert.strictEqual(next('d2')[0], 'revise');
    const k = graded('d3', { total: 60, ceiling: 78 }); next('d3'); decide('d3', 'keep');
    assert.strictEqual(next('d3')[0], `final ${k}`);
    graded('d4', { total: 70 }); assert.strictEqual(decide('d4', 'accept').status, 2);
});
test('decide: answer writes nothing and attempt 2 waits for answers.md; answer in attempt 2 and revise after withhold-final exit 2', () => {
    graded('f1', { total: 60, ceiling: 78 }); next('f1'); const before = fs.readFileSync(log('f1'), 'utf8');
    assert.match(decide('f1', 'answer').stdout, /answers\.md, then start/); assert.strictEqual(fs.readFileSync(log('f1'), 'utf8'), before);
    fs.writeFileSync(answers('f1'), 'x\n'); graded('f1', { total: 60, ceiling: 78 });
    assert.match(next('f1')[0] ?? '', /^withhold-final /);                                                // attempt 2: a ceiling too low (R19)
    assert.strictEqual(decide('f1', 'answer').status, 2);
    assert.strictEqual(decide('f1', 'revise').status, 2);
});
// R1: no fix-on-pass ask any more. A pass releases and names every MATERIAL and MINOR still open as `Fix before release:`, the
// skill applies one ungraded fix pass, whatever the score and whether or not a run is left. A rounds.log an older run left on
// an `asked ... offer-fix` or a `fixing` line is still read (an in-flight slug).
const NEEDS_MATERIAL = '- [MATERIAL] M2 Owner unnamed. Failure: f Trigger: t Cost: c Evidence: e Fix: x [needs: the rollback owner]';
const draftAt = (slug: string, id: string) => path.join(dir(slug), `${id}.draft.md`);
const oldOffer = (slug: string, id: string) => fs.appendFileSync(log(slug), `asked ${id} offer-fix\n`);
test('next: a pass of any score releases at once, a MATERIAL or MINOR still open named as Fix before release; no offer-fix, no fixing line', () => {
    for (const [slug, total] of [['w1', 88], ['w2', 80], ['w3', 94], ['w4', 95]] as [string, number][]) {
        const id = graded(slug, { total, material: 'Rollback unnamed' });
        assert.deepStrictEqual(next(slug), [`release ${id}`, `Scored: ${total}/100 (level 80) - 1 run(s) - independent - designer-plan`, 'Open: Rollback unnamed', 'Fix before release: MATERIAL Rollback unnamed'], slug);
        assert.match(fs.readFileSync(log(slug), 'utf8'), new RegExp(`^released ${id}$`, 'm')); assert.doesNotMatch(fs.readFileSync(log(slug), 'utf8'), /offer-fix|fixing/);
    }
    const owed = graded('w5', { total: 88, findings: [NEEDS_MATERIAL] }); assert.deepStrictEqual(next('w5').slice(0, 4), [`release ${owed}`,
        'Scored: 88/100 (level 80) - 1 run(s) - independent - designer-plan', 'Open: Owner unnamed', 'Fix before release: MATERIAL Owner unnamed']);
    const inline = graded('w6', { total: 88, material: 'Rollback unnamed', output: 'inline-plan' }); assert.strictEqual(next('w6')[0], `release ${inline}`);
    const capped = graded('w7', { total: 88, material: 'Rollback unnamed' }); assert.strictEqual(next('w7', ['--rounds', '1'])[0], `release ${capped}`);
    assert.deepStrictEqual(next('w1'), next('w1'), 'a repeat call prints the same');
});
test('next --auto: a pass releases with the same Fix before release line - no fix round is asked', () => {
    const id = graded('y1', { total: 88, material: 'Rollback unnamed' });
    assert.deepStrictEqual(next('y1', ['--auto']), [`release ${id}`, 'Scored: 88/100 (level 80) - 1 run(s) - independent - designer-plan', 'Open: Rollback unnamed', 'Fix before release: MATERIAL Rollback unnamed']);
});
test('decide on an old offer-fix line: fix marks fixing and next prints fix; release releases the graded draft; the other choices exit 2 either way', () => {
    const id = graded('z1', { total: 88, material: 'Rollback unnamed' }); oldOffer('z1', id);
    assert.strictEqual(decide('z1', 'accept').status, 2); assert.strictEqual(decide('z1', 'keep').status, 2);
    const fix = decide('z1', 'fix'); assert.deepStrictEqual([fix.status, fix.stdout], [0, `fixing ${id}\n`]);
    assert.deepStrictEqual(next('z1'), [`fix ${id}`, 'Fixable: Rollback unnamed']);
    const r = graded('z2', { total: 88, material: 'Rollback unnamed' }); oldOffer('z2', r);
    assert.strictEqual(decide('z2', 'release').stdout, `released ${r}\n`);
    assert.deepStrictEqual(next('z2'), [`release ${r}`, 'Scored: 88/100 (level 80) - 1 run(s) - independent - designer-plan', 'Open: Rollback unnamed'], 'the user took it as it is: no fix line');
    graded('z3', { total: 60, ceiling: 78 }); next('z3');                                          // a continue ask takes neither fix nor release
    for (const choice of ['fix', 'release']) assert.strictEqual(decide('z3', choice).status, 2, choice);
});
test('next after an old fixing line: the revision goes out only when it passes with fewer MATERIAL findings, else the graded draft does, its path named', () => {
    const first = graded('g1', { total: 88, material: 'Rollback unnamed' }); oldOffer('g1', first); decide('g1', 'fix');
    const f = graded('g1', { total: 90 });
    const kept = next('g1');
    assert.deepStrictEqual(kept, [`release ${f}`, 'Scored: 90/100 (level 80) - 2 run(s) - independent - designer-plan',
        `Fix: kept - 0 of 1 MATERIAL left - release the draft at ${draftAt('g1', f)}`]);
    assert.match(fs.readFileSync(log('g1'), 'utf8'), new RegExp(`^released ${f}$`, 'm')); assert.deepStrictEqual(next('g1'), kept);
    const revisions: [string, GradedOptions, string][] = [['g2', { total: 75 }, 'the revision scored 75, under the level'],
        ['g3', { total: 92, material: 'Rollback unnamed' }, 'the revision left 1 of 1 MATERIAL open'],
        ['g4', { total: 99, blocker: true }, 'the revision carries a BLOCKER']];
    for (const [slug, revision, why] of revisions) {
        const orig = graded(slug, { total: 88, material: 'Rollback unnamed' }); oldOffer(slug, orig); decide(slug, 'fix'); graded(slug, revision);
        assert.deepStrictEqual(next(slug), [`release ${orig}`, 'Scored: 88/100 (level 80) - 2 run(s) - independent - designer-plan', 'Open: Rollback unnamed',
            `Fix: not kept - ${why} - release the draft at ${draftAt(slug, orig)}`], slug);
    }
    const o5 = graded('g5', { total: 88, material: 'Rollback unnamed' }); oldOffer('g5', o5); decide('g5', 'fix');
    const u = graded('g5', { total: 95, unsealed: true }); assert.strictEqual(next('g5')[0], `incomplete ${u}`);
    graded('g5', { total: 91, retryOf: u }); assert.strictEqual(next('g5')[0], `release ${u}`);       // the retry grades the same revision
});

// W3.2: the opt-in scoring floor - `--floor` or ALFRED_CODE_SCORING_FLOOR=1. Below the level it never recommends accept: revise
// while the ceiling reaches the level and the scores still move, then keep.
test('floor: revise while the ceiling reaches the level, keep after; the output is named as withheld', () => {
    for (const t of [50, 52, 53]) graded('fl1', { total: t });
    assert.match(next('fl1', ['--floor'])[0] ?? '', /^ask-continue \w{8} recommend revise$/);
    for (const t of [50, 52, 53]) graded('fl2', { total: t, ceiling: 70 });
    const out = next('fl2', ['--floor']);
    assert.match(out[0] ?? '', /^ask-continue \w{8} recommend keep$/);
    assert.ok(out.some((l) => /^Floor: /.test(l)), out.join('\n'));
    assert.match(decide('fl2', 'keep').stdout, /^final /);
    for (const t of [50, 52, 53]) graded('fl3', { total: t, ceiling: 70 });
    assert.match(next('fl3', [], { ALFRED_CODE_SCORING_FLOOR: '1' })[0] ?? '', /recommend keep$/, 'the setting reads like the argument');
});
test('floor --auto: revise to the stall, then keep - never accept below the level', () => {
    for (const t of [50, 52, 53]) graded('fl4', { total: t });
    assert.match(next('fl4', ['--floor', '--auto', '--stall', '1'])[0] ?? '', /recommend revise$/);
    assert.strictEqual(decide('fl4', 'revise').status, 0);
    graded('fl4', { total: 53 });
    const out = next('fl4', ['--floor', '--auto', '--stall', '1']);
    assert.match(out[0] ?? '', /recommend keep$/, out.join('\n'));
    assert.ok(!out.some((l) => /recommend accept/.test(l) || l.startsWith('Fix before release')), out.join('\n'));
    for (const t of [50, 52, 53]) graded('fl5', { total: t, ceiling: 70 });
    assert.match(next('fl5', ['--floor', '--auto'])[0] ?? '', /recommend keep$/);
});
test('floor: a pass still releases, and attempt 2 recommends keep', () => {
    const id = graded('fl6', { total: 90 });
    assert.deepStrictEqual(next('fl6', ['--floor']).slice(0, 2), [`release ${id}`, 'Scored: 90/100 (level 80) - 1 run(s) - independent - designer-plan']);
    for (const t of [50, 52, 53]) graded('fl7', { total: t, ceiling: 78 });
    next('fl7', ['--floor']);
    fs.writeFileSync(answers('fl7'), 'x\n');
    for (const t of [50, 52, 53]) graded('fl7', { total: t, ceiling: 78 });
    assert.match(next('fl7', ['--floor'])[0] ?? '', /^withhold-final \w{8} recommend keep$/);
});
// The floor is opt-in: with it unset - or set to anything but 1 - every output stays as it was.
test('floor unset: the same verdicts and lines as before, whatever the setting holds besides 1', () => {
    for (const t of [50, 52, 53]) graded('fl8', { total: t });
    const plain = next('fl8');
    assert.match(plain[0] ?? '', /recommend accept$/);
    for (const v of ['', '0', 'yes', 'true', '2']) assert.deepStrictEqual(next('fl8', [], { ALFRED_CODE_SCORING_FLOOR: v }), plain, `floor=${v}`);
    assert.ok(!plain.some((l) => /^Floor: |grader/.test(l)));
    assert.match(next('fl8', ['--auto'])[0] ?? '', /recommend accept$/);
});
// W3.7: --spend puts the grader's tokens on the Scored line; a value that is no whole number in digits prints the line as today.
test('--spend: grader tokens on the Scored line, nothing for an absent, garbage or negative value', () => {
    const id = graded('sp1', { total: 90 });
    const base = `Scored: 90/100 (level 80) - 1 run(s) - independent - designer-plan`;
    assert.strictEqual(next('sp1', ['--spend', '102137'])[1], `${base} - grader 102137 tokens`);
    assert.strictEqual(next('sp1', ['--spend', '0'])[1], `${base} - grader 0 tokens`);
    for (const bad of ['abc', '-1', '1.5', '', '1e3']) assert.strictEqual(next('sp1', ['--spend', bad])[1], base, `spend ${bad}`);
    assert.strictEqual(next('sp1')[1], base);
    assert.match(next('sp1')[0] ?? '', new RegExp(id));
    for (const t of [50, 52, 53]) graded('sp2', { total: t, ceiling: 70 });
    assert.ok(next('sp2', ['--spend', '77'])[3]?.endsWith(' - grader 77 tokens'), 'the withheld Scored line carries it too');
});
