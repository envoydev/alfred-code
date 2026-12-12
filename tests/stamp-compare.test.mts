import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'stamp-compare.js');

interface RunResult
{
    out: string;
    code: number;
}

// Every root makeDirs makes, removed once the file's tests end.
const ROOTS: string[] = [];
test.after(() => { for (const root of ROOTS) fs.rmSync(root, { recursive: true, force: true }); });

function makeDirs({ stamp, releaseSource, fixture }: { stamp: string | null; releaseSource: string | null; fixture?: object }): { snap: string; stampFile: string; fixtureFile: string }
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stampcmp-'));
    ROOTS.push(root);
    const snap = path.join(root, 'repo');
    fs.mkdirSync(snap, { recursive: true });
    if (releaseSource !== null) fs.writeFileSync(path.join(snap, 'RELEASE-SOURCE'), releaseSource);
    const stampFile = path.join(root, 'alfred-code.stamp');
    if (stamp !== null) fs.writeFileSync(stampFile, stamp);
    const fixtureFile = path.join(root, 'compare.json');
    if (fixture) fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
    return { snap, stampFile, fixtureFile };
}

function failedRun(e: unknown): RunResult
{
    assert.ok(typeof e === 'object' && e !== null && 'stdout' in e && 'status' in e, 'the script ran and exited non-zero');
    return { out: String(e.stdout), code: Number(e.status) };
}

function run(args: string[]): RunResult
{
    try { return { out: execFileSync('node', [SCRIPT, ...args], { encoding: 'utf8' }), code: 0 }; }
    catch (e) { return failedRun(e); }
}

const FIXTURE = { files: [
    { status: 'modified', filename: 'stack/skills/csharp/SKILL.md' },
    { status: 'removed', filename: 'stack/rules/web-conventions.md' },
    { status: 'renamed', filename: 'stack/agents/new-seat.md', previous_filename: 'stack/agents/old-seat.md' },
    { status: 'modified', filename: 'README.md' },                       // outside stack paths - filtered out
    { status: 'modified', filename: 'scripts/lint-skills.mts' },          // outside stack paths - filtered out
] };

test('emits version delta + filtered status lines, renames carry the old path', () => {
    const { snap, stampFile, fixtureFile } = makeDirs({
        stamp: 'sha: aaa111\nversion: 0.2.17\n',
        releaseSource: 'sha: bbb222\nversion: 0.2.19\n',
        fixture: FIXTURE,
    });
    const { out, code } = run(['--snapshot', snap, '--stamp', stampFile, '--fixture', fixtureFile]);
    assert.strictEqual(code, 0);
    const lines = out.trim().split('\n');
    assert.strictEqual(lines[0], 'version: 0.2.17 -> 0.2.19');
    assert.strictEqual(lines[1], 'base: aaa111 head: bbb222');
    assert.deepStrictEqual(lines.slice(2), [
        'modified\tstack/skills/csharp/SKILL.md',
        'removed\tstack/rules/web-conventions.md',
        'renamed\tstack/agents/new-seat.md\t<- stack/agents/old-seat.md',
    ]);
});

test('no stamp -> version unknown, no-stamp line, exit 2 (refresh-only signal)', () => {
    const { snap, stampFile } = makeDirs({ stamp: null, releaseSource: 'sha: bbb222\nversion: 0.2.19\n' });
    const { out, code } = run(['--snapshot', snap, '--stamp', stampFile]);
    assert.strictEqual(code, 2);
    assert.match(out, /^version: unknown$/m);
    assert.match(out, /^no-stamp$/m);
});

test('same sha both sides -> empty diff, no network, exit 0', () => {
    const { snap, stampFile } = makeDirs({
        stamp: 'sha: same999\nversion: 0.2.19\n',
        releaseSource: 'sha: same999\nversion: 0.2.19\n',
    });
    const { out, code } = run(['--snapshot', snap, '--stamp', stampFile]);
    assert.strictEqual(code, 0);
    assert.strictEqual(out.trim().split('\n').length, 2);   // version + base lines only
});

