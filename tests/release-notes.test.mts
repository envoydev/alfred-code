// scripts/install/release-notes.js - the update-history sections an update owes THIS install, by the stamp's version
// (audit 2026-10-20 C15: the whole release history rode every update's body, for installs long past it).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { compareVersions, sectionsOf, owed } from '../scripts/install/release-notes-command.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'install', 'release-notes.js');
const HISTORY = path.join(import.meta.dirname, '..', 'setup-plugin', 'references', 'update-history.md');
const MD = ['# notes', '', 'intro text', '', '## in 2.0.0 - a', 'body a', '', '## after 2.1.0 - b', 'body b', '',
    '## in 2.2.0 - c', 'body c', '', '## table - names', '| was | now |', ''].join('\n');
const dirs: string[] = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'release-notes-')); dirs.push(d); return d; };
const titles = (list: ReturnType<typeof owed>): (string | undefined)[] => list.map((s) => s.text.split('\n')[0]);

test('compareVersions: numeric triples, a missing version reads as the oldest', () =>
{
    assert.equal(compareVersions('2.10.0', '2.9.9'), 1);
    assert.equal(compareVersions('2.4.0', '2.4.0'), 0);
    assert.equal(compareVersions('', '1.0.0'), -1);
    assert.equal(compareVersions('2.5.0-rc.1', '2.5.0'), 0, 'a pre-release suffix is ignored');
});

test('owed: `in` is owed below its version, `after` at or below it, the table only on ask, an unknown stamp owes every dated one', () =>
{
    const s = sectionsOf(MD);
    assert.deepEqual(s.map((x) => x.kind), ['in', 'after', 'in', 'table'], 'the intro before the first heading is no section');
    assert.deepEqual(titles(owed(s, '1.9.0')), ['## in 2.0.0 - a', '## after 2.1.0 - b', '## in 2.2.0 - c']);
    assert.deepEqual(titles(owed(s, '2.0.0')), ['## after 2.1.0 - b', '## in 2.2.0 - c'], 'at 2.0.0 the 2.0.0 section is past');
    assert.deepEqual(titles(owed(s, '2.1.0')), ['## after 2.1.0 - b', '## in 2.2.0 - c'], 'at 2.1.0 the after-2.1.0 section is still owed');
    assert.deepEqual(titles(owed(s, '2.1.1')), ['## in 2.2.0 - c']);
    assert.deepEqual(titles(owed(s, '2.2.0')), []);
    assert.deepEqual(titles(owed(s, '')), ['## in 2.0.0 - a', '## after 2.1.0 - b', '## in 2.2.0 - c'], 'a legacy install owes every dated section');
    assert.deepEqual(titles(owed(s, 'garbage')), titles(owed(s, '')));
    assert.deepEqual(titles(owed(s, '9.0.0', { table: true })), ['## table - names']);
});

test('the CLI reads the stamp\'s version, prints only what is owed, and says so when nothing is', () =>
{
    const dir = tmp();
    const file = path.join(dir, 'h.md');
    fs.writeFileSync(file, MD);
    const run = (...a: string[]) => execFileSync(process.execPath, [SCRIPT, '--file', file, ...a], { encoding: 'utf8' });
    fs.mkdirSync(path.join(dir, '.claude'));
    fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.1.0\nsha: abc\n');
    const out = run('--root', dir);
    assert.match(out, /^release notes since 2\.1\.0: 2 section\(s\)/);
    assert.match(out, /body b/);
    assert.match(out, /body c/);
    assert.doesNotMatch(out, /body a|\| was \|/);
    assert.match(run('--since', '2.2.0'), /^release notes: none owed since 2\.2\.0/);
    fs.rmSync(path.join(dir, '.claude', 'alfred-code.stamp'));
    assert.match(run('--root', dir), /^release notes since no recorded version: 3 section\(s\)/, 'no stamp owes every dated section');
    assert.match(execFileSync(process.execPath, [SCRIPT, '--file', path.join(dir, 'missing.md'), '--since', '1.0.0'], { encoding: 'utf8' }),
        /^release notes: unreadable \(ENOENT\)/, 'an unreadable file is one line and exit 0');
});

