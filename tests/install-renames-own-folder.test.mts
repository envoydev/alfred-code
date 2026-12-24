// install-renames suite, part 'own-folder' - a project's own skill or seat under a name the stack renamed or retired is kept,
// and the stack's own copy of an old release still goes, with or without a record in the stamp.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';
import { pruneCopies } from '../scripts/install/alfred-code-copy.mts';
import { shipped, shippedSkill } from './install-renames-fixture.mts';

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
        // Moved, never deleted: with no record nothing shows the copy was not edited.
        for (const n of [...skills, ...agents]) assert.match(String(outs[1]), new RegExp(`${n}(?:\\.md)? -> .*/backup/`), n);
    });

// A file the history holds and no release tag does: its text in the commit before the one that took it away. Null on a shallow clone.
const removed = (rel: string): string | null =>
{
    const git = (args: string[]) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    try { return git(['show', `${git(['log', '--all', '--diff-filter=D', '-1', '--format=%H', '--', rel]).trim()}^:${rel}`]); }
    catch { return null; }
};
// The user's own words under a heading the stack shipped: the description stays, the body is theirs.
const rewritten = (stack: string): string => `${/^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(stack)![0]}\nmy own words\n`;
const backed = (repo: string): Record<string, string> =>
{
    const root = path.join(repo, '.alfred');
    const out: Record<string, string> = {};
    for (const rel of fs.existsSync(root) ? fs.readdirSync(root, { recursive: true, encoding: 'utf8' }) : [])
    {
        const found = /(?:^|\/)backup\/[\d-]+\/((?:skill|agent)\/.+)$/.exec(rel.split(path.sep).join('/'));
        if (found && fs.statSync(path.join(root, rel)).isFile()) out[found[1]!] = fs.readFileSync(path.join(root, rel), 'utf8');
    }
    return out;
};

test('a rewritten copy with the stack\'s heading stays under a retired name, and moves to the backup under a renamed one', (t) =>
{
    const retired = [['.claude/skills/frontend/SKILL.md', removed('stack/skills/frontend/SKILL.md')], ['.claude/skills/habits-skill-writing/SKILL.md', removed('stack/skills/habits-skill-writing/SKILL.md')],
        ['.claude/agents/angular-implementer.md', removed('stack/agents/angular-implementer.md')]] as const;
    if (retired.some(([, body]) => body === null) || !releaseExport('v1.3.0')) { t.skip('needs the full history and its tags'); return; }
    const kept = retired.map(([rel, body]) => [rel, rewritten(body!)] as const);
    const moved = [['.claude/skills/create-ticket/SKILL.md', rewritten(shippedSkill('create-ticket'))], ['.claude/agents/ci-failure-diagnoser.md', rewritten(shipped('agents/ci-failure-diagnoser.md'))]] as const;
    const files = [...kept, ...moved];
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { plugins: PLUGINS,
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) for (const [rel, body] of files) { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), body); }
            return { here: files.map(([rel]) => text(path.join(repo, rel))), backup: backed(repo) };
        } });
    const after = steps[1]!;
    assert.deepStrictEqual(after.here, [...kept.map(([, body]) => body), null, null], outs[1]);
    assert.deepStrictEqual(after.backup, { 'skill/create-ticket/SKILL.md': moved[0][1], 'agent/ci-failure-diagnoser.md': moved[1][1] }, outs[1]);
    for (const name of ['frontend', 'habits-skill-writing', 'angular-implementer']) assert.match(String(outs[1]), new RegExp(`kept: ${name}(?:\\.md)? - retired upstream, but ${UNRECORDED}`), name);
    assert.match(String(outs[1]), /\.claude\/skills\/create-ticket -> \.alfred\/.*backup\/.*create-ticket/);
    assert.match(String(outs[1]), /\.claude\/agents\/ci-failure-diagnoser\.md -> \.alfred\/.*backup\//);
    assert.deepStrictEqual(steps[2], after, 'a second update changes nothing');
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

// A stamp that lists the pick and holds no hash of it: no release writes one, and the copy still goes to the backup.
test('a picked copy under a retired name with no hash moves to the backup', (t) =>
{
    const rels = [['.claude/skills/habits-skill-writing/SKILL.md', removed('stack/skills/habits-skill-writing/SKILL.md')], ['.claude/agents/angular-implementer.md', removed('stack/agents/angular-implementer.md')]] as const;
    if (rels.some(([, body]) => body === null)) { t.skip('needs the full history'); return; }
    const files = rels.map(([rel, body]) => [rel, rewritten(body!)] as const);
    const { steps, outs } = seedRun(['install', 'update'], SEL, { plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                for (const [rel, body] of files) { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), body); }
                const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
                fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^(picked-skills:.*)$/m, '$1,habits-skill-writing').replace(/^(picked-agents:.*)$/m, '$1,angular-implementer'));
            }
            return { here: files.map(([rel]) => text(path.join(repo, rel))), backup: backed(repo) };
        } });
    assert.deepStrictEqual(steps[1]!.here, [null, null], outs[1]);
    assert.deepStrictEqual(steps[1]!.backup, { 'skill/habits-skill-writing/SKILL.md': files[0]![1], 'agent/angular-implementer.md': files[1]![1] }, outs[1]);
    for (const name of ['habits-skill-writing', 'angular-implementer']) assert.match(String(outs[1]), new RegExp(`moved aside \\(retired upstream\\): ${name}(?:\\.md)? - the stamp holds no hash of it`), name);
});

test('a move across file systems that cannot remove the live copy names the backup it wrote', (t) =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'half-move-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const at = path.join(root, '.claude', 'skills', 'mine');
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'SKILL.md'), 'words\n');
    const fail = (code: string) => () => { throw Object.assign(new Error(code), { code }); };
    const rm = fs.rmSync;
    t.mock.method(fs, 'renameSync', fail('EXDEV'));
    t.mock.method(fs, 'rmSync', (p: fs.PathLike, o?: fs.RmOptions) => (String(p) === at ? fail('EACCES')() : rm(p, o)));
    const lines: string[] = [];
    pruneCopies({ projectRoot: root, dataInfo: { root: '.alfred' }, rt: {}, log: (l: string) => lines.push(l), report: { keep: () => {}, remove: () => {} } } as unknown as Parameters<typeof pruneCopies>[0],
        path.join(root, '.claude', 'skills'), ['mine'], 'skill', 'retired upstream', { keep: () => 'the stamp holds no hash of it' });
    assert.match(lines.join('\n'), /!! skill kept: mine - .*copied to \.alfred\/backup\/[\d-]+\/skill\/mine, but the live copy could not be removed \(EACCES\)/);
});
