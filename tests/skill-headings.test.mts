// meta/skill-headings.json and its generator: every SKILL.md heading the stack has shipped, from git history and the
// working tree, append-only - and lint check 64, which holds the current headings to it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { headingOf, headingHash, pastHeadings } from '../scripts/install/skill-headings.mts';
import { GONE } from '../scripts/install/skill-headings-constants.mts';
import * as lintSkills from '../scripts/lint-skills.mts';
import { write } from '../scripts/skill-headings.mts';

const { lintSkillHeadings } = lintSkills;

const roots: string[] = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const md = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${description}\n---\n\nbody\n`;

function repo(): { root: string; put: (rel: string, text: string) => void; commit: (msg: string) => void; git: (...a: string[]) => Buffer }
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'headings-'));
    roots.push(root);
    const git = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 't@example.invalid');
    git('config', 'user.name', 't');
    git('config', 'commit.gpgsign', 'false');
    const put = (rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    const commit = (msg: string): void => { git('add', '-A'); git('commit', '-q', '-m', msg); };
    return { root, put, commit, git };
}

test('headingOf: name and description as written, CRLF and trailing blanks dropped; null with no frontmatter or name', () =>
{
    assert.equal(headingOf(md('demo', '"Use when x."')), 'demo\n"Use when x."');
    assert.equal(headingOf('---\r\nname: demo  \r\ndescription: d \r\n---\r\nbody\r\n'), 'demo\nd');
    assert.equal(headingOf('# no frontmatter\n'), null);
    assert.equal(headingOf('---\ndescription: d\n---\n'), null);
    assert.equal(headingOf('---\nname: demo\n---\n'), 'demo\n', 'a missing description is an empty one');
});

test('the generator records every heading a shipped skill had - the old skills/ layout, history, the working tree - keeps what the file held, and drops a name no longer shipped', () =>
{
    const r = repo();
    r.put('skills/demo/SKILL.md', md('demo', 'first layout'));
    r.put('skills/gone/SKILL.md', md('gone', 'retired since'));
    r.commit('a');
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v1'));
    r.git('rm', '-q', '-r', 'skills');
    r.commit('b');
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v2'));
    r.commit('c');
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v3 uncommitted'));
    r.put('stack/skills/demo/references/SKILL.md', md('nested', 'not a skill root'));
    fs.mkdirSync(path.join(r.root, 'meta'));
    fs.writeFileSync(path.join(r.root, 'meta', 'skill-headings.json'), JSON.stringify({ skills: { demo: ['00000000deadbeef'], gone: ['00000000cafef00d'] } }));

    const res = write(r.root);
    assert.equal(res.changed, true);
    const past = pastHeadings(r.root);
    const has = (name: string, heading: string): boolean => Boolean(past.get(name)?.has(headingHash(heading)));
    for (const v of ['first layout', 'v1', 'v2', 'v3 uncommitted']) assert.ok(has('demo', `demo\n${v}`), `demo ${v}`);
    assert.ok(past.get('demo')?.has('00000000deadbeef'), 'a hash the file held stays (a shallow clone drops nothing)');
    assert.ok(!past.has('gone'), 'a name the stack no longer ships is left out - the rename and prune paths own it');
    assert.ok(!past.has('references') && !past.has('nested'), 'only <dir>/<name>/SKILL.md is a skill');
    assert.equal(write(r.root).changed, false, 'a second run writes nothing');
});

// A heading carries its own `name` line, so the dropped names' hashes need no key, and no old name is written in the file.
test('the generator keeps the headings of a skill or seat name no longer shipped, in one list with no name in it', () =>
{
    const r = repo();
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v1'));
    r.put('stack/skills/later/SKILL.md', md('later', 'dropped by the next run'));
    r.put('stack/skills/gone/SKILL.md', md('gone', 'retired since'));
    r.put('claude/agents/old-seat.md', md('old-seat', 'the first layout'));
    r.put('stack/agents/kept-seat.md', md('kept-seat', 'still shipped'));
    r.commit('a');
    r.git('rm', '-q', '-r', 'stack/skills/gone', 'claude');
    r.commit('b');
    fs.mkdirSync(path.join(r.root, 'meta'));
    fs.writeFileSync(path.join(r.root, 'meta', 'skill-headings.json'), JSON.stringify({ skills: { demo: [], unseen: ['00000000cafef00d'] }, gone: ['00000000deadbeef'] }));
    write(r.root);
    r.git('rm', '-q', '-r', 'stack/skills/later');
    write(r.root);
    const gone = pastHeadings(r.root).get(GONE);
    for (const [name, words] of [['gone', 'retired since'], ['later', 'dropped by the next run'], ['old-seat', 'the first layout']] as const)
        assert.ok(gone?.has(headingHash(`${name}\n${words}`)), name);
    for (const hash of ['00000000deadbeef', '00000000cafef00d']) assert.ok(gone?.has(hash), `a hash the file held stays: ${hash}`);
    assert.ok(!gone?.has(headingHash('kept-seat\nstill shipped')) && !gone?.has(headingHash('demo\nv1')), 'a shipped name is not on the list');
    assert.doesNotMatch(fs.readFileSync(path.join(r.root, 'meta', 'skill-headings.json'), 'utf8'), /old-seat|"gone": \{|later|unseen/);
    assert.equal(write(r.root).changed, false, 'a second run writes nothing');
});

test('lint check 64: a current heading missing from the file is a finding; a missing file is one finding', () =>
{
    const r = repo();
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v1'));
    r.commit('a');
    assert.deepEqual(lintSkillHeadings(r.root), ['meta/skill-headings.json is missing or unreadable - run `npm run skill-headings` (check 64)']);
    write(r.root);
    assert.deepEqual(lintSkillHeadings(r.root), []);
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v2'));
    assert.equal(lintSkillHeadings(r.root).length, 1);
    const [finding] = lintSkillHeadings(r.root);
    assert.ok(finding !== undefined, 'the stale heading is a finding');
    assert.match(finding, /stack\/skills\/demo\/SKILL\.md: its heading .*npm run skill-headings/);
    write(r.root);
    assert.deepEqual(lintSkillHeadings(r.root), [], 'the generator run clears it, the old heading kept');
    assert.ok(pastHeadings(r.root).get('demo')?.has(headingHash('demo\nv1')));
});

test('the generator stops on a damaged meta/skill-headings.json and leaves it as it was - a rewrite from history alone would drop the hashes a shallow clone cannot see', () =>
{
    const r = repo();
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v1'));
    r.commit('a');
    const file = path.join(r.root, 'meta', 'skill-headings.json');
    for (const damaged of ['{ not json', '{"skills": ["00000000deadbeef"]}', '{"skills": {"demo": "00000000deadbeef"}}'])
    {
        r.put('meta/skill-headings.json', damaged);
        assert.throws(() => write(r.root), /meta[\\/]skill-headings\.json/, damaged);
        assert.equal(fs.readFileSync(file, 'utf8'), damaged, 'the damaged file is left for a person to fix');
    }
});

test('the CLI writes the file under --root, and a --root with no path stops before any read', () =>
{
    const r = repo();
    r.put('stack/skills/demo/SKILL.md', md('demo', 'v1'));
    r.commit('a');
    const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'skill-headings.mts'), ...args], { encoding: 'utf8' });
    const done = cli('--root', r.root);
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /^wrote meta[\\/]skill-headings\.json - 1 skill names, 1 headings$/m);
    const bare = cli('--root');
    assert.notEqual(bare.status, 0);
    assert.match(bare.stderr, /skill-headings: --root needs a path/);
});

// The real file: the pre-2.1.2 javascript heading (a ~720-char description, the shape 42 unrecorded copies in two
// installs still held on 2026-10-16) is in it, so update takes such a copy over.
test('the shipped file holds a pre-cap heading the installs still carry, and every current heading', () =>
{
    const past = pastHeadings(path.join(import.meta.dirname, '..'));
    const old = execOld();
    if (old)
    {
        const heading = headingOf(old);
        assert.ok(heading !== null, 'the pre-cap javascript file has a heading');
        assert.ok(past.get('javascript')?.has(headingHash(heading)), 'the pre-cap javascript heading');
    }
    assert.deepEqual(lintSkillHeadings(), []);
});

function execOld(): string | null
{
    try { return execFileSync('git', ['-C', path.join(import.meta.dirname, '..'), 'show', '70fdd7c7^:stack/skills/javascript/SKILL.md'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { return null; }   // a shallow clone has no such commit: the seed test carries the heading itself
}