test('the shipped history: every heading places, the newest release owes nothing, and an old install owes every dated one', () =>
{
    const s = sectionsOf(fs.readFileSync(HISTORY, 'utf8'));
    const dated = s.filter((x) => x.kind !== 'table');
    assert.ok(dated.length >= 5 && s.some((x) => x.kind === 'table'));
    assert.deepEqual(owed(s, '1.0.0').length, dated.length);
    assert.deepEqual(owed(s, '99.0.0'), []);
    const versions = dated.map((x) => x.version);
    assert.deepEqual([...versions].sort(compareVersions), versions, 'sections run oldest first');
});

// The long hop (2026-12-28): Claude Code cuts a command's output at about 30,000 characters, and the notes share the
// update's one command with the workspace plan, so past 18,000 they print short.
const LIMIT = 18000;
const printed = (md: string, ...extra: string[]): { file: string; out: string } =>
{
    const file = path.join(tmp(), 'h.md');
    fs.writeFileSync(file, md);
    return { file, out: execFileSync(process.execPath, [SCRIPT, '--file', file, '--since', '1.0.0', ...extra], { encoding: 'utf8' }) };
};
const section = (name: string, ...paragraphs: string[]): string => `## in 2.0.0 - ${name}\n\n${paragraphs.join('\n\n')}`;
const lastLine = (chars: number, file: string, headings = 0): string =>
    `release notes: shortened from ${chars} characters${headings ? `, ${headings} section(s) as a heading alone` : ''} - Read the whole text of a heading in ${file}`;
// Two sections whose texts, with the blank line between them, are `total` characters.
const pair = (total: number): string[] =>
{
    const first = section('a', 'first a', 'detail a', 'What you do after the update: nothing.');
    const head = section('b', 'first b', '');
    return [first, `${head}${'x'.repeat(total - first.length - 2 - head.length)}`];
};

test('short form: at 18,000 characters the sections print whole, byte for byte', () =>
{
    const [a, b] = pair(LIMIT) as [string, string];
    assert.equal(`${a}\n\n${b}`.length, LIMIT);
    assert.equal(printed(`${a}\n\n${b}\n`).out, `release notes since 1.0.0: 2 section(s)\n\n${a}\n\n${b}\n`);
});

test('short form: one over prints heading, first paragraph and what you do, then says where the whole text is', () =>
{
    const [a, b] = pair(LIMIT + 1) as [string, string];
    const { file, out } = printed(`${a}\n\n${b}\n`);
    assert.equal(out, 'release notes since 1.0.0: 2 section(s)\n\n## in 2.0.0 - a\n\nfirst a\n\nWhat you do after the update: nothing.\n\n' +
        `## in 2.0.0 - b\n\nfirst b\n\n${lastLine(LIMIT + 1, file)}\n`);
});

test('short form: a first paragraph that is a list stays whole, and a what-you-do first paragraph prints once', () =>
{
    const list = section('list', '- one\n- two\n  still two', 'detail'.repeat(4000));
    const only = section('only', 'What you do after the update: restart.', 'more detail');
    const { out } = printed(`${list}\n\n${only}\n`);
    assert.ok(out.includes('## in 2.0.0 - list\n\n- one\n- two\n  still two\n\n## in 2.0.0 - only\n\nWhat you do after the update: restart.\n\nrelease notes: shortened'), out.slice(0, 400));
    assert.equal(out.split('restart.').length, 2);
});