test('300-file fixture leads with TRUNCATED', () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ status: 'modified', filename: `stack/skills/s${i}/SKILL.md` }));
    const { snap, stampFile, fixtureFile } = makeDirs({
        stamp: 'sha: aaa111\nversion: 0.2.17\n',
        releaseSource: 'sha: bbb222\nversion: 0.2.19\n',
        fixture: { files },
    });
    const { out } = run(['--snapshot', snap, '--stamp', stampFile, '--fixture', fixtureFile]);
    assert.match(out.trim().split('\n')[2] ?? '', /^TRUNCATED - /);
});

// A plugin-cache snapshot carries no RELEASE-SOURCE and no .git: its plugin version tag is the head,
// the same revision the installer stamps from it.
test('a snapshot with no RELEASE-SOURCE and no git compares from its plugin version tag', () => {
    const { snap, stampFile, fixtureFile } = makeDirs({ stamp: 'sha: v1.2.0\nversion: 1.2.0\n', releaseSource: null, fixture: FIXTURE });
    fs.mkdirSync(path.join(snap, 'setup-plugin', '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(snap, 'setup-plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '1.3.0' }));
    const { out, code } = run(['--snapshot', snap, '--stamp', stampFile, '--fixture', fixtureFile]);
    assert.strictEqual(code, 0, out);
    assert.match(out, /^version: 1\.2\.0 -> 1\.3\.0$/m);
    assert.match(out, /^base: v1\.2\.0 head: v1\.3\.0$/m);
    assert.match(out, /^modified\tstack\/skills\/csharp\/SKILL\.md$/m);
});

// No RELEASE-SOURCE, git HEAD or version tag: no head to compare, so the refresh-only signal, never a request for '<sha>...undefined'.
test('a snapshot with no head revision is compare-unreachable and reads no compare', () => {
    const { snap, stampFile, fixtureFile } = makeDirs({ stamp: 'sha: aaa111\nversion: 0.2.60\n', releaseSource: null, fixture: FIXTURE });
    const { out, code } = run(['--snapshot', snap, '--stamp', stampFile, '--fixture', fixtureFile]);
    assert.strictEqual(code, 3, out);
    assert.match(out, /^compare-unreachable$/m);
    assert.doesNotMatch(out, /^modified\t/m, 'the fixture stands in for the API and is never read');
});

// The commands branch on exit 2 = no-stamp; a usage error must never masquerade as that signal.
test('usage error exits 1 and prints no signal line', () => {
    const { out, code } = run([]);
    assert.strictEqual(code, 1);
    assert.ok(!/no-stamp|compare-unreachable/.test(out || ''), 'no signal line on a usage error');
});

// configure runs the compare with no --stamp: the default reads the project's .claude/alfred-code.stamp.
test('the default --stamp reads .claude/alfred-code.stamp in the working directory', () => {
    const { snap, stampFile } = makeDirs({ stamp: null, releaseSource: 'sha: same999\nversion: 2.0.0\n' });
    const project = path.dirname(stampFile);   // the temp root: a project whose .claude holds the stamp
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'alfred-code.stamp'), 'sha: same999\nversion: 1.3.0\n');
    let dflt: RunResult;
    try { dflt = { out: execFileSync('node', [SCRIPT, '--snapshot', snap], { encoding: 'utf8', cwd: project }), code: 0 }; }
    catch (e) { dflt = failedRun(e); }
    assert.strictEqual(dflt.code, 0, dflt.out);
    assert.match(dflt.out, /^version: 1\.3\.0 -> 2\.0\.0$/m);
    fs.rmSync(project, { recursive: true, force: true });
});

