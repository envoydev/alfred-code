// habits-scoring-card-json.test.mts - the scoring.json a release writes in a plan folder, and inputs.md.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { examples, keyLines, shapeOf } from './plan-contract-fixture.mts';
import { BASE_ENV, PLAN_DIR, R100_FILE, REPO, ROOT, at, card100, cli, decide, dir, doc, graded, kv, log, next, selfCard, start } from './habits-scoring-card-fixture.mts';

const planTarget = (id: string) => `.alfred/docs/work/plans/${id}/${id}.md`;
const scoringFile = (id: string) => path.join(PLAN_DIR, id, 'scoring.json');
interface ScoringFinding { severity: string; title: string; disposition: string; needs: string[] }
interface ScoringRound { round: number; at: string; total: number; severities: Record<string, number>; id: string; attempt: number; self: boolean; accepted: boolean; rubric: string; level: number; findings: ScoringFinding[] }
interface ScoringDoc { schema: number; scale: number; released: number | null; output: string; releasedBefore: number | null; status: string; rounds: [ScoringRound, ...ScoringRound[]] }
const scoring = (id: string): ScoringDoc => JSON.parse(fs.readFileSync(scoringFile(id), 'utf8'));
const finding = (severity: string, id: string, title: string, tail = '') => `- [${severity}] ${id} ${title}. Failure: f Trigger: t Cost: c Evidence: e Fix: x${tail}`;

test('scoring.json: a first release makes the plan folder and writes every round - released the best, not the last, each at from its score file', () =>
{
    const target = planTarget('pf-a');
    const first = graded('pf-a', { total: 85, target, at: '2026-11-13T09:31:20Z',
        findings: [finding('MATERIAL', 'M1', 'Rollback owner unnamed', ' [needs: the rollback owner]'), finding('MATERIAL', 'M2', 'No test for the empty export', ' [closable]')] });
    fs.appendFileSync(log('pf-a'), `asked ${first} offer-fix\n`);                                  // an in-flight slug an older run left on the offer
    assert.strictEqual(decide('pf-a', 'fix').status, 0);
    assert.strictEqual(next('pf-a')[0], `fix ${first}`);
    assert.ok(!fs.existsSync(path.join(PLAN_DIR, 'pf-a')), 'no folder while a first grading runs (D11)');
    const second = graded('pf-a', { total: 82, target, at: '2026-11-13T09:40:59Z',
        findings: [finding('MATERIAL', 'M1', 'Streaming limit unstated'), finding('MATERIAL', 'M2', 'No test for the empty export', ' [closable]')] });
    const out = next('pf-a');
    assert.deepStrictEqual([out[0], out.filter((l) => l.startsWith('!!'))], [`release ${first}`, []]);
    const doc = scoring('pf-a');
    assert.strictEqual(fs.readFileSync(scoringFile('pf-a'), 'utf8'), `${JSON.stringify(doc, null, 2)}\n`, 'two-space JSON, one final newline');
    assert.deepStrictEqual(shapeOf(doc), shapeOf(examples().scoring), 'the contract\'s keys, their order and their types');
    assert.deepStrictEqual([Object.keys(doc), Object.keys(doc.rounds[0])], [keyLines().scoring, keyLines().round]);
    const round = (n: number, at: string, total: number, id: string) => ({ round: n, at, total, severities: { BLOCKER: 0, MATERIAL: 2, MINOR: 0 }, id, attempt: 1, self: false, accepted: false, rubric: 'rubric-r100.md', level: 80 });
    assert.deepStrictEqual({ ...doc, rounds: doc.rounds.map(({ findings, ...r }) => r) }, { schema: 1, scale: 100, released: 1, output: 'designer-plan', releasedBefore: null, status: 'released',
        rounds: [round(1, '2026-11-13T09:31Z', 85, first), round(2, '2026-11-13T09:40Z', 82, second)] });
    assert.deepStrictEqual(doc.rounds[0].findings[0], { severity: 'MATERIAL', title: 'Rollback owner unnamed', disposition: 'needs-human', needs: ['the rollback owner'] });
    assert.deepStrictEqual(fs.readdirSync(path.join(PLAN_DIR, 'pf-a')), ['scoring.json'], 'no temp file, and no Markdown of the script\'s');
    const mtime = fs.statSync(scoringFile('pf-a')).mtimeMs;
    next('pf-a');
    assert.strictEqual(fs.statSync(scoringFile('pf-a')).mtimeMs, mtime, 'a closed run is never written again');
});

