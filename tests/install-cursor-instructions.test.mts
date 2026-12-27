// A project that serves Cursor gets its instruction file where Cursor reads it: the root AGENTS.md. Cursor reads no
// .claude/AGENTS.md as the project's instructions and no CLAUDE.md at all. The seed's place by the agents pick, the
// installer's one line while Cursor gets nothing, and the place asks of the walk.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { configureText } from './configure-text-fixture.mts';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';

const SEL = 'rule markdown-docs\n';
const FILES = ['AGENTS.md', 'CLAUDE.md', '.claude/AGENTS.md', '.claude/CLAUDE.md'];
const LINE = /instructions: Cursor .*$/gm;

const write = (repo: string, rel: string, text: string): void =>
{
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
};
const files = (repo: string): string[] => FILES.filter((rel) => fs.existsSync(path.join(repo, rel)));
const texts = (repo: string): string => files(repo).map((rel) => `${rel}\n${fs.readFileSync(path.join(repo, rel), 'utf8')}`).join('\n');
const linesOf = (out: string): string[] => out.match(LINE) ?? [];
const gitIn = (repo: string, ...a: string[]): string =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const saved = (repo: string, value: string): void => write(repo, '.alfred/variables.json', `${JSON.stringify({ Agents: value })}\n`);
// The team's variables file committed, and the developer's own settings file kept out of git.
const teamOf = (value: string) => (repo: string): void =>
{
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.claude/settings.local.json\n');
    saved(repo, value);
    gitIn(repo, 'add', '-f', '.alfred/variables.json');
    gitIn(repo, 'commit', '-qm', 'team values');
};
const install = (args: string[], prepare: (repo: string) => void = () => {}) =>
    seedRun<string[]>(['install'], SEL, { args, prepare, inspect: files });

const PLACES: [string, string[], ((repo: string) => void) | undefined, string][] = [
    ['--agents cursor', ['--agents', 'cursor'], undefined, 'AGENTS.md'],
    ['--agents claude,cursor', ['--agents', 'claude,cursor'], undefined, 'AGENTS.md'],
    ['--agents claude', ['--agents', 'claude'], undefined, '.claude/AGENTS.md'],
    ['nothing saved, nothing passed', [], undefined, '.claude/AGENTS.md'],
    ['a saved cursor', [], (repo) => saved(repo, 'cursor'), 'AGENTS.md'],
    ['--agents cursor --instructions-at claude', ['--agents', 'cursor', '--instructions-at', 'claude'], undefined, '.claude/AGENTS.md'],
    ['--agents claude --instructions-at root', ['--agents', 'claude', '--instructions-at', 'root'], undefined, 'AGENTS.md'],
    // The place is the team's: one developer's own value moves no seed.
    ['--agents-mine cursor over a team claude', ['--agents-mine', 'cursor'], teamOf('claude'), '.claude/AGENTS.md'],
    ['--agents-mine claude over a team cursor', ['--agents-mine', 'claude'], teamOf('claude,cursor'), 'AGENTS.md'],
    ['--agents-mine cursor --instructions-at root over a team claude', ['--agents-mine', 'cursor', '--instructions-at', 'root'], teamOf('claude'), 'AGENTS.md'],
];
for (const [name, args, prepare, at] of PLACES)
{
    test(`seed place: ${name} seeds ${at}`, POSIX_ONLY, () =>
    {
        assert.deepStrictEqual(install(args, prepare).result, [at]);
    });
}

// An install and two updates over the project's own files; each run's lines, and the files after each.
const runs = (pick: string[], own: string[], extra: (repo: string) => void = () => {}) =>
{
    const r = seedRun<null, string>(['install', 'update', 'update'], SEL, {
        args: [pick, ['--installed-only'], ['--installed-only']], each: texts,
        prepare: (repo) => { for (const rel of own) write(repo, rel, `# own ${rel}\n`); extra(repo); },
    });
    assert.deepStrictEqual(r.steps, [r.steps[0], r.steps[0], r.steps[0]], 'no run changes an instruction file');
    return r.outs.map(linesOf);
};
const each3 = (line: string): string[][] => [[line], [line], [line]];
const NONE = [[], [], []];
const CURSOR = ['--agents', 'cursor'];
const BOTH = ['--agents', 'claude,cursor'];
const MOVE = 'instructions: Cursor does not read .claude/AGENTS.md - /alfred-code:configure (the place row) or --instructions-at root moves it';

