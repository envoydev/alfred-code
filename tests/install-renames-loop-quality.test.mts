// install-renames suite, part 'loop-quality' - an installed v3.28.0 with the three quality loops, updated to the one loop.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const OLD = ['loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality'];
const BEFORE = ['capture-awareness', 'capture-quality', ...OLD];
const AFTER = ['capture-awareness', 'capture-quality', 'loop-quality'];
const CHANGED = /loop-quality: \/loop-quality with no type now runs architecture, code and tests/;
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
// The first step installs v3.28.0 with that release's own installer, each step after it updates from this tree.
const over = (scope: string, updates = 1) =>
{
    const old = releaseExport('v3.28.0') ?? ROOT;
    return { plugins: PLUGINS, seed: [installerOf(old), ...Array<string>(updates).fill(installerOf(ROOT))], source: [old, ...Array<string>(updates).fill(ROOT)],
        args: [['--scope', scope], ...Array.from({ length: updates }, () => ['--scope', scope, '--installed-only'])] };
};
const namesIn = (dir: string): string[] => { try { return fs.readdirSync(dir).sort(); } catch { return []; } };
// The loops and the captures they need, wherever this scope keeps the copies.
const held = (repo: string): string[] =>
{
    const names = ['.claude/skills', '.alfred/stack/skills'].flatMap((d) => namesIn(path.join(repo, d)));
    return [...new Set(names)].filter((n) => /^(?:loop-|capture-quality$|capture-awareness$)/.test(n)).sort();
};
const drop = (repo: string, names: string[]): void =>
{
    for (const n of names) for (const d of ['.claude/skills', '.alfred/stack/skills']) fs.rmSync(path.join(repo, d, n), { recursive: true, force: true });
};
const text = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

const HELD_BEFORE: Array<[string, string[]]> = [['all three', []], ['the code loop alone', [OLD[0]!, OLD[2]!]], ['the architecture loop alone', [OLD[1]!, OLD[2]!]],
    ['the coverage loop alone', [OLD[0]!, OLD[1]!]], ['two', [OLD[2]!]], ['none', OLD]];
for (const scope of ['project', 'local', 'user'])
    for (const [label, gone] of HELD_BEFORE)
        test(`${scope} scope, a v3.28.0 with ${label} ends with loop-quality and its captures`, skipWithout('v3.28.0'), () =>
        {
            const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over(scope, 2), each: (repo, i) =>
            {
                const now = held(repo);
                if (i === 0) drop(repo, gone);
                return now;
            } });
            assert.deepStrictEqual(steps[0], BEFORE, 'the real old state');
            assert.deepStrictEqual(steps[1], AFTER, outs[1]);
            assert.deepStrictEqual(steps[2], AFTER, 'a second update changes nothing');
            assert.strictEqual(CHANGED.test(String(outs[1])), gone.length < OLD.length, 'the change of meaning is said to a project that held a loop');
            assert.doesNotMatch(String(outs[2]), CHANGED, 'said once');
        });

test('a v3.28.0 whose loops are links into the store ends with no dangling link and no old copy', skipWithout('v3.28.0'), () =>
{
    // The store is used only where git ignores .claude/skills: the sandbox repo's own exclude file says so before the install.
    const look = (repo: string) =>
    {
        const skills = path.join(repo, '.claude', 'skills');
        const links = namesIn(skills).filter((n) => fs.lstatSync(path.join(skills, n)).isSymbolicLink());
        return { links, dangling: links.filter((n) => !fs.existsSync(path.join(skills, n))), skills: namesIn(skills), store: namesIn(path.join(repo, '.alfred', 'stack', 'skills')) };
    };
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2), each: look,
        prepare: (repo) => { fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '/.claude/skills\n'); } });
    const [before, after, again] = [steps[0]!, steps[1]!, steps[2]!];
    for (const old of OLD) assert.ok(before.links.includes(old) && before.store.includes(old), `the real old state: ${old} is a link into the store`);
    assert.deepStrictEqual(after.dangling, [], outs[1]);
    assert.deepStrictEqual([after.skills, after.store].map((names) => names.filter((n) => OLD.includes(n))), [[], []], outs[1]);
    assert.ok(after.links.includes('loop-quality') && after.store.includes('loop-quality'), outs[1]);
    assert.deepStrictEqual(again, after, 'a second update changes nothing');
});