test('short form: a kept paragraph that ends in a colon keeps what it announces', () =>
{
    const first = section('colon', '**These now ask:**', '- one\n- two', 'detail'.repeat(4000));
    const chain = section('chain', 'intro:', 'then:', '- three', 'detail', 'What you do after the update: run these:', '- four', 'last detail');
    const { out } = printed(`${first}\n\n${chain}\n`);
    assert.ok(out.includes('## in 2.0.0 - colon\n\n**These now ask:**\n\n- one\n- two\n\n## in 2.0.0 - chain\n\nintro:\n\nthen:\n\n- three\n\n' +
        'What you do after the update: run these:\n\n- four\n\nrelease notes: shortened'), out.slice(0, 500));
});

test('short form: the hop from 3.28.0 keeps every section\'s first paragraph', () =>
{
    const out = execFileSync(process.execPath, [SCRIPT, '--since', '3.28.0'], { encoding: 'utf8' });
    assert.doesNotMatch(out, /as a heading alone/);
    for (const s of owed(sectionsOf(fs.readFileSync(HISTORY, 'utf8')), '3.28.0'))
        assert.ok(out.includes(s.text.split(/\n[ \t]*\n/).slice(0, 2).join('\n\n')), s.text.split('\n')[0]);
});

// A workspace root (2026-12-28): a 3.28.0 walk text cats the workspace plan and update-workspace.md, 24,803 characters for
// three children, into the same command, so there the notes print as headings and say where to read the rest.
const WORKSPACE = path.join(import.meta.dirname, '..', 'scripts', 'workspace.js');
const ROOT_REST = 24_803;
const stamped = (dir: string): string =>
{
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 3.28.0\nsha: abc\n');
    return dir;
};
// A stamped root with one child joined through the writer the walk uses.
const workspace = (): { root: string; child: string } =>
{
    const root = stamped(tmp());
    const child = stamped(path.join(root, 'web'));
    for (const dir of [root, child]) execFileSync('git', ['init', '-q', dir]);
    execFileSync(process.execPath, [WORKSPACE, 'register', '--root', child, '--parent', '..'], { encoding: 'utf8' });
    return { root, child };
};
const notes = (root: string, env: Record<string, string> = {}): string =>
    execFileSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8', env: { ...process.env, ...env } });
const plain = (): string => execFileSync(process.execPath, [SCRIPT, '--since', '3.28.0'], { encoding: 'utf8' });

test('a workspace root: every heading, then one line that names where to read, within what the rest of the command leaves', () =>
{
    const out = notes(workspace().root);
    const history = fs.readFileSync(HISTORY, 'utf8').replace(/\r\n/g, '\n').split('\n');
    const due = owed(sectionsOf(history.join('\n')), '3.28.0');
    const lines = out.trimEnd().split('\n');
    for (const s of due) assert.ok(lines.includes(s.text.split('\n')[0] as string), s.text.split('\n')[0]);
    const alone = due.filter((s) => !out.includes(s.text.split(/\n[ \t]*\n/).slice(0, 2).join('\n\n'))).length;
    assert.ok(alone > 0);
    assert.equal(lines.at(-1), `release notes: a workspace root prints ${alone} of ${due.length} section(s) as a heading alone - Read ${HISTORY} from line ` +
        `${history.indexOf(due[0]?.text.split('\n')[0] as string) + 1} before step 3 and before the close reports them`);
    assert.ok(out.length < 3200, `${out.length}`);
    assert.ok(out.length + ROOT_REST < 28_000, `${out.length + ROOT_REST}`);
});

test('a workspace root whose one listed child is gone prints the same way', () =>
{
    const { root, child } = workspace();
    fs.rmSync(child, { recursive: true, force: true });
    assert.match(notes(root), /\nrelease notes: a workspace root prints \d+ of \d+ /);
});

test('no child to cascade to: a project alone, a joined child, the switch off and a garbled record print the plain form', () =>
{
    const want = plain();
    assert.equal(notes(stamped(tmp())), want, 'alone');
    const { root, child } = workspace();
    assert.equal(notes(child), want, 'a joined child');
    assert.equal(notes(root, { ALFRED_CODE_WORKSPACE: '0' }), want, 'workspace off');
    fs.writeFileSync(path.join(root, '.alfred', 'workspace.json'), '{ not json');
    assert.equal(notes(root), want, 'garbled');
});