// --summary: one `<category>: <n> - <names>` line per category, after the status lines, by path prefix.
const SUMMARY_FIXTURE = { files: [
    { status: 'modified', filename: 'stack/skills/csharp/SKILL.md' },
    { status: 'modified', filename: 'stack/skills/csharp/references/style.md' },   // the same skill: one item
    { status: 'added', filename: 'stack/skills/web/SKILL.md' },
    { status: 'renamed', filename: 'stack/agents/new-seat.md', previous_filename: 'stack/agents/old-seat.md' },
    { status: 'modified', filename: 'stack/agents/folder-seat/folder-seat.md' },
    { status: 'removed', filename: 'stack/rules/web-conventions.md' },
    { status: 'modified', filename: 'stack/hooks/guard-secret-value.js' },
    { status: 'modified', filename: 'stack/hooks/guard-secret-value-command.mts' },
    { status: 'added', filename: 'stack/commands/walk.md' },
    { status: 'modified', filename: 'stack/scripts/run.js' },
    { status: 'modified', filename: 'templates/AGENTS.md' },
    { status: 'modified', filename: 'rules/top-level-rule.md' },                   // a top-level prefix counts the same
    { status: 'modified', filename: 'README.md' },                                  // outside stack paths: not listed, not counted
] };

function summaryRun(fixture: object, extra: string[] = ['--summary']): RunResult
{
    const { snap, stampFile, fixtureFile } = makeDirs({ stamp: 'sha: aaa111\nversion: 0.2.17\n', releaseSource: 'sha: bbb222\nversion: 0.2.19\n', fixture });
    return run(['--snapshot', snap, '--stamp', stampFile, '--fixture', fixtureFile, ...extra]);
}

test('--summary: one line per category after the status lines, items counted once, by path prefix', () => {
    const { out, code } = summaryRun(SUMMARY_FIXTURE);
    assert.strictEqual(code, 0);
    const lines = out.trim().split('\n');
    const statusLines = lines.filter((l) => l.includes('\t'));
    assert.strictEqual(statusLines.length, 12, 'every listed change keeps its status line');
    assert.strictEqual(lines.indexOf(statusLines[statusLines.length - 1] ?? '') + 1, lines.length - 7, 'the summary follows the status lines');
    assert.deepStrictEqual(lines.slice(-7), [
        'skills: 2 - csharp, web',
        'agents: 2 - new-seat, folder-seat',
        'rules: 2 - web-conventions, top-level-rule',
        'hooks: 2 - guard-secret-value, guard-secret-value-command',
        'commands: 1 - walk',
        'scripts: 1 - run',
        'other: 1 - templates/AGENTS.md',
    ]);
});

test('--summary: a category with no change prints no line, and no flag prints none at all', () => {
    const only = { files: [{ status: 'modified', filename: 'stack/skills/csharp/SKILL.md' }] };
    assert.deepStrictEqual(summaryRun(only).out.trim().split('\n').slice(2), ['modified\tstack/skills/csharp/SKILL.md', 'skills: 1 - csharp']);
    assert.ok(!/^skills: /m.test(summaryRun(only, []).out), 'no --summary, no summary line');
});

test('--summary: an empty diff, a same-sha run and no-stamp print no summary line', () => {
    assert.strictEqual(summaryRun({ files: [{ status: 'modified', filename: 'README.md' }] }).out.trim().split('\n').length, 2);
    const same = makeDirs({ stamp: 'sha: same999\nversion: 0.2.19\n', releaseSource: 'sha: same999\nversion: 0.2.19\n' });
    assert.strictEqual(run(['--snapshot', same.snap, '--stamp', same.stampFile, '--summary']).out.trim().split('\n').length, 2);
    const none = makeDirs({ stamp: null, releaseSource: 'sha: bbb222\nversion: 0.2.19\n' });
    const got = run(['--snapshot', none.snap, '--stamp', none.stampFile, '--summary']);
    assert.strictEqual(got.code, 2);
    assert.ok(!/^[a-z]+: \d+ - /m.test(got.out));
});