test('user\'s own work is kept: docs, prompts, overrides, a file that names the old command', skipWithout('v3.28.0'), () =>
{
    const files = { '.alfred/docs/quality/CODE-ASSESSMENT.md': 'As of: main@abcdef1\n', '.alfred/docs/quality/loops/1.mine.md': 'my prompt\n', '.alfred/docs/quality/loops/DECISIONS.md': 'kept\n' };
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('project'), each: (repo, i) =>
    {
        const settings = path.join(repo, '.claude', 'settings.json');
        if (i === 0)
        {
            for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), body); }
            const json = JSON.parse(text(settings) || '{}');
            fs.writeFileSync(settings, JSON.stringify({ ...json, skillOverrides: { [OLD[0]!]: 'off', mine: 'off' }, myKey: 1 }));
            fs.appendFileSync(path.join(repo, 'AGENTS.md'), '\nRun /loop-code-quality src weekly.\n');
        }
        return { docs: Object.keys(files).map((rel) => text(path.join(repo, rel))), settings: JSON.parse(text(settings) || '{}'), agents: text(path.join(repo, 'AGENTS.md')) };
    } });
    const after = steps[1]!;
    assert.deepStrictEqual(after.docs, Object.values(files));
    assert.deepStrictEqual([after.settings.skillOverrides, after.settings.myKey], [{ mine: 'off' }, 1]);
    assert.match(String(outs[1]), /loop-architecture-quality \('off'\) not carried - loop-quality holds three parts/);
    // The project's own file is named, never written: /alfred-code:update shows the line and re-spells it on a yes.
    assert.match(after.agents, /Run \/loop-code-quality src weekly\./);
    assert.match(String(outs[1]), /AGENTS\.md is yours and names 1 old stack name\(s\) \(loop-code-quality\)/);
});

for (const [label, note] of [['', ''], [' with an edit', '\nmy note\n']] as const)
    test(`the code loop v2.4.0 shipped as loop-quality${label} is replaced, and the change of meaning is said once`, skipWithout('v2.4.0'), () =>
    {
        const old = releaseExport('v2.4.0') ?? ROOT;
        const { steps, outs } = seedRun(['install', 'update', 'update'], `${SEL}skill loop-quality\n`, { ...over('project', 2), env: { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' },
            seed: [old, ROOT, ROOT].map(installerOf), source: [old, ROOT, ROOT], each: (repo, i) =>
            {
                const file = path.join(repo, '.claude', 'skills', 'loop-quality', 'SKILL.md');
                const now = text(file);
                if (i === 0) fs.appendFileSync(file, note);
                return now;
            } });
        assert.match(String(steps[0]), /the code-quality loop/, 'the real old copy');
        assert.deepStrictEqual(outs.map((out) => CHANGED.test(String(out))), [false, true, false], outs.join('\n=====\n'));
        if (!note) assert.match(String(steps[1]), /quality-run\.js/);
    });

test('a skill of the project\'s own named loop-quality stays, and the log says what to do', skipWithout('v3.28.0'), () =>
{
    const mine = '---\nname: loop-quality\n---\nmy own loop\n';
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('project'), each: (repo, i) =>
    {
        const file = path.join(repo, '.claude', 'skills', 'loop-quality', 'SKILL.md');
        if (i === 0) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, mine); }
        return text(file);
    } });
    assert.strictEqual(steps[1], mine);
    assert.match(String(outs[1]), /skill kept: loop-quality - a project skill of that name the stamp does not record/);
});

// Old copies that stay, because git tracks them or a person edited them: the change of meaning is still said once.
// settings.local.json stays out of git by the fixture's own line: where git tracks it the installer writes no settings,
// and only some machines ignore it for every repository.
const commit = (repo: string): void =>
{
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '\n.claude/settings.local.json\n');
    for (const args of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'a']])
        execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
};
const edit = (repo: string): void => { for (const old of OLD) fs.appendFileSync(path.join(repo, '.claude', 'skills', old, 'SKILL.md'), '\nmy note\n'); };
for (const [label, keep, why] of [['git tracks', commit, 'tracked in git'], ['a person edited', edit, 'edited since the stack wrote it']] as const)
    test(`a v3.28.0 whose old loops ${label} keeps them beside loop-quality and hears the change once`, skipWithout('v3.28.0'), () =>
    {
        const { steps, outs } = seedRun(['install', 'update', 'update', 'update'], SEL, { ...over('project', 3), each: (repo, i) => { if (i === 0) keep(repo); return held(repo); } });
        for (const now of steps.slice(1)) assert.deepStrictEqual(now, ['capture-awareness', 'capture-quality', ...OLD, 'loop-quality'].sort(), outs[1]);
        for (const old of OLD) assert.match(String(outs[1]), new RegExp(`skill kept[^\\n]*${why}[^\\n]*${old}|skill kept: ${old} [^\\n]*${why}`), old);
        assert.deepStrictEqual(outs.slice(1).map((out) => CHANGED.test(String(out))), [true, false, false], outs.join('\n=====\n'));
    });