test('the line: .claude/AGENTS.md alone, on the install and on each update, and nothing moves', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(BOTH, ['.claude/AGENTS.md']), each3(MOVE));
});

test('the line: .claude/CLAUDE.md, with the flags that rename it and move it where Claude Code is served', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(BOTH, ['.claude/CLAUDE.md']), each3('instructions: Cursor reads no CLAUDE.md, so it does not read .claude/CLAUDE.md'
        + ' - /alfred-code:configure (the name and place rows) or --instructions-file agents --instructions-at root renames and moves it'));
});

test('the line: a root CLAUDE.md on a Cursor-only install, where no flag renames it', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(CURSOR, ['CLAUDE.md']), each3('instructions: Cursor reads no CLAUDE.md, so it does not read CLAUDE.md - mv CLAUDE.md AGENTS.md renames it'));
});

test('the line: a CLAUDE.local.md keeps the name', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(BOTH, ['CLAUDE.md', 'CLAUDE.local.md']), each3('instructions: Cursor reads no CLAUDE.md, so it does not read CLAUDE.md'
        + ' - a CLAUDE.local.md here keeps Claude Code from reading an AGENTS.md, so the name stays'));
});

test('no line: a root AGENTS.md, alone or beside .claude/AGENTS.md', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(BOTH, ['AGENTS.md']), NONE);
    assert.deepStrictEqual(runs(BOTH, ['AGENTS.md', '.claude/AGENTS.md']), NONE);
});

test('no line without the pick: claude, or nothing saved', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(['--agents', 'claude'], ['.claude/AGENTS.md']), NONE);
    assert.deepStrictEqual(runs([], ['.claude/CLAUDE.md']), NONE);
});

test('the line goes when the file is moved on the flag', POSIX_ONLY, () =>
{
    const r = seedRun<string[]>(['install', 'update'], SEL, {
        args: [BOTH, ['--installed-only', '--instructions-at', 'root']], inspect: files,
        prepare: (repo) => write(repo, '.claude/AGENTS.md', '# own\n'),
    });
    assert.deepStrictEqual(r.outs.map(linesOf), [[MOVE], []]);
    assert.deepStrictEqual(r.result, ['AGENTS.md']);
});

const TEAMS = 'the place is the team\'s choice';

test('the line over a team value without cursor: the place is the team\'s choice, with no command', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(['--agents-mine', 'cursor'], ['.claude/AGENTS.md'], teamOf('claude')),
        each3(`instructions: Cursor does not read .claude/AGENTS.md - ${TEAMS}`));
    assert.deepStrictEqual(runs(['--agents-mine', 'claude,cursor'], ['.claude/CLAUDE.md'], teamOf('claude')),
        each3(`instructions: Cursor reads no CLAUDE.md, so it does not read .claude/CLAUDE.md - ${TEAMS}`));
});

test('no line for a developer who left Cursor out over a team that serves it', POSIX_ONLY, () =>
{
    assert.deepStrictEqual(runs(['--agents-mine', 'claude'], ['.claude/AGENTS.md'], teamOf('claude,cursor')), NONE);
});

test('one line, not two: a Cursor-only run with a name answer keeps a CLAUDE.md', POSIX_ONLY, () =>
{
    const r = seedRun(['install'], SEL, { args: [...CURSOR, '--instructions-file', 'agents'], prepare: (repo) => write(repo, 'CLAUDE.md', '# own\n') });
    assert.strictEqual(linesOf(r.out).length, 1, r.out);
    assert.doesNotMatch(r.out, /instructions-file: CLAUDE\.md stays/);
});

