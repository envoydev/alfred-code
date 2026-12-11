// habits-scoring-card-start.test.mts - the scorecard's start verb: ids, inputs, slugs, session folders, and the first next and decide
// answers.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BASE_ENV, REPO, ROOT, answers, at, card100, cli, decide, dir, doc, graded, kv, log, next, read, start } from './habits-scoring-card-fixture.mts';

// a score-file path names a file `start` never writes (the hand-back hook creates it with wx, R15), so its folder is resolved
// native: the CLI and git name a Windows 8.3 temp dir in its long form, which the JS realpath would leave short
const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync.native(p) : path.join(fs.realpathSync.native(path.dirname(p)), path.basename(p)));
const gitRepo = () => { const d = fs.mkdtempSync(path.join(ROOT, 'repo-')); spawnSync('git', ['init', '-q'], { cwd: d }); return d; };

test('start: ids, the header lines, attempt 2 after answers.md, regrade and retry reuse the draft', () => {
    const a = start('s0', ['--target', '.alfred/docs/work/plans/p.md']);
    assert.match(a.id, /^[0-9a-f]{8}$/); assert.deepStrictEqual([a.attempt, a.round], ['1', '0']);
    assert.match(fs.readFileSync(log('s0'), 'utf8'), /^output: designer-plan\ntarget: \.alfred\/docs\/work\/plans\/p\.md\n1 0 [0-9a-f]{8}\n/);
    const g = start('s0', ['--regrade-of', a.id]);
    assert.deepStrictEqual([g.draft, g.round], [a.draft, '0']); assert.notStrictEqual(g.id, a.id);
    assert.strictEqual(start('s0', ['--retry-of', a.id]).draft, a.draft);
    assert.match(fs.readFileSync(log('s0'), 'utf8'), new RegExp(`^1 0 ${g.id} regrade-of ${a.id}$`, 'm'));
    assert.strictEqual(start('s0', ['--rounds', '4']).round, '1');                         // three grade lines used the cap of 3 (sc-6)
    fs.writeFileSync(a.task, 'the request\n'); fs.writeFileSync(answers('s0'), 'x\n');
    const b = start('s0'); assert.deepStrictEqual([b.attempt, b.round], ['2', '0']); start('s0');
    assert.strictEqual(fs.readFileSync(a.task, 'utf8'), 'the request\n\n## Answers (attempt 2)\n\nx\n');   // appended once (R27)
});
test('start: inputs.md lists the row\'s docs that exist, a folder, the target and none present (AC27, R26)', () => {
    doc('architecture/ARCHITECTURE.md'); doc('quality/CODE-ASSESSMENT.md'); doc('work/diagnoses/x.md');
    const r = start('n1', [], 'root-cause');
    assert.deepStrictEqual(fs.readFileSync(r.inputs, 'utf8').trim().split('\n'),
        ['.alfred/docs/architecture/ARCHITECTURE.md', '.alfred/docs/quality/CODE-ASSESSMENT.md', '.alfred/docs/work/diagnoses/']);
    assert.strictEqual(fs.readFileSync(start('n2', [], 'ticket').inputs, 'utf8').trim(), 'none present');
    doc('work/plans/q.md');
    assert.strictEqual(fs.readFileSync(start('n3', ['--target', '.alfred/docs/work/plans/q.md'], 'inline-plan').inputs, 'utf8').trim(), '.alfred/docs/work/plans/q.md');
    assert.match(fs.readFileSync(start('n4', [], 'upgrade-plan').inputs, 'utf8'), /task-version-upgrade\/references\/upgrade-playbooks\.md$/m);
});
// The project split and the map's move (spec 2026-10-29 sections 2-3): the root-cause grader is handed the run book
// layout.runBookKey names - RUN-AND-DEBUG-AWARENESS.md, or PROJECT-AWARENESS.md in an install not yet updated - and the
// map at its new home beside the old.
test('start: the root-cause inputs take the run book by its new name, the old one only while it is alone', () => {
    const root = fs.mkdtempSync(path.join(ROOT, 'runbook-'));
    const put = (rel: string) => { const f = path.join(root, '.alfred', 'docs', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x\n'); };
    const inputs = (slug: string) => fs.readFileSync(kv(cli(['start', '--root', root, '--session', 'S', '--slug', slug, '--output', 'root-cause'], {}, root)).inputs, 'utf8').trim().split('\n');
    put('awareness/PROJECT-AWARENESS.md');
    assert.deepStrictEqual(inputs('rb1'), ['.alfred/docs/awareness/PROJECT-AWARENESS.md'], 'an install not yet updated');
    put('awareness/RUN-AND-DEBUG-AWARENESS.md'); put('awareness/ARCHITECTURE-AWARENESS.md');
    assert.deepStrictEqual(inputs('rb2'), ['.alfred/docs/awareness/ARCHITECTURE-AWARENESS.md', '.alfred/docs/awareness/RUN-AND-DEBUG-AWARENESS.md'],
        'the new name wins over a hand copy left at the old one; the moved map is handed');
});
test('start: a scoring run from a store copy finds a skill input in the project\'s .claude/skills', () => {
    const root = fs.mkdtempSync(path.join(ROOT, 'store-'));
    const own = path.join(root, '.alfred', 'stack', 'skills', 'mode-output-scoring');
    fs.cpSync(path.join(REPO, 'stack', 'skills', 'mode-output-scoring'), own, { recursive: true });
    fs.cpSync(path.join(REPO, 'stack', 'hooks'), path.join(root, '.claude', 'hooks'), { recursive: true });
    const book = path.join(root, '.claude', 'skills', 'task-version-upgrade', 'references', 'upgrade-playbooks.md');
    fs.mkdirSync(path.dirname(book), { recursive: true }); fs.writeFileSync(book, 'x\n');
    const r = spawnSync(process.execPath, [path.join(own, 'scripts', 'scorecard.js'), 'start', '--root', root, '--session', 'S', '--slug', 'st1', '--output', 'upgrade-plan'], { cwd: root, env: { ...BASE_ENV, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(kv(r).inputs, 'utf8').trim(), '.claude/skills/task-version-upgrade/references/upgrade-playbooks.md');
});
test('start: one slug, one output; a released or final slug takes no new start (R30, Review Focus)', () => {
    start('o1');
    assert.strictEqual(cli(['start', ...at('o1'), '--output', 'ticket']).status, 2);
    const a = start('o2'); fs.appendFileSync(log('o2'), `released ${a.id}\n`);
    const f = start('o3'); fs.appendFileSync(log('o3'), `final ${f.id}\n`);
    for (const slug of ['o2', 'o3']) {
        const before = fs.readFileSync(log(slug), 'utf8');
        assert.strictEqual(cli(['start', ...at(slug), '--output', 'designer-plan']).status, 2, slug);
        assert.strictEqual(fs.readFileSync(log(slug), 'utf8'), before);
    }
});
test('start: a slug of 41 to 64 characters starts, and 65 still exits 2 (triage A 14: plan slugs run past 40)', () => {
    const long = 'a'.repeat(41); const edge = 'b'.repeat(64);
    for (const slug of [long, edge]) assert.strictEqual(cli(['start', ...at(slug), '--output', 'designer-plan']).status, 0, slug);
    const over = cli(['start', ...at('c'.repeat(65)), '--output', 'designer-plan']);
    assert.strictEqual(over.status, 2); assert.match(over.stderr, /\{1,64\}/);
    assert.match(read('stack/skills/mode-output-scoring/SKILL.md'), /at most 64 characters/);
});
test('start: from a subfolder cwd the folder lands under the project root, as the seal expects', () => {
    const sub = path.join(ROOT, 'src', 'deep'); fs.mkdirSync(sub, { recursive: true });
    const s = kv(cli(['start', '--session', 'S', '--slug', 's5', '--output', 'designer-plan'], { CLAUDE_PROJECT_DIR: ROOT }, sub));
    assert.strictEqual(real(path.dirname(s['score-file'])), real(path.join(ROOT, '.alfred', 'state', 'sessions', 'scoring', 'S', 's5')));
});
test('start: --root wins over a git top that differs from it; a literal ${CLAUDE_PROJECT_DIR} --root is ignored', () => {
    const repo = gitRepo(); const args = (r: string) => ['start', '--root', r, '--session', 'S', '--slug', 's7', '--output', 'designer-plan'];
    assert.ok(real(kv(cli(args(ROOT), { CLAUDE_PROJECT_DIR: '' }, repo))['score-file']).startsWith(real(ROOT) + path.sep));
    assert.ok(real(kv(cli(args('${CLAUDE_PROJECT_DIR}'), { CLAUDE_PROJECT_DIR: '' }, repo))['score-file']).startsWith(real(repo) + path.sep));
});
test('start: a literal ${CLAUDE_SESSION_ID} reads CLAUDE_CODE_SESSION_ID; with neither it exits 4 and makes no folder (R29)', () => {
    const s = kv(cli(['start', '--root', ROOT, '--session', '${CLAUDE_SESSION_ID}', '--slug', 's8', '--output', 'designer-plan'], { CLAUDE_CODE_SESSION_ID: 'from-env' }));
    assert.strictEqual(path.basename(path.dirname(path.dirname(s['score-file']))), 'from-env');
    const r = cli(['start', '--session', '${CLAUDE_SESSION_ID}', '--slug', 'x', '--output', 'designer-plan'], { CLAUDE_CODE_SESSION_ID: '' });
    assert.strictEqual(r.status, 4); assert.match(r.stdout + r.stderr, /--session self/);
    assert.ok(!fs.existsSync(path.join(ROOT, '.alfred', 'state', 'sessions', 'scoring', '${CLAUDE_SESSION_ID}')));
});
test('start: --session self allocates its own self-<hex> folder per call; a separator in a session id stays inside (R31)', () => {
    const args = (sid: string) => ['start', '--root', ROOT, '--session', sid, '--slug', 's9', '--output', 'designer-plan'];
    const a = kv(cli(args('self'))); const b = kv(cli(args('self')));
    assert.match(a.session, /^self-[0-9a-f]{8}$/); assert.notStrictEqual(a.session, b.session);
    assert.strictEqual(path.dirname(kv(cli(args(a.session)))['score-file']), path.dirname(a['score-file']));
    const odd = kv(cli(args('../../x')));
    assert.ok(real(odd['score-file']).startsWith(real(path.join(ROOT, '.alfred', 'state', 'sessions', 'scoring')) + path.sep));
});

test('start: inline-plan prints the kind line; a designer-plan start prints none', () => {
    assert.strictEqual(start('kind1', [], 'inline-plan').kind, "inline-plan is the execution strategy's plan for work this session builds now - a request to write a plan is designer-plan, its plan file under <docs-path>/work/plans/");
    assert.strictEqual(start('kind2').kind, undefined);
});
test('next: a pass releases the best passing round, appends released, and a re-run prints the same, writing nothing (AC15, R28)', () => {
    graded('p1', { total: 70 }); const b = graded('p1', { total: 96, material: 'Rollback unnamed' });
    const out = next('p1');
    assert.deepStrictEqual(out.slice(0, 3), [`release ${b}`, 'Scored: 96/100 (level 80) - 2 run(s) - independent - designer-plan', 'Open: Rollback unnamed']);
    const after = fs.readFileSync(log('p1'), 'utf8'); assert.match(after, new RegExp(`^released ${b}$`, 'm'));
    assert.deepStrictEqual(next('p1'), out); assert.strictEqual(fs.readFileSync(log('p1'), 'utf8'), after);
});
test('next: a release names a finding its grade discarded (R33)', () => {
    graded('x1', { total: 92, findings: ['- [BLOCKER] B1 Drops rows. Failure: f Trigger: t Evidence: e Fix: x'] });
    assert.ok(next('x1').includes('Discarded: B1 BLOCKER (no Cost)'));
});
test('next: a fail under the level revises at once; no re-grade, whatever the band (AC15)', () => {
    // 10 of 10 re-grades in the A/B left the mean under 80 and were followed by the revision anyway (docs/habits-scorer-evidence.md)
    graded('r1', { total: 64 }); assert.strictEqual(next('r1')[0], 'revise');
    graded('r2', { total: 65 }); assert.strictEqual(next('r2')[0], 'revise');
    graded('r3', { total: 79 }); assert.strictEqual(next('r3')[0], 'revise');
});
test('next: a revise after a drop names the best round\'s draft and findings to revise from; after a rise it names none', () => {
    const a = graded('dr1', { total: 70 }); graded('dr1', { total: 50 });
    assert.match(next('dr1')[0] ?? '', new RegExp(`^ask-continue ${a} `));                               // the drop stalls, the best named
    decide('dr1', 'revise');
    const out = next('dr1');
    assert.strictEqual(out[0], 'revise');
    assert.deepStrictEqual(out.filter((l) => l.startsWith('From: ')), [`From: ${path.join(path.dirname(log('dr1')), `${a}.draft.md`)} - round 0, the best so far; its findings: ${path.join(path.dirname(log('dr1')), `${a}.score.md`)}`]);
    graded('dr2', { total: 50 }); graded('dr2', { total: 60 });
    const rise = next('dr2');
    assert.strictEqual(rise[0], 'revise');
    assert.ok(!rise.some((l) => l.startsWith('From: ')), rise.join('\n'));
});
test('next: an old log holding a regrade-of line is read and never answered with regrade', () => {
    const a = graded('rg1', { total: 75 }); graded('rg1', { total: 75, regradeOf: a });
    assert.match(fs.readFileSync(log('rg1'), 'utf8'), new RegExp(`^1 0 [0-9a-f]+ regrade-of ${a}$`, 'm'));
    assert.strictEqual(next('rg1')[0], 'revise');
});
test('next: an inline-plan fail never regrades and asks after its one run, whatever --rounds says (AC15, R18)', () => {
    const id = graded('i1', { total: 78, output: 'inline-plan' });
    assert.strictEqual(next('i1', ['--rounds', '10'])[0], `ask-continue ${id} recommend accept`);
});
test('next: a 4-point gain stalls; rising grades stop at the cap; --rounds 4 lifts it (AC15, R18)', () => {
    graded('s1', { total: 60 }); const b = graded('s1', { total: 64 });
    assert.strictEqual(next('s1')[0], `ask-continue ${b} recommend accept`);                      // a stall names the best round
    graded('c1', { total: 50 }); assert.strictEqual(next('c1')[0], 'revise');
    graded('c1', { total: 60 }); assert.strictEqual(next('c1')[0], 'revise');
    const top = graded('c1', { total: 70 });                                                       // three runs, each a 10-point gain
    assert.strictEqual(next('c1')[0], `ask-continue ${top} recommend accept`);
    graded('c2', { total: 50 }); next('c2'); graded('c2', { total: 60 }); next('c2'); graded('c2', { total: 70 });
    assert.strictEqual(next('c2', ['--rounds', '4'])[0], 'revise');
});
test('next: attempt 2 ends in withhold-final, never compares with attempt 1, and an unlogged or unsealed grade counts as R9 says', () => {
    graded('a1', { total: 60, ceiling: 78 }); next('a1'); fs.writeFileSync(answers('a1'), 'x\n');
    graded('a1', { total: 62 }); assert.strictEqual(next('a1')[0], 'revise');                      // attempt 2 round 0, no stall vs 60
    fs.writeFileSync(path.join(dir('a1'), 'ffffffff.score.md'), card100(100));                    // no rounds.log line names it
    const u = graded('a1', { total: 95, unsealed: true }); assert.strictEqual(next('a1')[0], `incomplete ${u}`);
    graded('a1', { total: 74, retryOf: u });                                                       // the retry: 3 grade lines in attempt 2
    assert.match(next('a1')[0] ?? '', /^withhold-final [0-9a-f]{8} recommend accept$/);
});
test('next: a ceiling under the level, or under 5 above the total, asks instead of revising (R16, AC21)', () => {
    const id = graded('k1', { total: 60, ceiling: 78 });
    assert.deepStrictEqual(next('k1').slice(0, 4), [`ask-continue ${id} recommend answer`, 'Ceiling: 78/100 (level 80) - the retention period',
        'Findings: 0 BLOCKER, 0 MATERIAL', `Scored: 60/100 (level 80) - NOT PASSED after 1 run(s) - withheld at ${path.join(dir('k1'), `${id}.draft.md`)}`]);
    const j = graded('k2', { total: 60, ceiling: 64 }); assert.match(next('k2')[0] ?? '', new RegExp(`^ask-continue ${j} `));
});