test('scoring.json: the four dispositions, needs-human over closable; severities leave the discarded out and count a title once', () =>
{
    const target = planTarget('pf-b');
    const id = graded('pf-b', { total: 95, target, findings: [finding('MATERIAL', 'M1', 'Owner unnamed', ' [closable] [needs: the owner]'), finding('MATERIAL', 'M2', 'Empty export untested', ' [closable]'),
        finding('MATERIAL', 'M3', 'Limit unstated'), '- [MINOR] N1 Heading order. Failure: f Trigger: t Evidence: e Fix: x', finding('MINOR', 'N2', 'Typo in the header')] });
    graded('pf-b', { total: 95, target, regradeOf: id, findings: [finding('MATERIAL', 'M1', 'Empty export untested'), finding('MATERIAL', 'M2', 'Seen by the second grade only')] });
    assert.strictEqual(next('pf-b')[0], `release ${id}`);
    const [round] = scoring('pf-b').rounds;
    assert.deepStrictEqual(round.findings, [
        { severity: 'MATERIAL', title: 'Owner unnamed', disposition: 'needs-human', needs: ['the owner'] },
        { severity: 'MATERIAL', title: 'Empty export untested', disposition: 'closable', needs: [] },
        { severity: 'MATERIAL', title: 'Limit unstated', disposition: 'open', needs: [] },
        { severity: 'MINOR', title: 'Heading order', disposition: 'discarded', needs: [] },
        { severity: 'MINOR', title: 'Typo in the header', disposition: 'open', needs: [] },
        { severity: 'MATERIAL', title: 'Seen by the second grade only', disposition: 'open', needs: [] }]);
    assert.deepStrictEqual([round.severities, round.total, round.id], [{ BLOCKER: 0, MATERIAL: 4, MINOR: 1 }, 95, id]);
});

test('scoring.json: a re-grade appends and never rewrites an earlier run; released waits in releasedBefore; a final puts it back; a release names the new round', () =>
{
    const target = planTarget('pf-c');
    graded('pf-c1', { total: 90, target });
    assert.match(next('pf-c1')[0] ?? '', /^release /);
    const one = scoring('pf-c').rounds[0];
    graded('pf-c2', { total: 60, ceiling: 78, target });                  // the folder exists: every next and decide writes
    assert.match(next('pf-c2')[0] ?? '', /^ask-continue /);
    next('pf-c2');                                                        // a second write of the run in flight
    let doc = scoring('pf-c');
    assert.deepStrictEqual([doc.released, doc.releasedBefore, doc.status, doc.rounds.map((r) => r.round), doc.rounds[0]], [null, 1, 'grading', [1, 2], one]);
    assert.strictEqual(decide('pf-c2', 'keep').status, 0);
    doc = scoring('pf-c');
    assert.deepStrictEqual([doc.released, doc.releasedBefore, doc.status, doc.rounds.length], [1, null, 'released', 2], 'the plan on disk is still the first draft');
    graded('pf-c3', { total: 92, target });
    assert.match(next('pf-c3')[0] ?? '', /^release /);
    doc = scoring('pf-c');
    assert.deepStrictEqual([doc.released, doc.releasedBefore, doc.status, doc.rounds.map((r) => [r.round, r.total]), doc.rounds[0]], [3, null, 'released', [[1, 90], [2, 60], [3, 92]], one]);
});