// --- a link or a folder where the file goes ------------------------------

test('a dangling AGENTS.md link at the root is not written through, and one note says so', POSIX_ONLY, () =>
{
    const r = seedRun<boolean>(['install'], SEL, {
        args: CURSOR, prepare: (repo) => fs.symlinkSync('../out.md', path.join(repo, 'AGENTS.md')),
        inspect: (repo) => fs.existsSync(path.join(repo, '..', 'out.md')),
    });
    assert.strictEqual(r.result, false, 'nothing written outside the project');
    assert.strictEqual(r.out.match(/AGENTS\.md: AGENTS\.md is a link - nothing seeded, nothing written through it/g)?.length, 1, r.out);
});

test('a folder named AGENTS.md at the root takes the place, and does not silence the line', POSIX_ONLY, () =>
{
    const r = seedRun(['install'], SEL, { args: CURSOR, prepare: (repo) => fs.mkdirSync(path.join(repo, 'AGENTS.md')) });
    assert.match(r.out, /AGENTS\.md is a folder - nothing seeded, nothing written through it/);
    const own = seedRun(['install'], SEL, {
        args: CURSOR, prepare: (repo) => { fs.mkdirSync(path.join(repo, 'AGENTS.md')); write(repo, '.claude/AGENTS.md', '# own\n'); },
    });
    assert.deepStrictEqual(linesOf(own.out), ['instructions: Cursor does not read .claude/AGENTS.md - what is at AGENTS.md is not a file, so nothing is moved or renamed there']);
});

test('a relative link is not moved, and both the note and the line say why', POSIX_ONLY, () =>
{
    const r = seedRun<string>(['install'], SEL, {
        args: [...CURSOR, '--instructions-at', 'root'],
        prepare: (repo) => { write(repo, 'CLAUDE.md', '# own\n'); fs.mkdirSync(path.join(repo, '.claude')); fs.symlinkSync('../CLAUDE.md', path.join(repo, '.claude', 'AGENTS.md')); },
        inspect: (repo) => fs.readlinkSync(path.join(repo, '.claude', 'AGENTS.md')),
    });
    assert.strictEqual(r.result, '../CLAUDE.md');
    assert.match(r.out, /\.claude\/AGENTS\.md: left in place - it is a relative link \(-> \.\.\/CLAUDE\.md\)/);
    assert.deepStrictEqual(linesOf(r.out), ['instructions: Cursor does not read .claude/AGENTS.md - it is a relative link, which no run moves']);
});

// --- a local install -----------------------------------------------------

// The file at the root is visible to git on purpose: an excluded file is hidden from its author and a pull writes over it.
const LOCAL = ['--scope', 'local'];
const SHOWN = /instructions: git shows .*$/gm;
const shownOf = (out: string): string[] => out.match(SHOWN) ?? [];
const SHOWS = 'instructions: git shows AGENTS.md - it is yours to commit or to exclude';

test('local scope: a pull that brings the team\'s AGENTS.md refuses, and the developer\'s text stays', POSIX_ONLY, () =>
{
    const r = seedRun<{ refused: string; text: string }>(['install'], SEL, {
        args: [...LOCAL, ...CURSOR],
        inspect: (repo) =>
        {
            gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'base');
            const team = path.join(repo, '..', 'team');
            execFileSync('git', ['clone', '-q', repo, team], { stdio: 'ignore' });
            write(team, 'AGENTS.md', '# the team\'s\n');
            gitIn(team, 'add', 'AGENTS.md');
            gitIn(team, 'commit', '-qm', 'team file');
            write(repo, 'AGENTS.md', '# mine\n');
            let refused = '';
            try { gitIn(repo, 'pull', '-q', '--no-rebase', team, 'HEAD'); }
            catch (err) { refused = String((err as { stderr?: string }).stderr); }
            return { refused, text: fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8') };
        },
    });
    assert.match(r.result.refused, /untracked working tree files would be overwritten/);
    assert.strictEqual(r.result.text, '# mine\n');
});

