// install-renames suite, part 'quality-respell' - the setup the parts share is in install-renames-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as selection from '../scripts/install/selection.mts';
import { seedRun, POSIX_ONLY, skipWithout } from '../scripts/seed-sandbox.mts';
import { RENAMED, write, skill, shippedSkill, inspect, QUALITY_TOPICS_OF, MERGED, UMB2, PLAIN, overridesWith, naming } from './install-renames-fixture.mts';

// Spec A4: beside an older skill copy the hooks read an old capture name by its words, never from a list - this file is
// the test home allowed to spell the names.
test('qualityParts reads every old capture spelling by its words, and agrees with the manifest\'s renamedTopics', async () =>
{
    const { qualityParts } = await import('../stack/hooks/hook-prelude.mts');
    for (const [old, part] of Object.entries(QUALITY_TOPICS_OF))
    {
        assert.deepStrictEqual(qualityParts(old, 'anything'), [part], old);
        assert.deepStrictEqual(qualityParts(`alfred-code:${old}`, ''), [part], `${old} namespaced`);
    }
    for (const [old, part] of Object.entries(RENAMED.topics))
        if (RENAMED.skills[old] === 'capture-quality') assert.deepStrictEqual(qualityParts(old, ''), [part], `${old} (renamedTopics)`);
    // No capture-architecture spelling reads as capture-quality's architecture-quality part, the longer name never matched
    // inside the shorter (spec section 4's boundary), and the three older loops hold no type.
    for (const other of ['capture-architecture', 'alfred-capture-architecture', 'project-architecture-analyzer', 'capture-project-code-style', 'capture-awareness', 'loop-code-quality', 'loop-architecture-quality', 'code-quality-analyzer', 'test-coverage-analyzer', 'task-solve'])
        assert.deepStrictEqual(qualityParts(other, 'code'), [], other);
});
// The coverage loop's first name, on an older copy, is the same review: one kind, one result-line proof (spec 4).
test('the coverage loop\'s old name shares its new name\'s review kind and proof', async () =>
{
    const { reviewKind, reviewProof, REVIEW_SKILL } = await import('../stack/hooks/hook-prelude.mts');
    const olds = Object.keys(RENAMED.skills).filter((k) => RENAMED.skills[k] === 'loop-quality' && RENAMED.topics[k] === 'test-coverage-quality' &&!/^(alfred|project)-/.test(k));
    assert.ok(olds.length >= 1, 'the map renames the loop');
    for (const old of olds)
    {
        assert.strictEqual(reviewKind(old), 'loop-test-coverage-quality', old);
        assert.ok(REVIEW_SKILL.test(old) && REVIEW_SKILL.test(`alfred-code:${old}`), old);
        assert.strictEqual(reviewProof(`alfred-code:${old}`), 'outcome', old);
    }
});
// Spec 5.3: a merged old name standing as a command takes its part's topic word, so `/capture-test-coverage src` still
// runs the coverage part; a path or a plain mention takes the bare new name.
function respelledSeed(text: string, renamed: Parameters<typeof selection.respellRenamed>[0]['renamed'] = MERGED)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-topic-'));
    try
    {
        write(dir, '.claude/AGENTS.md', text);
        const logs: string[] = [];
        selection.respellRenamed({ projectRoot: dir, renamed, owned: () => true, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        return fs.readFileSync(path.join(dir, '.claude', 'AGENTS.md'), 'utf8');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('respell: the command form takes the topic', () =>
{
    const before = ['/capture-test-coverage at a line start', 'Run /capture-test-coverage src next.', 'Or `/capture-test-coverage`.', 'Or "/capture-code-quality".', 'Or (/capture-architecture-quality).', ''].join('\n');
    assert.strictEqual(respelledSeed(before), [
        '/capture-quality test-coverage-quality at a line start', 'Run /capture-quality test-coverage-quality src next.',
        'Or `/capture-quality test-coverage-quality`.', 'Or "/capture-quality code-quality".', 'Or (/capture-quality architecture-quality).', '',
    ].join('\n'));
});
test('an old loop command in a file the stack owns gets its type', () =>
{
    assert.strictEqual(respelledSeed('Run /loop-code-quality src and /loop-test-coverage-quality, never loop-architecture-quality by hand.', RENAMED), 'Run /loop-quality code-quality src and /loop-quality test-coverage-quality, never loop-quality by hand.');
});
// 2026-10-29 (capture-awareness, spec section 4): the code-style and architecture captures merged into capture-awareness, so
// each old command takes its part's topic word, never a bare `/capture-awareness src` the router reads as a sibling; and
// `capture-architecture` inside `capture-architecture-quality` is never re-spelled on its own.
test('respell: the seven old names respell to their part', () =>
{
    const awareness = Object.entries(RENAMED.topics).filter(([old]) => RENAMED.skills[old] === 'capture-awareness');
    assert.strictEqual(awareness.length, 7, 'the two captures and their five older spellings');
    const renamed = { ...MERGED, skills: { ...MERGED.skills, ...Object.fromEntries(awareness.map(([old]) => [old, 'capture-awareness'])) },
        topics: { ...MERGED.topics, ...Object.fromEntries(awareness) } };
    const respell = (text: string) =>
    {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-aware-'));
        try
        {
            write(dir, '.claude/AGENTS.md', text);
            selection.respellRenamed({ projectRoot: dir, renamed, owned: () => true, log: () => {}, note: (m: string) => assert.fail(m) });
            return fs.readFileSync(path.join(dir, '.claude', 'AGENTS.md'), 'utf8');
        }
        finally { fs.rmSync(dir, { recursive: true, force: true }); }
    };
    for (const [old, part] of awareness) assert.strictEqual(respell(`Run /${old} src next.\n`), `Run /capture-awareness ${part} src next.\n`, old);
    assert.strictEqual(respell('Run /capture-architecture-quality src, then /capture-architecture src.\n'),
        'Run /capture-quality architecture-quality src, then /capture-awareness architecture src.\n');
});
test('respell: a path and a plain mention take the bare name', () =>
{
    const before = ['See .claude/skills/capture-test-coverage/ for it.', 'Or `.claude/skills/capture-test-coverage`.', 'Load the capture-code-quality skill.', '/capture-test-coverage/x is a path.', 'Run /loop-test-coverage after it.', ''].join('\n');
    assert.strictEqual(respelledSeed(before), [
        'See .claude/skills/capture-quality/ for it.', 'Or `.claude/skills/capture-quality`.', 'Load the capture-quality skill.', '/capture-quality/x is a path.', 'Run /loop-test-coverage-quality after it.', '',
    ].join('\n'));
});
test('respell: a fenced line in the project\'s own file is planned with the topic form', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-topic-own-'));
    try
    {
        write(dir, '.claude/AGENTS.md', ['# Notes', '```bash', '/capture-test-coverage src', '```', ''].join('\n'));
        const plan = selection.respellOwnPlan({ projectRoot: dir, renamed: MERGED });
        assert.deepStrictEqual(plan.map((r) => [r.line, r.after, r.names]), [[3, '/capture-quality test-coverage-quality src', [['capture-test-coverage', 'capture-quality test-coverage-quality']]]]);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('seed: a local-scope update carries settings.json\'s old skillOverrides key into settings.local.json under the new name (C3)', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', 'skill markdown-style\n', {
        args: ['--scope', 'local'],
        prepare: (repo: string) =>
        {
            fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
            const olds = { 'project-quality-loop': 'off', 'project-architecture-quality-loop': 'off', 'project-test-coverage-loop': 'off' };
            fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: olds }));
        },
        inspect: (repo: string) => ({
            shared: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8')),
            local: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')),
        }),
    });
    assert.deepStrictEqual(result.local.skillOverrides, { 'loop-quality': 'off' });
    assert.deepStrictEqual(result.shared, { skillOverrides: { 'project-quality-loop': 'off', 'project-architecture-quality-loop': 'off', 'project-test-coverage-loop': 'off' } }, 'a local-scope run never writes settings.json');
    assert.match(out, /settings\.local\.json: settings\.json still names skillOverrides project-quality-loop - set as loop-quality in settings\.local\.json/, out);
});
// The bare name changed meaning: before 2.5.0 `/loop-quality` was the code loop, now it is all three types.
const SAID = 'loop-quality: /loop-quality with no type now runs architecture, code and tests; /loop-quality code is the old /loop-code-quality'; // legacy
const saidIn = (out: string) => out.split('\n').filter((l) => l.includes(SAID)).length;
test('seed: an install with an old loop hears the change of meaning once', skipWithout('v3.28.0'), () =>
{
    const { outs } = seedRun(['install', 'update'], 'skill markdown-style\n', {
        args: [[], ['--installed-only']],
        prepare: (repo: string) => write(repo, '.claude/skills/loop-code-quality/SKILL.md', shippedSkill('loop-code-quality', 'v3.28.0')), // legacy
    });
    assert.deepStrictEqual(outs.map(saidIn), [1, 0], outs.join('\n=====\n'));
});
test('seed: a fresh install says nothing, and an older loop-quality copy is heard', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'update'], 'skill loop-quality\n', {
        args: [[], ['--installed-only']],
        each: (repo: string, step: number) =>
        {
            if (step === 0) write(repo, '.claude/skills/loop-quality/SKILL.md', skill('loop-quality'));
            return null;
        },
    });
    assert.deepStrictEqual(outs.map(saidIn), [0, 1], outs.join('\n=====\n'));
});
// R129 (burn-down 2026-11-04): an old key whose new name was already set was dropped, yet logged 're-keyed'.
test('a dropped skillOverrides key is logged dropped, never re-keyed', () =>
{
    const plainKey = overridesWith(PLAIN, { 'old-plain': 'off', u: 'on' });
    assert.deepStrictEqual(plainKey.overrides, { u: 'on' });
    assert.deepStrictEqual(naming(plainKey.logs, 'old-plain'), ["  settings.json: skillOverrides old-plain ('off') dropped - u already holds 'on'"]);
    const merged = overridesWith(UMB2, { 'old-a': 'off', 'old-b': 'off', u: 'on' });
    assert.deepStrictEqual(merged.overrides, { u: 'on' });
    assert.deepStrictEqual([...naming(merged.logs, 'old-a'), ...naming(merged.logs, 'old-b')], [
        "  settings.json: skillOverrides old-a ('off') dropped - u already holds 'on'",
        "  settings.json: skillOverrides old-b ('off') dropped - u already holds 'on'",
    ]);
    assert.ok(![...plainKey.logs, ...merged.logs].some((l) => /re-keyed/.test(l)));
});