// The round's value and findings come from the grades that count, so its history time does too: the first independent grade's
// file, else the first SELF grade's when the round holds no independent one.
test('scoring.json: a mixed round takes its time from the independent grade, not an earlier SELF one; a SELF-only round keeps the SELF time', () =>
{
    const target = planTarget('pf-m');
    const self = start('pf-m', ['--target', target]);
    fs.writeFileSync(self['score-file'], selfCard(60));
    fs.utimesSync(self['score-file'], new Date('2026-11-13T09:31:20Z'), new Date('2026-11-13T09:31:20Z'));
    graded('pf-m', { total: 95, target, regradeOf: self.id, at: '2026-11-13T09:40:59Z' });
    assert.match(next('pf-m')[0] ?? '', /^release /);
    const [mixedRound] = scoring('pf-m').rounds;
    assert.deepStrictEqual([mixedRound.id, mixedRound.total, mixedRound.at], [self.id, 95, '2026-11-13T09:40Z']);

    const only = start('pf-s', ['--target', planTarget('pf-s')]);
    fs.writeFileSync(only['score-file'], selfCard(60));
    fs.utimesSync(only['score-file'], new Date('2026-11-13T09:31:20Z'), new Date('2026-11-13T09:31:20Z'));
    fs.mkdirSync(path.join(PLAN_DIR, 'pf-s'));
    next('pf-s');
    const [selfRound] = scoring('pf-s').rounds;
    assert.deepStrictEqual([selfRound.self, selfRound.at], [true, '2026-11-13T09:31Z']);
});

test('scoring.json: a first grading that ends withheld leaves no folder; with a folder it leaves withheld; accepted below the level is marked', () =>
{
    graded('pf-d1', { total: 60, ceiling: 78, target: planTarget('pf-d') });
    next('pf-d1');
    assert.strictEqual(decide('pf-d1', 'keep').status, 0);
    assert.ok(!fs.existsSync(path.join(PLAN_DIR, 'pf-d')));
    graded('pf-d2', { total: 60, ceiling: 78, target: planTarget('pf-d') });
    next('pf-d2');
    assert.match(decide('pf-d2', 'accept').stdout, /^released [0-9a-f]+ accepted below the level\n$/);
    let doc = scoring('pf-d');
    assert.deepStrictEqual([doc.released, doc.status, doc.rounds.length, doc.rounds[0].accepted], [1, 'accepted', 1, true]);
    fs.mkdirSync(path.join(PLAN_DIR, 'pf-e'));                            // a plan written by hand, graded for the first time
    graded('pf-e', { total: 60, ceiling: 78, target: planTarget('pf-e') });
    next('pf-e');
    assert.deepStrictEqual([scoring('pf-e').released, scoring('pf-e').releasedBefore, scoring('pf-e').status], [null, null, 'grading']);
    decide('pf-e', 'keep');
    doc = scoring('pf-e');
    assert.deepStrictEqual([doc.released, doc.releasedBefore, doc.status, doc.rounds.length], [null, null, 'withheld', 1]);
});

test('scoring.json: a flat target and another output write nothing; a folder-shape target beside a flat <id>.md says so, makes no folder and releases as before', () =>
{
    fs.writeFileSync(path.join(PLAN_DIR, 'pf-f.md'), '# flat\n');
    const id = graded('pf-f', { total: 90, target: planTarget('pf-f') });
    const r = cli(['next', ...at('pf-f'), '--level', '80', '--rounds', '3', '--rubric', R100_FILE]);
    assert.deepStrictEqual([r.status, r.stdout.split('\n')[0]], [0, `release ${id}`]);
    assert.ok(r.stdout.endsWith('\n!! scoring.json not written: a flat pf-f.md holds this id\n'), r.stdout);
    assert.ok(!fs.existsSync(path.join(PLAN_DIR, 'pf-f')));
    const before = fs.readdirSync(PLAN_DIR).sort();
    graded('pf-g', { total: 90, target: '.alfred/docs/work/plans/pf-g.md' });
    graded('pf-h', { total: 90, target: planTarget('pf-h'), output: 'inline-plan' });
    for (const slug of ['pf-g', 'pf-h']) { const lines = next(slug); assert.deepStrictEqual([/^release /.test(lines[0] ?? ''), lines.filter((l) => l.startsWith('!!'))], [true, []], slug); }
    assert.deepStrictEqual(fs.readdirSync(PLAN_DIR).sort(), before);
});