test('local scope in a linked worktree: the main checkout\'s own untracked AGENTS.md stays visible', POSIX_ONLY, () =>
{
    const main = (repo: string): string => path.join(repo, '..', 'main');
    const r = seedRun<string>(['install'], SEL, {
        args: [...LOCAL, ...CURSOR],
        prepare: (repo) =>
        {
            fs.mkdirSync(main(repo));
            execFileSync('git', ['init', '-q', main(repo)], { stdio: 'ignore' });
            gitIn(main(repo), 'commit', '-q', '--allow-empty', '-m', 'base');
            const linked = path.join(repo, '..', 'linked');
            gitIn(main(repo), 'worktree', 'add', '-q', '--detach', linked);
            fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true });
            fs.renameSync(path.join(linked, '.git'), path.join(repo, '.git'));
            gitIn(main(repo), 'worktree', 'repair', repo);
            write(main(repo), 'AGENTS.md', '# the main checkout\'s own\n');
        },
        inspect: (repo) => gitIn(main(repo), 'status', '--porcelain', '-uall'),
    });
    assert.match(r.result, /^\?\? AGENTS\.md$/m);
});

for (const [name, pick] of [
    ['--agents cursor', CURSOR],
    ['--agents claude,cursor', BOTH],
    ['--agents claude --instructions-at root', ['--agents', 'claude', '--instructions-at', 'root']],
] as [string, string[]][])
{
    test(`local scope: ${name} says git shows the seeded root file, once`, POSIX_ONLY, () =>
    {
        const r = seedRun(['install', 'update'], SEL, { args: [[...LOCAL, ...pick], [...LOCAL, '--installed-only']] });
        assert.deepStrictEqual(r.outs.map(shownOf), [[SHOWS], []]);
    });
}

test('local scope: a move to the root and a rename to the root say it too', POSIX_ONLY, () =>
{
    const moved = seedRun(['install', 'update'], SEL,
        { args: [[...LOCAL, '--agents', 'claude'], [...LOCAL, '--installed-only', '--instructions-at', 'root']] });
    assert.deepStrictEqual(moved.outs.map(shownOf), [[], [SHOWS]]);
    const renamed = seedRun(['install'], SEL,
        { args: [...LOCAL, ...BOTH, '--instructions-file', 'agents'], prepare: (repo) => write(repo, 'CLAUDE.md', '# own\n') });
    assert.deepStrictEqual(shownOf(renamed.out), [SHOWS]);
});

test('no such line: a file git tracks, one the user excluded, one nothing wrote, no repository, another scope', POSIX_ONLY, () =>
{
    const none = (args: string[], prepare: (repo: string) => void = () => {}): string[] =>
        shownOf(seedRun(['install'], SEL, { args, prepare }).out);
    const tracked = (repo: string): void => { write(repo, 'CLAUDE.md', '# own\n'); gitIn(repo, 'add', 'CLAUDE.md'); gitIn(repo, 'commit', '-qm', 'own'); };
    assert.deepStrictEqual(none([...LOCAL, ...BOTH, '--instructions-file', 'agents'], tracked), []);
    assert.deepStrictEqual(none([...LOCAL, ...CURSOR], (repo) => fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '/AGENTS.md\n')), []);
    assert.deepStrictEqual(none([...LOCAL, ...CURSOR], (repo) => write(repo, 'AGENTS.md', '# own\n')), []);
    assert.deepStrictEqual(none([...LOCAL, ...CURSOR], (repo) => fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true })), []);
    assert.deepStrictEqual(none(['--scope', 'project', ...CURSOR]), []);
});

// --- a link where a move or a rename goes --------------------------------