// With the project's own skill under the new name the stack's loop is not installed, so `/loop-quality code` means nothing here.
test('beside a project\'s own loop-quality the change of meaning is not said, and the log names the missing loop', skipWithout('v3.28.0'), () =>
{
    const { outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2), each: (repo, i) =>
    {
        const file = path.join(repo, '.claude', 'skills', 'loop-quality', 'SKILL.md');
        if (i === 0) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '---\nname: loop-quality\n---\nmy own loop\n'); }
    } });
    for (const out of outs.slice(1))
    {
        assert.doesNotMatch(String(out), CHANGED);
        assert.match(String(out), /skill kept: loop-quality - a project skill of that name the stamp does not record.*is not installed here/);
    }
});

// THE OVERRIDES AND THE ROWS that name an old loop. Each row starts from a v3.28.0 with all three switched off.
const OFF = Object.fromEntries(OLD.map((n) => [n, 'off']));
const settingsOf = (repo: string) => JSON.parse(text(path.join(repo, '.claude', 'settings.json')) || '{}') as { skillOverrides?: Record<string, string>; permissions?: Record<string, string[]> };
const plantSettings = (repo: string, extra: Record<string, string[]> = {}): void =>
{
    const json = settingsOf(repo);
    const permissions = { ...json.permissions };
    for (const [key, rows] of Object.entries(extra)) permissions[key] = [...(permissions[key] ?? []), ...rows];
    fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ ...json, permissions, skillOverrides: { ...OFF } }));
};
const plantOwn = (repo: string, name: string): void =>
{
    const file = path.join(repo, '.claude', 'skills', name, 'SKILL.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `---\nname: ${name}\n---\nmy own loop\n`);
};
const overridesAfter = (before: (repo: string) => void) =>
{
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2), each: (repo, i) =>
    {
        if (i === 0) before(repo);
        return settingsOf(repo).skillOverrides ?? {};
    } });
    return { after: steps[1], again: steps[2], outs: outs.map(String) };
};

test('a project\'s own loop-quality is never switched off by the old loops\' keys', skipWithout('v3.28.0'), () =>
{
    const { after, again, outs } = overridesAfter((repo) => { plantOwn(repo, 'loop-quality'); plantSettings(repo); });
    assert.deepStrictEqual([after, again], [{}, {}], outs[1]);
    assert.doesNotMatch(outs[1]!, /re-keyed/);
    for (const old of OLD) assert.match(outs[1]!, new RegExp(`skillOverrides ${old} \\('off'\\) dropped - loop-quality is the project's own skill`), old);
    // Nothing is called adopted that is not installed.
    assert.doesNotMatch(outs[2]!, /adopting skill loop-quality/);
});

test('switched-off loops that stay in git keep their keys, and the value still reaches loop-quality', skipWithout('v3.28.0'), () =>
{
    const { after, again, outs } = overridesAfter((repo) => { plantSettings(repo); commit(repo); });
    assert.deepStrictEqual([after, again], [{ ...OFF, 'loop-quality': 'off' }, { ...OFF, 'loop-quality': 'off' }], outs[1]);
});

test('an own loop under an old name keeps its key, and is not called the old command\'s heir', skipWithout('v3.28.0'), () =>
{
    const { after, outs } = overridesAfter((repo) => { plantOwn(repo, 'loop-code-quality'); plantSettings(repo); });
    assert.deepStrictEqual(after, { 'loop-code-quality': 'off', 'loop-quality': 'off' }, outs[1]);
    assert.match(outs[1]!, CHANGED);
    assert.doesNotMatch(outs[1]!, /is the old \/loop-code-quality/);
});