test('scoring.json: an unreadable file and a missing engine each leave the release as it was', () =>
{
    fs.mkdirSync(path.join(PLAN_DIR, 'pf-i'));
    fs.writeFileSync(scoringFile('pf-i'), '{');
    const id = graded('pf-i', { total: 90, target: planTarget('pf-i') });
    const r = cli(['next', ...at('pf-i'), '--level', '80', '--rounds', '3', '--rubric', R100_FILE]);
    assert.deepStrictEqual([r.status, r.stdout.split('\n')[0], fs.readFileSync(scoringFile('pf-i'), 'utf8')], [0, `release ${id}`, '{']);
    assert.ok(r.stdout.endsWith('\n!! scoring.json not written: the file on disk is not a schema 1 score file\n'), r.stdout);
    // a copy of the skill with layout.mts beside it and no plan-status.js anywhere it looks
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-lone-'));
    test.after(() => fs.rmSync(lone, { recursive: true, force: true }));
    fs.cpSync(path.join(REPO, 'stack', 'skills', 'mode-output-scoring'), path.join(lone, 'skills', 'mode-output-scoring'), { recursive: true });
    fs.mkdirSync(path.join(lone, 'hooks'));
    for (const f of ['layout.mts', 'workspace-file.mts', ...fs.readdirSync(path.join(REPO, 'stack', 'hooks')).filter((name) => /^(layout|workspace-file)-.+\.mts$/.test(name))]) fs.copyFileSync(path.join(REPO, 'stack', 'hooks', f), path.join(lone, 'hooks', f));
    const run = (args: string[]) => spawnSync(process.execPath, [path.join(lone, 'skills', 'mode-output-scoring', 'scripts', 'scorecard.js'), ...args], { cwd: ROOT, env: BASE_ENV, encoding: 'utf8' });
    const s = kv(run(['start', ...at('pf-j'), '--output', 'designer-plan', '--target', planTarget('pf-j')]));
    fs.writeFileSync(s['score-file'], card100(90));
    const n = run(['next', ...at('pf-j'), '--level', '80', '--rounds', '3', '--rubric', R100_FILE]);
    assert.deepStrictEqual([n.status, n.stdout.split('\n')[0]], [0, `release ${s.id}`]);
    assert.ok(n.stdout.endsWith('\n!! scoring.json not written: the plan-status engine was not found\n'), n.stdout);
    assert.ok(!fs.existsSync(path.join(PLAN_DIR, 'pf-j')));
});

test('inputs.md names no JSON of the plan folder', () =>
{
    fs.mkdirSync(path.join(PLAN_DIR, 'pf-a'), { recursive: true });
    fs.writeFileSync(path.join(PLAN_DIR, 'pf-a', 'pf-a.md'), '# A - plan\n');
    fs.writeFileSync(path.join(PLAN_DIR, 'pf-a', 'status.json'), '{}');
    start('pf-k', ['--target', planTarget('pf-a')], 'inline-plan');      // the one output whose inputs name the target
    const inputs = fs.readFileSync(path.join(dir('pf-k'), 'inputs.md'), 'utf8');
    assert.ok(inputs.includes('pf-a/pf-a.md') && !/status\.json|scoring\.json/.test(inputs), inputs);
});