for (const [name, flag, from] of [
    ['a move', ['--instructions-at', 'root'], '.claude/AGENTS.md'],
    ['a rename', ['--instructions-file', 'agents'], 'CLAUDE.md'],
] as [string, string[], string][])
{
    test(`${name} never replaces a dangling link at its destination`, POSIX_ONLY, () =>
    {
        const r = seedRun<string[]>(['install'], SEL, {
            args: [...BOTH, ...flag],
            prepare: (repo) => { write(repo, from, '# own\n'); fs.symlinkSync('../out.md', path.join(repo, 'AGENTS.md')); },
            inspect: (repo) => [fs.readlinkSync(path.join(repo, 'AGENTS.md')), fs.readFileSync(path.join(repo, from), 'utf8')],
        });
        assert.deepStrictEqual(r.result, ['../out.md', '# own\n']);
        assert.match(r.out, new RegExp(`${from.replace(/\./g, '\\.')}: left in place - AGENTS\\.md is a link, which nothing replaces`));
    });
}

// --- the false "the session start sends it" texts ------------------------

test('every Cursor rule message that says the session start sends a rule names the copy route', () =>
{
    for (const rel of ['scripts/install/cursor-rules/constants.mts', 'scripts/install/cursor-rules/text.mts'])
    {
        const text = fs.readFileSync(path.join(import.meta.dirname, '..', rel), 'utf8');
        for (const line of text.split('\n').filter((l) => /session start sends/.test(l))) assert.match(line, /copy route/, `${rel}: ${line.trim()}`);
    }
});

// --- the walk ------------------------------------------------------------

const read = (...rel: string[]): string => fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', ...rel), 'utf8');
// configure.md is read with its steps 10 and 11 in place: they are a file of their own.
const flat = (...rel: string[]): string => (rel[1] === 'configure.md' ? configureText() : read(...rel)).replace(/\s*\n\s*/g, ' ');
const PLACE = askBlocks(read('references', 'instructions-place.md'));
const labels = (question: RegExp): string[][] => PLACE.filter((b) => question.test(b.question)).map((b) => b.options.map((o) => o.label));

test('the place asks: a run that serves Cursor has its own template, the root listed first and marked', () =>
{
    assert.deepStrictEqual(labels(/^Where should this project's instruction file live\?/),
        [['.claude/ (Recommended)', 'The project root'], ['The project root (Recommended)', '.claude/']]);
    assert.deepStrictEqual(labels(/^This project's instruction files are <files>\./),
        [['Move them to the root (Recommended)', 'Keep them where they are'], ['Keep them where they are (Recommended)', 'Move them to <other>']]);
    assert.deepStrictEqual(labels(/^This project's instruction files are split: <files>\./),
        [['Keep them as they are (Recommended)', 'Gather them at the root', 'Gather them in .claude/'],
            ['Gather them at the root (Recommended)', 'Keep them as they are', 'Gather them in .claude/']]);
});

test('the place asks follow the team\'s value and the name the run ends with', () =>
{
    const text = flat('references', 'instructions-place.md');
    assert.match(text, /never `--agents-mine`/);
    assert.match(text, /only where the run ends with an AGENTS\.md/);
    assert.match(text, /ask the name in its own call first/);
    assert.match(flat('commands', 'configure.md'), /in two calls where the reference says so/);
    assert.match(flat('references', 'init-install.md'), /Cursor served: the name first, the place in the next call\./);
});

test('the fresh .claude/ answer passes the flag, since a Cursor pick seeds at the root without it', () =>
{
    const text = flat('references', 'instructions-place.md');
    assert.doesNotMatch(text, /the fresh `\.claude\/` answer pass none/);
    assert.match(text, /the fresh `\.claude\/` answer passes `--instructions-at claude`/);
});

test('init and configure relay the line that git shows a local file', () =>
{
    assert.match(flat('references', 'instructions-place.md'), /`instructions: git shows \.\.\.`/);
});

test('the update close relays the line, and the walk\'s grep catches it', () =>
{
    assert.match(flat('references', 'update-walk.md'), /\|instructions: \(Cursor\|git\) \|/);
    assert.match(flat('references', 'update-close.md'), /`instructions: git shows \.\.\.`/);
    assert.match(flat('references', 'update-close.md'), /`instructions: Cursor \.\.\.` line/);
});