// The other lines the walk's grep prints the cascade's text for: a project not joined yet, an install in a plain
// subfolder, and a folder an earlier release left.
for (const [name, add] of [
    ['an unjoined project below', (root: string) => execFileSync('git', ['init', '-q', stamped(path.join(root, 'web'))])],
    ['a nested install', (root: string) => stamped(path.join(root, 'web'))],
    ['a legacy install', (root: string) => { fs.mkdirSync(path.join(root, 'web', '.claude'), { recursive: true }); fs.writeFileSync(path.join(root, 'web', '.claude', 'old.stamp'), ''); }],
] as const)
{
    test(`a workspace root with ${name} prints the same way`, () =>
    {
        const root = stamped(tmp());
        execFileSync('git', ['init', '-q', root]);
        add(root);
        assert.match(notes(root), /\nrelease notes: a workspace root prints \d+ of \d+ /);
    });
}

const ROOT_LIMIT = 2700;

test('a workspace root: headings that fill the limit print, one over prints the count and where to read alone', () =>
{
    const { root } = workspace();
    const file = path.join(tmp(), 'history.md');
    const head = (length: number): string => `## in 9.0.0 - ${'h'.repeat(length - '## in 9.0.0 - '.length)}`;
    const run = (second: number): string =>
    {
        fs.writeFileSync(file, `${head(1349)}\n\n${'x'.repeat(3000)}\n\n${head(second)}\n\n${'x'.repeat(3000)}\n`);
        return execFileSync(process.execPath, [SCRIPT, '--root', root, '--file', file], { encoding: 'utf8' });
    };
    const top = 'release notes since 3.28.0: 2 section(s)\n\n';
    const read = `Read ${file} from line 1 before step 3 and before the close reports them\n`;
    assert.equal(run(ROOT_LIMIT - 2 - 1349), `${top}${head(1349)}\n\n${head(1349)}\n\nrelease notes: a workspace root prints 2 of 2 section(s) as a heading alone - ${read}`);
    assert.equal(run(ROOT_LIMIT - 1 - 1349), `${top}release notes: a workspace root prints none of the 2 section(s) here - ${read}`);
});

test('short form: a code fence with a blank line in it stays whole', () =>
{
    const fence = '```sh\none\n\ntwo\n```';
    const { out } = printed(`${section('fence', 'run:', fence, 'detail'.repeat(4000))}\n`);
    assert.ok(out.includes(`## in 2.0.0 - fence\n\nrun:\n\n${fence}\n\nrelease notes: shortened`), out.slice(0, 300));
});

test('short form: far over, the oldest sections are a heading alone and the newest stay short', () =>
{
    const all = Array.from({ length: 100 }, (_, i) => section(`n${i}`, `first ${i} ${'y'.repeat(500)}`, 'detail'));
    const { file, out } = printed(`${all.join('\n\n')}\n`);
    const lines = out.trimEnd().split('\n');
    const whole = all.join('\n\n').length;
    const alone = all.filter((_, i) => !out.includes(`first ${i} `)).length;
    assert.ok(alone > 0 && alone < 100);
    assert.equal(lines.at(-1), lastLine(whole, file, alone));
    for (let i = 0; i < 100; i++)
    {
        assert.ok(lines.includes(`## in 2.0.0 - n${i}`), `heading n${i}`);
        assert.equal(out.includes(`first ${i} `), i >= alone, `section n${i}`);
    }
    const body = lines.slice(1, -1).join('\n').trim();
    assert.ok(body.length <= LIMIT, `${body.length}`);
    // as few headings alone as fit: the newest of them, short again, would pass the limit
    assert.ok(body.length + `\n\nfirst ${alone - 1} ${'y'.repeat(500)}`.length > LIMIT);
});