test('a permission row that names an old loop is named with its new spelling, and left as it is', skipWithout('v3.28.0'), () =>
{
    const rows = { deny: [`Skill(${OLD[2]})`], allow: [`Skill(${OLD[1]}:*)`], ask: [`Skill(${OLD[0]})`] };
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('project'), each: (repo, i) =>
    {
        if (i === 0) plantSettings(repo, rows);
        return settingsOf(repo).permissions ?? {};
    } });
    for (const [key, held] of Object.entries(rows)) for (const row of held)
    {
        assert.ok(steps[1]![key]?.includes(row), `${key} keeps ${row}`);
        assert.ok(String(outs[1]).includes(`permissions.${key} holds ${row}`), `${row} is named: ${outs[1]}`);
        assert.ok(String(outs[1]).includes(row.replace(/loop-[a-z-]+/, 'loop-quality')), `${row} has its new spelling`);
    }
});

// A project's own skill is its own at every scope, the one where the stack's copies live outside `.claude/skills` included.
for (const scope of ['project', 'local', 'user'])
    test(`${scope} scope: an own loop-quality gets no key, no heir line and no 'adopting' through three updates`, skipWithout('v3.28.0'), () =>
    {
        const { steps, outs } = seedRun(['install', 'update', 'update', 'update'], SEL, { ...over(scope, 3), each: (repo, i) =>
        {
            if (i === 0) { plantOwn(repo, 'loop-quality'); plantSettings(repo); }
            return ['settings.json', 'settings.local.json'].map((f) => (JSON.parse(text(path.join(repo, '.claude', f)) || '{}') as { skillOverrides?: Record<string, string> }).skillOverrides?.['loop-quality'] ?? null);
        } });
        for (const now of steps.slice(1)) assert.deepStrictEqual(now, [null, null], outs.join('\n=====\n'));
        for (const out of outs.slice(1).map(String))
        {
            assert.doesNotMatch(out, CHANGED);
            assert.doesNotMatch(out, /adopting skill loop-quality|set as loop-quality|re-keyed loop-quality/);
        }
    });

test('local scope: an own loop under an old name keeps its key, and is not called the old command\'s heir', skipWithout('v3.28.0'), () =>
{
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('local'), each: (repo, i) =>
    {
        if (i === 0) { fs.rmSync(path.join(repo, '.claude', 'skills', 'loop-code-quality'), { recursive: true, force: true }); plantOwn(repo, 'loop-code-quality'); plantSettings(repo); }
        return settingsOf(repo).skillOverrides ?? {};
    } });
    assert.strictEqual(steps[1]!['loop-code-quality'], 'off', outs[1]);
    assert.match(String(outs[1]), CHANGED);
    assert.doesNotMatch(String(outs[1]), /is the old \/loop-code-quality/);
});

test('a key for loop-quality that the person deletes stays deleted', skipWithout('v3.28.0'), () =>
{
    const { steps, outs } = seedRun(['install', 'update', 'update', 'update'], SEL, { ...over('project', 3), each: (repo, i) =>
    {
        if (i === 0) { plantSettings(repo); commit(repo); }
        const held = settingsOf(repo).skillOverrides ?? {};
        if (i === 1) { const json = settingsOf(repo); delete json.skillOverrides!['loop-quality']; fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify(json)); }
        return held;
    } });
    assert.strictEqual(steps[1]!['loop-quality'], 'off', outs[1]);
    for (const now of steps.slice(2)) assert.deepStrictEqual(now, OFF, outs[2]);
});

test('a permission row for a skill that stays on disk is not called renamed', skipWithout('v3.28.0'), () =>
{
    const { outs } = seedRun(['install', 'update'], SEL, { ...over('project'), each: (repo, i) => { if (i === 0) { plantOwn(repo, 'loop-code-quality'); plantSettings(repo, { deny: ['Skill(loop-code-quality)'] }); } } });
    assert.doesNotMatch(String(outs[1]), /holds Skill\(loop-code-quality\)/);
});

test('a fresh install that picks nothing of quality still holds the loop and its captures', () =>
{
    const { steps } = seedRun(['install'], SEL, { plugins: PLUGINS, args: [['--scope', 'project']], each: held });
    assert.deepStrictEqual(steps[0], AFTER);
});
