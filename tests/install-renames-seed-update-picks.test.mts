// install-renames suite, part 'seed-update-picks' - the setup the parts share is in install-renames-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as library from '../scripts/install/library.mts';
import { agentsMdBody } from '../scripts/install/seeds.mts';
import { seedRun, POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { hashItem, ROOT, RENAMED, write, skill, renamedLines, inspect, V13_CLAUDE_MD, CAPABILITIES_RULE, LOCAL_DENY } from './install-renames-fixture.mts';

// ---------- end to end, one case per migration shape ----------

// Shape 1: a 1.3.0 install on the plugin route - a stamp whose picks name the old core skills and seat
// plus a library pick, and that library pick's copy on disk.
const V13_LISTING = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '1.3.0', scope: 'project', enabled: true })));
function v13Plugin(repo: string)
{
    write(repo, '.claude/rules/alfred-interaction.md');
    write(repo, '.claude/skills/project-stack-usage-analyzer/SKILL.md', skill('project-stack-usage-analyzer'));
    write(repo, '.claude/alfred-code.stamp', [
        'version: 1.3.0', 'sha: 0000000',
        'picked-skills: project-solve-task@alfred-code,project-commit-checkpoint@alfred-code,project-stack-usage-analyzer,markdown-style@alfred-code',
        'picked-agents: ci-failure-diagnoser@alfred-code,security-auditor@alfred-code',
        `library-skills: project-stack-usage-analyzer=${hashItem(path.join(repo, '.claude/skills/project-stack-usage-analyzer'))}`, '',
    ].join('\n'));
    write(repo, '.claude/settings.json', JSON.stringify({ env: { MY_OWN_KEY: 'mine' } }, null, 2));
}
test('seed update --installed-only over a 1.3.0 stamp: every old pick is carried under its new name, the old copy is gone, one line per rename, and a re-run is quiet', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', {
        plugins: V13_LISTING, args: ['--installed-only'], prepare: v13Plugin, each: inspect,
    });
    const first = stepAt(steps, 0);
    const second = stepAt(steps, 1);
    // A skill is a copy since 2.1.0 - its pick has no plugin home.
    assert.ok(first.pickedSkills.includes('task-solve'), first.pickedSkills.join(','));
    assert.ok(first.pickedSkills.includes('habits-commit-checkpoint'), first.pickedSkills.join(','));
    assert.ok(first.pickedSkills.includes('capture-usage-report'), `the library pick is carried: ${first.pickedSkills.join(',')}`);
    assert.ok(first.pickedAgents.includes('issue-diagnoser-ci'), first.pickedAgents.join(','));
    const old = new Set([...Object.keys(RENAMED.skills), ...Object.keys(RENAMED.agents)]);
    const named = (list: string[]) => list.map((e) => e.split('@')[0] ?? '').filter((n) => old.has(n));
    assert.deepStrictEqual(named([...first.pickedSkills, ...first.pickedAgents, ...first.librarySkills]), [], 'the new stamp names no old item');
    assert.ok(first.skills.includes('capture-usage-report'), `the library copy arrives under its new name: ${first.skills.join(' ')}`);
    assert.ok(!first.skills.includes('project-stack-usage-analyzer'), 'the old copy is pruned');
    assert.deepStrictEqual(first.librarySkills.filter((n) => n.startsWith('capture-usage')), ['capture-usage-report']);
    assert.strictEqual(first.settings.env.MY_OWN_KEY, 'mine', "the user's own settings key survives");
    const lines = renamedLines(outAt(outs, 0));
    for (const [kind, from, to] of [['skill', 'project-solve-task', 'task-solve'], ['skill', 'project-commit-checkpoint', 'habits-commit-checkpoint'],
        ['skill', 'project-stack-usage-analyzer', 'capture-usage-report'], ['agent', 'ci-failure-diagnoser', 'issue-diagnoser-ci']])
        assert.strictEqual(lines.filter((l) => l === `==> renamed: ${kind} ${from} -> ${to}`).length, 1, `${from}: exactly one line\n${lines.join('\n')}`);
    assert.strictEqual(lines.length, new Set(lines).size, 'no rename is said twice');
    assert.deepStrictEqual(renamedLines(outAt(outs, 1)), [], 'the re-run has nothing left to rename');
    assert.deepStrictEqual([second.pickedSkills, second.pickedAgents, second.skills, second.agents], [first.pickedSkills, first.pickedAgents, first.skills, first.agents], 'the re-run changes nothing');
});
// Shape 2: a seat the user switched off under its old name stays off under its new name, and a
// skillOverrides switch-off follows its skill.
test('seed update --installed-only: a seat denied under its old name stays off under the new one (not picked, not copied), its row goes, and nothing else of the user\'s moves', POSIX_ONLY, () =>
{
    const listing = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.0.0', scope: 'project', enabled: true })));
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/skills/project-stack-usage-analyzer/SKILL.md', skill('project-stack-usage-analyzer'));
        write(repo, '.claude/alfred-code.stamp', 'version: 1.3.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code,project-stack-usage-analyzer\npicked-agents: security-auditor@alfred-code\n');
        write(repo, '.claude/settings.json', JSON.stringify({
            env: { MY_OWN_KEY: 'mine' },
            skillOverrides: { 'project-stack-usage-analyzer': 'off' },
            permissions: { deny: ['Agent(alfred-code:ci-failure-diagnoser)', 'Agent(alfred-code:runtime-failure-diagnoser)', 'Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)'] },
        }, null, 2));
    };
    const { result: r, out } = seedRun('update', 'skill markdown-style\n', { plugins: listing, args: ['--installed-only'], prepare, inspect });
    // Mode v2 stage 2: the run's seat denies land in settings.local.json; the user's own entries stay in settings.json.
    const deny = r.local.permissions.deny;
    assert.deepStrictEqual(deny.filter((d: string) => /^Agent\(/.test(d)), [], `no seat is denied:\n${deny.join('\n')}`);
    const shared = r.settings.permissions?.deny;
    assert.deepStrictEqual(shared, ['Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)'], "the stack's rows leave, the user's own entries stay");
    assert.ok(!r.agents.some((a) => /diagnoser/.test(a)), `the switched off seat is not copied: ${r.agents.join(' ')}`);
    assert.ok(!r.pickedAgents.some((e) => /diagnoser/.test(e)), `a denied seat is no pick: ${r.pickedAgents.join(',')}`);
    assert.deepStrictEqual(r.settings.skillOverrides, { 'capture-usage-report': 'off' }, 'the skill switch-off follows the skill');
    assert.ok(r.skills.includes('capture-usage-report') && !r.skills.includes('project-stack-usage-analyzer'), r.skills.join(' '));
    assert.strictEqual(r.settings.env.MY_OWN_KEY, 'mine');
    assert.ok(renamedLines(out).includes('==> renamed: agent ci-failure-diagnoser -> issue-diagnoser-ci'), out);
});
// I1 / R126 at every scope: a seat the user denied for themselves in settings.local.json stays off
// under its new name, in that file, and a re-run changes nothing.
for (const scope of ['project', 'user', 'local'])
{
    test(`seed update --installed-only --scope ${scope} (I1): a seat denied in settings.local.json stays off (not copied) and its row goes, and a re-run is quiet`, POSIX_ONLY, () =>
    {
        const listing = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.0.0', scope, enabled: true })));
        const shared = JSON.stringify({ env: { MY_OWN_KEY: 'mine' } }, null, 2);
        const prepare = (repo: string) =>
        {
            write(repo, '.claude/rules/alfred-interaction.md');
            write(repo, '.claude/alfred-code.stamp', 'version: 1.3.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code\npicked-agents: security-auditor@alfred-code\n');
            write(repo, '.claude/settings.json', shared);
            write(repo, '.claude/settings.local.json', JSON.stringify({ permissions: { deny: LOCAL_DENY }, MY_LOCAL_KEY: 1 }, null, 2));
        };
        const each = (repo: string) =>
        {
            const raw = (name: string) => fs.readFileSync(path.join(repo, '.claude', name), 'utf8');
            return { ...inspect(repo), sharedRaw: raw('settings.json'), localRaw: raw('settings.local.json'), local: JSON.parse(raw('settings.local.json')) };
        };
        const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', { plugins: listing, args: ['--installed-only', '--scope', scope], prepare, each });
        const first = stepAt(steps, 0);
        const second = stepAt(steps, 1);
        const deny = first.local.permissions.deny;
        assert.deepStrictEqual(deny.filter((d: string) => /^Agent\(/.test(d)), [], `${scope}: no seat row is left in settings.local.json: ${deny.join(' | ')}\n${outAt(outs, 0)}`);
        assert.ok(!first.agents.some((a) => /diagnoser/.test(a)), `${scope}: the switched off seat is not copied: ${first.agents.join(' ')}`);
        assert.ok(deny.includes('Bash(my-own:*)') && first.local.MY_LOCAL_KEY === 1, `${scope}: the user's own local entries stay`);
        if (scope === 'local') assert.strictEqual(first.sharedRaw, shared, 'a local-scope run never writes the shared file');
        else assert.ok(!((first.settings.permissions || {}).deny || []).some((d: string) => /diagnoser/.test(d)), `${scope}: a personal switch-off moved into settings.json: ${first.sharedRaw}`);
        assert.strictEqual(first.settings.env.MY_OWN_KEY, 'mine');
        assert.ok(!first.pickedAgents.some((e) => /diagnoser/.test(e)), `${scope}: a denied seat is no pick: ${first.pickedAgents.join(',')}`);
        assert.deepStrictEqual([second.sharedRaw, second.localRaw], [first.sharedRaw, first.localRaw], `${scope}: the re-run changes neither file`);
        assert.deepStrictEqual(renamedLines(outAt(outs, 1)), [], `${scope}: the re-run has nothing left to rename`);
    });
}
// I2 end to end: a 1.3.0 project's seeded CLAUDE.md and a generated rule read under the new names
// after its first 2.0.0 update, and the next update touches neither.
test('seed update --installed-only (I2): a generated rule names the new commands, a CLAUDE.md no ledger vouches for is named and left, and a re-run is quiet', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        v13Plugin(repo);
        write(repo, '.claude/CLAUDE.md', V13_CLAUDE_MD);
        write(repo, '.claude/rules/alfred-agent-awareness.md', CAPABILITIES_RULE);
    };
    const each = (repo: string) => ({ claudeMd: fs.readFileSync(path.join(repo, '.claude', 'CLAUDE.md'), 'utf8'), rule: fs.readFileSync(path.join(repo, '.claude', 'rules', 'alfred-agent-awareness.md'), 'utf8') });
    const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', { plugins: V13_LISTING, args: ['--installed-only'], prepare, each });
    assert.strictEqual(stepAt(steps, 0).claudeMd, V13_CLAUDE_MD, 'a 1.3.0 stamp has no ledger, so nothing proves the file is the stack\'s: it is left as written');
    assert.match(outAt(outs, 0), /!! \.claude\/CLAUDE\.md is yours and names \d+ old stack name/, outAt(outs, 0));
    assert.match(stepAt(steps, 0).rule, /Generated by \/capture-awareness\./);
    const lines = (out: string) => String(out).split('\n').filter((l) => /^==> {3}renamed: \S+ - \d+ old skill or seat name/.test(l));
    assert.deepStrictEqual(lines(outAt(outs, 0)), [
        '==>   renamed: .claude/rules/alfred-agent-awareness.md - 4 old skill or seat name(s) re-spelled to the new names',
    ], outAt(outs, 0));
    assert.deepStrictEqual(stepAt(steps, 1), stepAt(steps, 0), 'the re-run changes neither file');
    assert.deepStrictEqual(lines(outAt(outs, 1)), [], 'and prints no line');
});
// installer:F1 end to end: an install's seed the ledger still holds at its hash is the stack's - since 2026-10-17 it is
// rewritten from the release's template (no old name left to re-spell), its ledger row following the new bytes so the
// next run still owns it; a seed edited since is the user's: named, left.
test('seed update (audit F1): a ledger-held seed takes the release template and stays owned, a hand-edited one is named and left', POSIX_ONLY, () =>
{
    const stampOf = (repo: string) => path.join(repo, '.claude', 'alfred-code.stamp');
    const seedAt = (repo: string) => path.join(repo, '.claude', 'AGENTS.md');
    const rowOf = (repo: string) => (/^managed-files: (.*)$/m.exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1] || '';
    // An older release's seed: old text in the file; the ledger row at that text's hash (held), or left at the seed's (edited).
    const plant = (repo: string, held: boolean) =>
    {
        fs.appendFileSync(seedAt(repo), '\nRun /project-solve-task first.\n');
        if (!held) return;
        const rows = rowOf(repo).split(',').map((r) => (r.startsWith('AGENTS.md=') ? `AGENTS.md=${hashItem(seedAt(repo))}` : r));
        fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').replace(/^managed-files: .*$/m, `managed-files: ${rows.join(',')}`));
    };
    const run = (held: boolean) => seedRun(['install', 'update', 'update'], 'skill markdown-style\n', {
        each: (repo: string, i: number) => { if (i === 0) plant(repo, held); return { text: fs.readFileSync(seedAt(repo), 'utf8'), row: rowOf(repo), own: hashItem(seedAt(repo)) }; },
    });
    const held = run(true);
    assert.doesNotMatch(stepAt(held.steps, 1).text, /project-solve-task|Run \/task-solve first/, outAt(held.outs, 1));
    assert.strictEqual(stepAt(held.steps, 1).text.replace(/^# .*\n/, ''), fs.readFileSync(path.join(ROOT, 'stack', 'AGENTS.template.md'), 'utf8').replace(/^# .*\n/, '').split('__PROJECT_NAME__').join('repo'), 'the held seed is the release template');
    assert.ok(stepAt(held.steps, 1).row.includes(`AGENTS.md=${stepAt(held.steps, 1).own}`), 'the ledger row follows the refreshed bytes');
    assert.deepStrictEqual(stepAt(held.steps, 2), stepAt(held.steps, 1), 'a re-run changes nothing');
    const edited = run(false);
    assert.match(stepAt(edited.steps, 1).text, /Run \/project-solve-task first\./, 'an edited seed is the project\'s');
    assert.match(outAt(edited.outs, 1), /!! \.claude\/AGENTS\.md is yours and names 1 old stack name\(s\) \(project-solve-task\)/, outAt(edited.outs, 1));
});
// The instruction file's own move, end to end through update: the unedited seed an earlier release wrote as
// .claude/CLAUDE.md becomes .claude/AGENTS.md, a root AGENTS.md keeps it where it is (moving would split the
// instructions), and a re-run says nothing and changes nothing.
test('seed update --installed-only: an unedited .claude/CLAUDE.md seed moves to .claude/AGENTS.md; with a root AGENTS.md it stays; a re-run is quiet', POSIX_ONLY, () =>
{
    const seed = (repo: string): string => present(agentsMdBody({ projectRoot: repo, sourceDir: ROOT }), 'the seed');
    const state = (repo: string) => ({
        claude: fs.existsSync(path.join(repo, '.claude', 'CLAUDE.md')) ? fs.readFileSync(path.join(repo, '.claude', 'CLAUDE.md'), 'utf8') : null,
        agents: fs.existsSync(path.join(repo, '.claude', 'AGENTS.md')) ? fs.readFileSync(path.join(repo, '.claude', 'AGENTS.md'), 'utf8') : null,
        root: fs.existsSync(path.join(repo, 'AGENTS.md')) ? fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8') : null,
    });
    const moved = seedRun(['update', 'update'], 'skill markdown-style\n', {
        plugins: V13_LISTING, args: ['--installed-only'], each: state,
        prepare: (repo: string) => { v13Plugin(repo); write(repo, '.claude/CLAUDE.md', seed(repo)); },
    });
    assert.strictEqual(stepAt(moved.steps, 0).claude, null, outAt(moved.outs, 0));
    assert.ok(stepAt(moved.steps, 0).agents?.startsWith('# '), 'the seed sits under its new name');
    assert.match(outAt(moved.outs, 0), /\.claude\/CLAUDE\.md -> \.claude\/AGENTS\.md: the unedited seed moved/);
    assert.deepStrictEqual(stepAt(moved.steps, 1), stepAt(moved.steps, 0), 'the re-run changes nothing');
    assert.doesNotMatch(outAt(moved.outs, 1), /CLAUDE\.md -> \.claude\/AGENTS\.md/, 'and says nothing');

    const kept = seedRun(['update'], 'skill markdown-style\n', {
        plugins: V13_LISTING, args: ['--installed-only'], each: state,
        prepare: (repo: string) => { v13Plugin(repo); write(repo, '.claude/CLAUDE.md', seed(repo)); write(repo, 'AGENTS.md', '# the project\'s own\n'); },
    });
    assert.ok(stepAt(kept.steps, 0).claude && stepAt(kept.steps, 0).agents === null, outAt(kept.outs, 0));
    assert.strictEqual(stepAt(kept.steps, 0).root, '# the project\'s own\n');
    assert.match(outAt(kept.outs, 0), /root AGENTS\.md holds its instructions/);
});
// --instructions-at, end to end: a root seed is the stack's by the ledger's hash at its own place - refreshed by update,
// moved into .claude/ on the answer with its ledger row following, a re-run quiet - and a root AGENTS.md the project
// wrote moves on the answer but is never read as the seed.
test('seed --instructions-at: a root seed stays owned through a refresh and a move into .claude/, a project\'s own file is moved but never owned, and a re-run is quiet', POSIX_ONLY, () =>
{
    const stampOf = (repo: string) => path.join(repo, '.claude', 'alfred-code.stamp');
    const rowOf = (repo: string) => (/^managed-files: (.*)$/m.exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1] || '';
    const read = (repo: string, rel: string) => (fs.existsSync(path.join(repo, rel)) ? fs.readFileSync(path.join(repo, rel), 'utf8') : null);
    const template = fs.readFileSync(path.join(ROOT, 'stack', 'AGENTS.template.md'), 'utf8').split('__PROJECT_NAME__').join('repo');
    const OLD = '\nRun /project-solve-task first.\n';
    const seeded = seedRun(['install', 'update', 'update', 'update'], 'skill markdown-style\n', {
        args: [['--instructions-at', 'root'], [], ['--instructions-at', 'claude'], ['--instructions-at', 'claude']],
        each: (repo: string, i: number) =>
        {
            const state = { root: read(repo, 'AGENTS.md'), claude: read(repo, '.claude/AGENTS.md'), row: rowOf(repo) };
            if (i === 0)
            {
                // An older release's seed text, the ledger row at its hash: still the stack's.
                fs.appendFileSync(path.join(repo, 'AGENTS.md'), OLD);
                const rows = rowOf(repo).split(',').map((r) => (r.startsWith('AGENTS.md=') ? `AGENTS.md=${hashItem(path.join(repo, 'AGENTS.md'))}` : r));
                fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').replace(/^managed-files: .*$/m, `managed-files: ${rows.join(',')}`));
            }
            return state;
        },
    });
    const installed = stepAt(seeded.steps, 0);
    const refreshed = stepAt(seeded.steps, 1);
    const moved = stepAt(seeded.steps, 2);
    const again = stepAt(seeded.steps, 3);
    assert.strictEqual(installed.root, template, outAt(seeded.outs, 0));
    assert.strictEqual(installed.claude, null, 'no second copy under .claude/');
    assert.match(outAt(seeded.outs, 0), /seeded to AGENTS\.md at the project root/);
    assert.match(installed.row, /(^|,)AGENTS\.md=[0-9a-f]+/, 'the root seed is in the ledger');
    assert.strictEqual(refreshed.root, template, `the held root seed takes the release template: ${outAt(seeded.outs, 1)}`);
    assert.match(refreshed.row, /(^|,)AGENTS\.md=[0-9a-f]+/, 'and stays owned');
    assert.deepStrictEqual([moved.root, moved.claude], [null, template], outAt(seeded.outs, 2));
    assert.match(outAt(seeded.outs, 2), /AGENTS\.md -> \.claude\/AGENTS\.md: moved on your answer/);
    assert.strictEqual(moved.row, refreshed.row, 'the ledger row follows the file to its new place');
    assert.deepStrictEqual(again, moved, 'a re-run changes nothing');
    assert.doesNotMatch(outAt(seeded.outs, 3), /moved on your answer/, 'and says nothing');

    const own = seedRun(['install', 'update'], 'skill markdown-style\n', {
        args: [[], ['--instructions-at', 'claude']],
        prepare: (repo: string) => write(repo, 'AGENTS.md', `# the project's own${OLD}`),
        each: (repo: string) => ({ root: read(repo, 'AGENTS.md'), claude: read(repo, '.claude/AGENTS.md'), row: rowOf(repo) }),
    });
    assert.strictEqual(stepAt(own.steps, 0).claude, null, 'nothing seeded beside the project\'s file');
    assert.deepStrictEqual([stepAt(own.steps, 1).root, stepAt(own.steps, 1).claude], [null, `# the project's own${OLD}`], outAt(own.outs, 1));
    assert.doesNotMatch(stepAt(own.steps, 1).row, /(^|,)AGENTS\.md=/, 'a moved file of the project\'s is never the seed');
    assert.match(outAt(own.outs, 1), /!! \.claude\/AGENTS\.md is yours and names 1 old stack name/, 'named, never rewritten');
});