test('short form: the table prints whole and does not count', () =>
{
    const table = `## table - names\n\n${'| was | now |\n'.repeat(1500).trimEnd()}`;
    const small = section('a', 'first a', 'detail a');
    assert.equal(printed(`${small}\n\n${table}\n`, '--table').out, `release notes since 1.0.0: 2 section(s)\n\n${small}\n\n${table}\n`);
    const [a, b] = pair(LIMIT + 1) as [string, string];
    const { file, out } = printed(`${a}\n\n${b}\n\n${table}\n`, '--table');
    assert.ok(out.includes(`\n\n${table}\n\n${lastLine(LIMIT + 1, file)}\n`));
});

for (const since of ['3.28.0', '3.10.0'])
{
    test(`short form: the shipped history since ${since} fits and keeps every heading`, () =>
    {
        const out = execFileSync(process.execPath, [SCRIPT, '--since', since], { encoding: 'utf8' });
        const lines = out.trimEnd().split('\n');
        assert.match(lines.at(-1) as string, /^release notes: shortened from \d+ characters.* - Read the whole text of a heading in .*update-history\.md$/);
        assert.ok(lines.slice(1, -1).join('\n').trim().length <= LIMIT, `${out.length}`);
        for (const s of owed(sectionsOf(fs.readFileSync(HISTORY, 'utf8')), since)) assert.ok(lines.includes(s.text.split('\n')[0] as string), s.text.split('\n')[0]);
    });
}

test('a 2.10.0 install owes the modes section, and it names the four flags and the old ones', () =>
{
    const s = sectionsOf(fs.readFileSync(HISTORY, 'utf8'));
    const modes = owed(s, '2.10.0').find((x) => x.text.startsWith('## after 2.10.1 - modes: four flags that last the session'));
    assert.ok(modes, 'owed to a 2.10.0 install');
    for (const flag of ['--mode-auto-run-on', '--mode-auto-run-off', '--mode-output-scorer-on', '--mode-output-scorer-off', '--auto-mode', '/mode-auto-run'])
        assert.ok(modes.text.includes(flag), flag);
});

// The Node floor (the user's ruling of 2026-12-23): the update prints these notes, so they never send a person on a Node
// that serves to another one.
test('a 3.28.0 install owes the Node floor note, and it names 22.18 and no later minimum', () =>
{
    const due = owed(sectionsOf(fs.readFileSync(HISTORY, 'utf8')), '3.28.0');
    const note = due.find((x) => x.text.startsWith('## after 3.28.0 - Node 22.18 or newer'));
    assert.ok(note, 'owed to a 3.28.0 install');
    for (const word of ['22.18', '23.6 or newer in the 23 line', 'onFailure: "block"']) assert.ok(note.text.includes(word), word);
    assert.doesNotMatch(due.map((x) => x.text).join('\n'), /any Node 26|Node 25 and older|26 or newer|26\.0\.0/);
});

// Complexity stage 1 (the whole-branch review, Important 1): the update owes a 3.10.0 install the note that names what
// stopped being guarded - a user who relied on a removed gate learns it from the update, not from a missing denial.
test('a 3.10.0 install owes the stage 1 guard note, and it names every gate that left', () =>
{
    const s = sectionsOf(fs.readFileSync(HISTORY, 'utf8'));
    const note = owed(s, '3.10.0').find((x) => x.text.startsWith('## after 3.10.0 - '));
    assert.ok(note, 'owed to a 3.10.0 install');
    for (const word of ['launch_executable', 'browser_run_code_unsafe', 'browser_file_upload', 'ALFRED_CODE_FORGE_WATCH',
        'git add -N', 'commit-tree', 'reflog expire', 'ALFRED_CODE_HOOKS_OFF', 'minimal', 'DESKTOP-EXEC-ALLOW', 'CONFIG-EDIT-ALLOW', 'UNTRACKED-ALLOW'])
        assert.ok(note.text.includes(word), word);
    assert.deepEqual(owed(s, '3.10.1').filter((x) => x === note), [], 'a later install owes it no more');
});

