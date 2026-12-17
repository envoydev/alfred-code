// habits-scoring-card-level.test.mts - the scorecard's two ends (R2, R3): `level` keeps grading until the output passes or stalls,
// and the pass, fix-before-release and --auto rules that hold in both modes (R1, R4). Synthetic input only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { R100_FILE, at, cli, decide, graded, log, next, selfCard, start } from './habits-scoring-card-fixture.mts';

const END = ['--end', 'level'];
const finding = (severity: string, id: string, title: string) => `- [${severity}] ${id} ${title}. Failure: f Trigger: t Cost: c Evidence: e Fix: x [closable]`;
// One graded round per total, each started with `--end level` (no run cap), the rest of the call as given.
const rounds = (slug: string, totals: number[], more: Parameters<typeof graded>[1] extends infer O ? Partial<O> : never = {}) => {
    for (const total of totals) graded(slug, { total, startExtra: END, ...more });
};

test('level: a pass on round 7 past a rounds value of 3 releases; the rounds before it only revise', () => {
    for (const total of [60, 62, 64, 66, 68, 70]) {
        graded('lv1', { total, startExtra: END });
        assert.strictEqual(next('lv1', END)[0], 'revise', `after ${total}`);
    }
    const pass = graded('lv1', { total: 85, startExtra: END });
    assert.deepStrictEqual(next('lv1', END).slice(0, 2), [`release ${pass}`, 'Scored: 85/100 (level 80) - 7 run(s) - independent - designer-plan']);
});
test('level: start puts no run cap, rounds mode still does', () => {
    for (let i = 0; i < 5; i++) assert.strictEqual(cli(['start', ...at('lv2'), '--output', 'designer-plan', '--rounds', '3', ...END]).status, 0, `start ${i}`);
    for (let i = 0; i < 3; i++) cli(['start', ...at('lv2b'), '--output', 'designer-plan', '--rounds', '3']);
    assert.strictEqual(cli(['start', ...at('lv2b'), '--output', 'designer-plan', '--rounds', '3']).status, 2);
});
test('level: three flat rounds after the first stop it, two do not; the stop line names the stall', () => {
    rounds('lv3', [70, 70, 70]);
    assert.strictEqual(next('lv3', [...END, '--stall', '3'])[0], 'revise', 'two flat rounds');
    graded('lv3', { total: 70, startExtra: END });
    const out = next('lv3', [...END, '--stall', '3']);
    assert.match(out[0] ?? '', /^ask-continue \w{8} recommend accept$/);
    assert.strictEqual(out[1], 'Ceiling: 100/100 (level 80) - made no progress for 3 rounds');
    assert.ok(!out.some((l) => /run cap/.test(l)));
});
test('level: 86, 84, 86 at level 90 is flat - the second 86 is no new best', () => {
    rounds('lv4', [86, 84, 86]);
    assert.strictEqual(next('lv4', [...END, '--level', '90', '--stall', '3'])[0], 'revise', 'two non-best rounds under a stall of 3');
    const stalled = next('lv4', [...END, '--level', '90', '--stall', '2']);
    assert.match(stalled[0] ?? '', /^ask-continue /);
    assert.strictEqual(stalled[1], 'Ceiling: 100/100 (level 90) - made no progress for 2 rounds');
});
test('level: a rise of 1 point is a new best, so it is no stall', () => {
    rounds('lv5', [70, 71, 72]);
    assert.strictEqual(next('lv5', [...END, '--stall', '1'])[0], 'revise');
    graded('lv5', { total: 72, startExtra: END });
    assert.match(next('lv5', [...END, '--stall', '1'])[0] ?? '', /^ask-continue /);
});
test('level: a 92 with a MATERIAL open is revised, never released - and in rounds mode it releases with the fix named', () => {
    graded('lv6', { total: 92, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('lv6', END), ['revise']);
    assert.ok(!fs.readFileSync(log('lv6'), 'utf8').includes('released'));
    const rid = graded('lv6r', { total: 92, material: 'Rollback unnamed' });
    assert.deepStrictEqual(next('lv6r'), [`release ${rid}`, 'Scored: 92/100 (level 80) - 1 run(s) - independent - designer-plan', 'Open: Rollback unnamed', 'Fix before release: MATERIAL Rollback unnamed']);
});
test('level: a ceiling under the level, or under 5 points closable, still revises - only a stall stops it', () => {
    graded('lv6c', { total: 60, ceiling: 70, startExtra: END });
    assert.deepStrictEqual(next('lv6c', END), ['revise'], 'ceiling 70 at level 80');
    graded('lv6d', { total: 78, ceiling: 80, startExtra: END });
    assert.deepStrictEqual(next('lv6d', END), ['revise'], 'ceiling 80 is 2 over a total of 78');
});
test('level: --auto at a stall recommends accept and names the stall, every finding of the best round to fix', () => {
    rounds('lv6e', [70, 70, 70, 70], { blocker: true, material: 'Rollback unnamed', findings: [finding('MINOR', 'N1', 'Heading style')] });
    const out = next('lv6e', [...END, '--stall', '3', '--auto']);
    assert.match(out[0] ?? '', /^ask-continue \w{8} recommend accept$/);
    assert.ok(out.some((l) => /made no progress for 3 rounds/.test(l)), out.join('\n'));
    assert.ok(out.includes('Fix before release: BLOCKER Drops rows; MATERIAL Rollback unnamed; MINOR Heading style'), out.join('\n'));
});
test('level: a flat total with fewer MATERIALs is progress, with as many it is a stall', () => {
    graded('lv7', { total: 70, material: 'Rollback unnamed', findings: [finding('MATERIAL', 'M2', 'Owner unnamed')], startExtra: END });
    graded('lv7', { total: 70, material: 'Rollback unnamed', startExtra: END });
    assert.strictEqual(next('lv7', [...END, '--stall', '1'])[0], 'revise', 'two MATERIALs down to one');
    graded('lv7', { total: 70, material: 'Rollback unnamed', startExtra: END });
    assert.match(next('lv7', [...END, '--stall', '1'])[0] ?? '', /^ask-continue /, 'one stays one');
});
test('level: the end and the stall read from the env, a garbage value reads as the default, an argument wins', () => {
    rounds('lv8', [70, 70, 70, 70]);
    const run = (env: Record<string, string>, extra: string[] = []) => cli(['next', ...at('lv8'), '--level', '80', '--rubric', R100_FILE, ...extra], env).stdout.split('\n')[0] ?? '';
    assert.match(run({ ALFRED_CODE_SCORING_END: 'level' }), /^ask-continue /, 'the env end, stall 3');
    assert.match(run({ ALFRED_CODE_SCORING_END: 'level', ALFRED_CODE_SCORING_STALL: '5' }), /^revise$/, 'the env stall');
    assert.match(run({ ALFRED_CODE_SCORING_END: 'level', ALFRED_CODE_SCORING_STALL: 'x' }), /^ask-continue /, 'a garbage stall reads 3');
    assert.match(run({ ALFRED_CODE_SCORING_END: 'level', ALFRED_CODE_SCORING_STALL: '5' }, ['--stall', '2']), /^ask-continue /, 'the argument wins');
    assert.match(run({ ALFRED_CODE_SCORING_END: 'sideways' }), /^(ask-continue|withhold-final)/, 'a garbage end reads rounds: the run cap of 3 stops it');
    assert.match(run({ ALFRED_CODE_SCORING_END: 'level' }, ['--end', 'rounds']), /^ask-continue /);
});
test('level: inline-plan stays one run under --end level', () => {
    graded('lv9', { total: 60, output: 'inline-plan' });
    assert.match(next('lv9', END)[0] ?? '', /^ask-continue /);
    assert.strictEqual(cli(['start', ...at('lv9'), '--output', 'inline-plan', ...END]).status, 2);
});
test('level: a stall in attempt 2 withholds, as the continue logic does today', () => {
    rounds('lv10', [70, 70, 70, 70]);
    assert.match(next('lv10', END)[0] ?? '', /^ask-continue /);
    fs.writeFileSync(`${log('lv10').replace('rounds.log', 'answers.md')}`, 'x\n');
    rounds('lv10', [70, 70, 70, 70]);
    assert.match(next('lv10', END)[0] ?? '', /^withhold-final /);
});

// R4: --auto at a stop - the recommendation is accept, a BLOCKER or a SELF best included, with the fix pass named
test('--auto at a stop recommends accept with a BLOCKER, and names every finding of the best round to fix', () => {
    for (const total of [50, 52, 53]) graded('au1', { total, blocker: true, ceiling: 70, material: 'Rollback unnamed', findings: [finding('MINOR', 'N1', 'Heading style')] });
    const out = next('au1', ['--auto']);
    assert.match(out[0] ?? '', /^ask-continue \w{8} recommend accept$/);
    assert.ok(out.includes('Fix before release: BLOCKER Drops rows; MATERIAL Rollback unnamed; MINOR Heading style'), out.join('\n'));
    assert.strictEqual(decide('au1', 'accept').status, 0);
    assert.match(next('au1', ['--auto'])[1] ?? '', /accepted below the level/);
});
test('--auto at a stop recommends accept for a SELF best, and the release names SELF', () => {
    const s = start('au2'); fs.writeFileSync(s['score-file'], selfCard(100));
    const out = next('au2', ['--auto']);
    assert.strictEqual(out[0], `ask-continue ${s.id} recommend accept`);
    assert.strictEqual(decide('au2', 'accept').status, 0);
    assert.match(next('au2', ['--auto'])[1] ?? '', /accepted below the level - 1 run\(s\) - SELF - designer-plan/);
});
test('--auto in attempt 2 recommends accept with a BLOCKER, where it said keep', () => {
    for (const total of [50, 52, 53]) graded('au3', { total, blocker: true, ceiling: 70 });
    next('au3', ['--auto']);
    fs.writeFileSync(log('au3').replace('rounds.log', 'answers.md'), 'x\n');
    for (const total of [50, 52, 53]) graded('au3', { total, blocker: true, ceiling: 70 });
    assert.match(next('au3', ['--auto'])[0] ?? '', /^withhold-final \w{8} recommend accept$/);
});
test('without --auto the recommendations and the lines stay as they were', () => {
    for (const total of [50, 52, 53]) graded('au4', { total, blocker: true });
    const out = next('au4');
    assert.match(out[0] ?? '', /recommend revise$/);
    assert.ok(!out.some((l) => l.startsWith('Fix before release')));
});

// R1: no offer-fix any more; a pass names what to fix before it goes out
test('a pass names the open MATERIAL and MINOR as Fix before release; a 95 with a MINOR does too; offer-fix is never printed', () => {
    const id = graded('fp1', { total: 88, material: 'Rollback unnamed' });
    assert.deepStrictEqual(next('fp1'), [`release ${id}`, 'Scored: 88/100 (level 80) - 1 run(s) - independent - designer-plan', 'Open: Rollback unnamed', 'Fix before release: MATERIAL Rollback unnamed']);
    assert.ok(!fs.readFileSync(log('fp1'), 'utf8').includes('offer-fix') && !fs.readFileSync(log('fp1'), 'utf8').includes('fixing'));
    const top = graded('fp2', { total: 95, findings: [finding('MINOR', 'N1', 'Heading style')] });
    assert.deepStrictEqual(next('fp2'), [`release ${top}`, 'Scored: 95/100 (level 80) - 1 run(s) - independent - designer-plan', 'Fix before release: MINOR Heading style']);
    const both = graded('fp3', { total: 90, material: 'Rollback unnamed', findings: [finding('MINOR', 'N1', 'Heading style')] });
    assert.strictEqual(next('fp3', ['--auto']).join('|'), [`release ${both}`, 'Scored: 90/100 (level 80) - 1 run(s) - independent - designer-plan', 'Open: Rollback unnamed', 'Fix before release: MATERIAL Rollback unnamed; MINOR Heading style'].join('|'));
    const clean = graded('fp4', { total: 95 });
    assert.deepStrictEqual(next('fp4'), [`release ${clean}`, 'Scored: 95/100 (level 80) - 1 run(s) - independent - designer-plan']);
    const inline = graded('fp5', { total: 88, material: 'Rollback unnamed', output: 'inline-plan' });
    assert.strictEqual(next('fp5')[0], `release ${inline}`);
});
test('a round below the level never names Fix before release on a revise; a log that holds a fixing line still reads it', () => {
    graded('fp6', { total: 60 });
    assert.deepStrictEqual(next('fp6'), ['revise']);
    const id = graded('fp7', { total: 88, material: 'Rollback unnamed' });
    fs.appendFileSync(log('fp7'), `asked ${id} offer-fix\nfixing ${id}\n`);
    assert.deepStrictEqual(next('fp7'), [`fix ${id}`, 'Fixable: Rollback unnamed']);
    assert.strictEqual(decide('fp7', 'fix').status, 2, 'nothing is asked while fixing');
});

// T2 I2: `level` has no run cap, so an unanswered stop is the only thing that holds the next grader seat
const lvStart = (slug: string) => cli(['start', ...at(slug), '--output', 'designer-plan', ...END]);
test('level: start is refused while a stop is unanswered, and opens again after decide, after answers.md, never past a withhold-final', () => {
    rounds('lv11', [70, 70]);
    assert.match(next('lv11', [...END, '--stall', '1'])[0] ?? '', /^ask-continue /);
    const refused = lvStart('lv11');
    assert.strictEqual(refused.status, 2);
    assert.match(refused.stderr, /unanswered ask-continue in attempt 1 - run next and put its ask; a new run starts only after decide, or answers\.md/);
    assert.strictEqual(decide('lv11', 'revise').status, 0);
    assert.strictEqual(lvStart('lv11').status, 0, 'after decide revise');
    // answers.md opens attempt 2: the stop's mark stays the newest line, start is allowed
    rounds('lv12', [70, 70]);
    assert.match(next('lv12', [...END, '--stall', '1'])[0] ?? '', /^ask-continue /);
    fs.writeFileSync(log('lv12').replace('rounds.log', 'answers.md'), 'x\n');
    assert.strictEqual(lvStart('lv12').status, 0, 'answers.md opens attempt 2');
    // a withhold-final in attempt 2 holds start again, answers.md or not
    rounds('lv12', [70, 70, 70]);
    assert.match(next('lv12', [...END, '--stall', '1'])[0] ?? '', /^withhold-final /);
    assert.strictEqual(lvStart('lv12').status, 2);
});

// W5.1: in `level` mode a score above the level is no progress. A stall counts a round under the level or one with a BLOCKER
// or MATERIAL open; fewer open MATERIALs or a cleared BLOCKER moves it, a higher score only while the best is under the level.
const LV90 = [...END, '--level', '90'];
test('level: 90, 95, 100 with a MATERIAL open each round stalls after 2 rounds, never revises', () => {
    graded('sp1', { total: 90, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('sp1', [...LV90, '--stall', '2']), ['revise']);
    graded('sp1', { total: 95, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('sp1', [...LV90, '--stall', '2']), ['revise'], 'one round with no progress');
    graded('sp1', { total: 100, material: 'Rollback unnamed', startExtra: END });
    const out = next('sp1', [...LV90, '--stall', '2']);
    assert.match(out[0] ?? '', /^ask-continue \w{8} recommend accept$/, out.join('\n'));
    assert.ok(out.includes('Ceiling: 100/100 (level 90) - made no progress for 2 rounds'), out.join('\n'));
    assert.ok(out.includes('Findings: 0 BLOCKER, 1 MATERIAL'), out.join('\n'));
});
test('level: 80 and 85 revise and a 92 with nothing open releases', () => {
    for (const total of [80, 85]) {
        graded('sp2', { total, startExtra: END });
        assert.deepStrictEqual(next('sp2', [...LV90, '--stall', '1']), ['revise'], `after ${total}`);
    }
    const pass = graded('sp2', { total: 92, startExtra: END });
    assert.deepStrictEqual(next('sp2', [...LV90, '--stall', '1']).slice(0, 2), [`release ${pass}`, 'Scored: 92/100 (level 90) - 3 run(s) - independent - designer-plan']);
});
test('level: a rise under the level is progress, a rise over it is not', () => {
    graded('sp3', { total: 70, material: 'Rollback unnamed', startExtra: END });
    graded('sp3', { total: 80, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('sp3', [...LV90, '--stall', '1']), ['revise'], '70 to 80 at level 90');
    graded('sp3', { total: 91, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('sp3', [...LV90, '--stall', '1']), ['revise'], '80 to 91 crosses the level');
    graded('sp3', { total: 93, material: 'Rollback unnamed', startExtra: END });
    assert.match(next('sp3', [...LV90, '--stall', '1'])[0] ?? '', /^ask-continue /, '91 to 93 over the level');
});
test('level: fewer open MATERIALs over the level is progress; as many is not', () => {
    graded('sp4', { total: 92, material: 'Rollback unnamed', findings: [finding('MATERIAL', 'M2', 'Owner unnamed')], startExtra: END });
    graded('sp4', { total: 93, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('sp4', [...LV90, '--stall', '1']), ['revise'], 'two MATERIALs down to one');
    graded('sp4', { total: 94, material: 'Rollback unnamed', startExtra: END });
    assert.match(next('sp4', [...LV90, '--stall', '1'])[0] ?? '', /^ask-continue /, 'one stays one');
});
test('level: a cleared BLOCKER is progress on a flat score', () => {
    graded('sp5', { total: 50, blocker: true, material: 'Rollback unnamed', startExtra: END });
    graded('sp5', { total: 50, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('sp5', [...END, '--stall', '1']), ['revise'], 'the BLOCKER is gone');
    graded('sp5', { total: 50, material: 'Rollback unnamed', startExtra: END });
    assert.match(next('sp5', [...END, '--stall', '1'])[0] ?? '', /^ask-continue /, 'nothing cleared');
});
test('level: a round under the level with nothing open and a ceiling under the level adds to the stall, whatever it scored', () => {
    graded('sp6', { total: 70, ceiling: 75, startExtra: END });
    assert.deepStrictEqual(next('sp6', [...END, '--stall', '2']), ['revise'], 'one round');
    graded('sp6', { total: 74, ceiling: 75, startExtra: END });
    const out = next('sp6', [...END, '--stall', '2']);
    assert.match(out[0] ?? '', /^ask-continue /, out.join('\n'));
    graded('sp6b', { total: 70, ceiling: 85, startExtra: END });
    graded('sp6b', { total: 74, ceiling: 85, startExtra: END });
    assert.deepStrictEqual(next('sp6b', [...END, '--stall', '2']), ['revise'], 'a ceiling over the level still climbs');
});
// Rounds mode meets `flatRun` only through the floor: the same progress rule bounds its revise, and its stop text stays as it was.
test('floor in rounds mode: a cleared BLOCKER on a flat score still revises, a flat score with nothing cleared keeps', () => {
    const args = ['--floor', '--stall', '1'];
    graded('sp7', { total: 50, blocker: true, material: 'Rollback unnamed' });
    graded('sp7', { total: 50, material: 'Rollback unnamed' });
    const moved = next('sp7', args);
    assert.match(moved[0] ?? '', /^ask-continue \w{8} recommend revise$/, moved.join('\n'));
    assert.ok(moved.includes('Ceiling: 100/100 (level 80) - the last revision rose by under 5'), 'the rounds-mode stop text is unchanged');
    graded('sp7b', { total: 50, material: 'Rollback unnamed' });
    graded('sp7b', { total: 50, material: 'Rollback unnamed' });
    assert.match(next('sp7b', args)[0] ?? '', /^ask-continue \w{8} recommend keep$/, 'nothing cleared');
    for (const total of [60, 70]) graded('sp7c', { total });
    assert.deepStrictEqual(next('sp7c'), ['revise'], 'rounds mode without the floor is as it was');
});
// The floor bounds `revise` with the same run, so a score above the level ends it too.
test('floor in level mode: scores above the level with a MATERIAL open still end, and keep rather than revise forever', () => {
    const args = [...LV90, '--floor', '--auto', '--stall', '2'];
    graded('sp8', { total: 90, material: 'Rollback unnamed', startExtra: END });
    graded('sp8', { total: 95, material: 'Rollback unnamed', startExtra: END });
    assert.deepStrictEqual(next('sp8', args), ['revise'], 'one flat round');
    graded('sp8', { total: 100, material: 'Rollback unnamed', startExtra: END });
    const out = next('sp8', args);
    assert.match(out[0] ?? '', /^ask-continue \w{8} recommend keep$/, out.join('\n'));
    assert.ok(!out.some((l) => /recommend accept/.test(l)), out.join('\n'));
});
