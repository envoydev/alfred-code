// install-renames suite, part 'own-folder' - a project's own skill or seat under a name the stack renamed or retired is kept,
// and the stack's own copy of an old release still goes, with or without a record in the stamp.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
const text = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// The three old loop names, two older renamed names and one renamed seat, each with words of the project's own.
const OWN_SKILLS = ['loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality', 'project-quality-loop', 'create-ticket'];
const OWN_SEAT = 'output-scorer';
const mine = (name: string): string => `---\nname: ${name}\ndescription: my own ${name}\n---\nmy own words\n`;
const OWN_FILES = [...OWN_SKILLS.map((n) => [`.claude/skills/${n}/SKILL.md`, mine(n)] as const), [`.claude/agents/${OWN_SEAT}.md`, mine(OWN_SEAT)] as const];
const plant = (repo: string): void =>
{
    for (const [rel, body] of OWN_FILES) { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), body); }
};
const look = (repo: string) => OWN_FILES.map(([rel]) => text(path.join(repo, rel)));
const BYTES = OWN_FILES.map(([, body]) => body);
// A name the last release recorded and the project wrote over reads as edited; any other as the project's own.
const UNRECORDED = 'the stamp does not record it';
const assertNamed = (out: string, reason = `(?:${UNRECORDED}|edited since the stack wrote it)`): void =>
{
    for (const name of OWN_SKILLS) assert.match(out, new RegExp(`skill kept: ${name} - retired upstream, but ${reason}, so it is yours`), name);
    assert.match(out, new RegExp(`agent kept: ${OWN_SEAT}\\.md - retired upstream, but ${reason}, so it is yours`));
};

// The stamp's record of what it copied, dropped: a stamp from before the ledger.
const RECORD = /^(?:managed-[a-z-]+|library-[a-z-]+|picked[a-z-]*):/;
const unrecord = (repo: string): void =>
{
    const file = path.join(repo, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').filter((l) => !RECORD.test(l)).join('\n'));
};

for (const [label, forget] of [['its record', false], ['no record in the stamp', true]] as const)
    test(`a project's own skills and seat under renamed names stay byte for byte through two updates of a v3.28.0 with ${label}`, skipWithout('v3.28.0'), () =>
    {
        const old = releaseExport('v3.28.0') ?? ROOT;
        const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { plugins: PLUGINS, seed: [old, ROOT, ROOT].map(installerOf), source: [old, ROOT, ROOT],
            args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
            each: (repo, i) => { if (i === 0) { plant(repo); if (forget) unrecord(repo); } return look(repo); } });
        assert.deepStrictEqual(steps[1], BYTES, outs[1]);
        assert.deepStrictEqual(steps[2], BYTES, outs[2]);
        assertNamed(String(outs[1]), forget ? UNRECORDED : undefined);
    });

test('a fresh install over them, and an update after it, keep them byte for byte', () =>
{
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { plugins: PLUGINS, prepare: plant,
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']], each: look });
    for (const [i, now] of steps.entries()) assert.deepStrictEqual(now, BYTES, outs[i]);
    assertNamed(String(outs[0]), UNRECORDED);
});

// Each release's own copies under names this tree renamed, installed on the copy route so they stand in `.claude`.
const OLD_COPIES: Array<[string, string[], string[]]> = [
    ['v3.28.0', ['loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality'], []],
    ['v2.4.0', ['loop-architecture-quality', 'loop-test-coverage', 'capture-code-quality'], []],
    ['v3.0.0', ['loop-code-quality'], ['output-scorer']],
];
for (const [tag, skills, agents] of OLD_COPIES)
    test(`a ${tag} copy under an old name goes, though no record vouches for it`, skipWithout(tag), () =>
    {
        const old = releaseExport(tag) ?? ROOT;
        const stands = (repo: string) => [...skills.map((n) => `.claude/skills/${n}/SKILL.md`), ...agents.map((n) => `.claude/agents/${n}.md`)]
            .filter((rel) => text(path.join(repo, rel)) !== null || text(path.join(repo, rel.replace(/\.md$/, ''), path.basename(rel))) !== null);
        const selection = [SEL, ...skills.map((n) => `skill ${n}\n`), ...agents.map((n) => `agent ${n}\n`)].join('');
        const { steps, outs } = seedRun(['install', 'update'], selection, { env: { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' },
            seed: [old, ROOT].map(installerOf), source: [old, ROOT], args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
            each: (repo, i) => { const now = stands(repo); if (i === 0) unrecord(repo); return now; } });
        assert.strictEqual(steps[0]!.length, skills.length + agents.length, `the real old state: ${outs[0]}`);
        assert.deepStrictEqual(steps[1], [], outs[1]);
    });

// The names older than any release this tree can install from: the stack's own text of v1.3.0, copied in with no stamp at all.
test('a v1.3.0 copy under an older name goes on a fresh install', skipWithout('v1.3.0'), () =>
{
    const old = releaseExport('v1.3.0') ?? ROOT;
    const rels = ['skills/project-quality-loop/SKILL.md', 'skills/create-ticket/SKILL.md', 'agents/ci-failure-diagnoser.md'];
    const { steps, outs } = seedRun(['install'], SEL, { plugins: PLUGINS, args: [['--scope', 'project']],
        prepare: (repo) => { for (const rel of rels) { const to = path.join(repo, '.claude', rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(old, 'stack', rel), to); } },
        each: (repo) => rels.filter((rel) => text(path.join(repo, '.claude', rel)) !== null) });
    assert.deepStrictEqual(steps[0], [], outs[0]);
});