// The fixed root (the user's ruling of 2026-11-11): an install owes the note that says where its data now lives, what
// the update moves, and that the two flags are ignored.
test('fixed root: the release note says the data root is always .alfred', () =>
{
    const s = sectionsOf(fs.readFileSync(HISTORY, 'utf8'));
    const note = owed(s, '3.10.0').find((x) => /^## after 3\.10\.0 - the data root is always \.alfred/.test(x.text));
    assert.ok(note, 'owed to a 3.10.0 install');
    assert.match(note.text, /data root is always `?\.alfred/);
    for (const word of ['--data-path', '--data-move', 'ALFRED_CODE_DATA_PATH', '!! data root:', 'Restart a session']) assert.ok(note.text.includes(word), word);
    assert.deepEqual(owed(s, '3.10.1').filter((x) => x === note), [], 'a later install owes it no more');
});

// The mode commands (the owner's request of 2026-11-12): an install owes the note that names the three commands, the
// two settings that last, and what a typed flag does now.
test('mode commands: the release note names the three commands and says the flags are gone', () =>
{
    const s = sectionsOf(fs.readFileSync(HISTORY, 'utf8'));
    const note = owed(s, '3.10.0').find((x) => x.text.startsWith('## after 3.10.0 - modes are commands'));
    assert.ok(note, 'owed to a 3.10.0 install');
    for (const word of ['/alfred-code:mode:auto-run', '/alfred-code:mode:scoring', '/alfred-code:mode:auto-compact', 'on|off', '--mode-auto-run-on',
        'attended', 'a retired off flag ends nothing', 'ALFRED_CODE_SCORING', 'ALFRED_CODE_AUTO_COMPACT', '/mode-auto-run <request>']) assert.ok(note.text.includes(word), word);
    // mode commands v2 stage 3: a mode stays on until its off, in the checkout's own settings.local.json; a 0 left from
    // before switches nothing; the key is no longer seeded; the session-start line is the first notice
    for (const word of ['new sessions included', '.claude/settings.local.json', 'no longer seeded', 'autoCompactEnabled',
        'switches nothing until', 'the session-start line', 'scoring on 80']) assert.ok(note.text.includes(word), word);
    assert.doesNotMatch(note.text, /A mode lasts the session|ends with the session/, 'a mode no longer ends with the session');
    assert.deepEqual(owed(s, '3.10.1').filter((x) => x === note), [], 'a later install owes it no more');
});

// Mode v2 stage 1 (3.11.0): the grader's names say scoring; the note names each new name beside its old one, and the
// skill and the seat by their new names only (the upgrade table is the old names' one home).
test('the scoring rename: the release note names each new name beside its old one', () =>
{
    const s = sectionsOf(fs.readFileSync(HISTORY, 'utf8'));
    const note = owed(s, '3.10.0').find((x) => x.text.startsWith('## after 3.10.0 - the grader\'s names say scoring'));
    assert.ok(note, 'owed to a 3.10.0 install');
    for (const word of ['/mode-output-scoring', 'output-scoring', '/alfred-code:update', '4.0.0']) assert.ok(note.text.includes(word), word);
    for (const k of ['', '_LEVEL', '_OUTPUTS', '_ROUNDS'])
        assert.match(note.text, new RegExp(`ALFRED_CODE_SCORER${k}\\b.*ALFRED_CODE_SCORING${k}\\b`), `ALFRED_CODE_SCORER${k} beside its new name`);
    for (const hook of ['guard-answer', 'guard-stop-contract']) assert.match(note.text, new RegExp(`${hook}:scorer\\b.*${hook}:scoring\\b`), hook);   // the note of 3.11.0 keeps the names of its day
    assert.doesNotMatch(note.text, /mode-output-scorer\b|output-scorer\b/, 'the old skill and seat names live in the upgrade table only');   // legacy
    assert.deepEqual(owed(s, '3.10.1').filter((x) => x === note), [], 'a later install owes it no more');
});
