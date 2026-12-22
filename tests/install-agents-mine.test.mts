// --agents-mine in the settings pass: one developer's own agents value lands in settings.local.json, never in a file git tracks
// and with no ledger row. The refusals themselves and the team read are install-agents.test.mts's.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
import { hashItem } from '../scripts/install/library.mts';

const SEL = 'rule markdown-docs\n';
const KEY = 'ALFRED_CODE_AGENTS';
const LOCAL = ['.claude', 'settings.local.json'];
const HELD = ['.alfred', 'variables.json'];
const readOr = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const localFile = (repo: string): string => path.join(repo, ...LOCAL);
const heldFile = (repo: string): string => path.join(repo, ...HELD);
const envOf = (text: string): Record<string, string> => (JSON.parse(text || '{}') as { env?: Record<string, string> }).env ?? {};
const stampLine = (repo: string, key: string): string =>
    readOr(path.join(repo, '.claude', 'alfred-code.stamp')).split('\n').find((l) => l.startsWith(`${key}:`)) ?? '';
const gitIn = (repo: string, ...a: string[]): string =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const mtime = (file: string): number => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const ignoreLocal = (repo: string): void => fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.claude/settings.local.json\n');
const patch = (file: string, change: (data: Record<string, unknown>) => void): void =>
{
    const data = JSON.parse(readOr(file) || '{}') as Record<string, unknown>;
    change(data);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};
const setLocal = (repo: string, value: string): void =>
    patch(localFile(repo), (data) => { data.env = { ...(data.env as object), [KEY]: value }; });
// The team's value written by hand: no ledger row and no answered-env entry names the key.
const commitTeam = (repo: string, value = 'claude'): void =>
{
    patch(heldFile(repo), (data) => { data.Agents = value; });
    gitIn(repo, 'add', '-f', '.alfred/variables.json');
    gitIn(repo, 'commit', '-qm', 'team values');
};

interface Seen { local: string; held: string; localAt: number; heldAt: number; managed: string; answered: string; told: string; status: string; mdc: string[]; exclude: string }
const seen = (repo: string): Seen => ({
    local: readOr(localFile(repo)), held: readOr(heldFile(repo)), localAt: mtime(localFile(repo)), heldAt: mtime(heldFile(repo)),
    managed: stampLine(repo, 'managed-env'), answered: stampLine(repo, 'answered-env'), told: stampLine(repo, 'told-tracked'),
    status: gitIn(repo, 'status', '--porcelain', '--untracked-files=no'),
    mdc: fs.existsSync(path.join(repo, '.cursor', 'rules')) ? fs.readdirSync(path.join(repo, '.cursor', 'rules')) : [],
    exclude: readOr(path.join(repo, '.git', 'info', 'exclude')),
});

interface Case { scope?: string; commit?: boolean; lay?: (repo: string, work: string) => void; runs: string[][]; tools?: Record<string, string>; inspect?: (repo: string) => string; install?: string[]; later?: (repo: string) => void }
// An install that writes the team project's files, then one update per entry of `runs`. `before` is the state the first update found.
const team = ({ scope = 'project', commit = true, lay, runs, tools = {}, inspect, install = [], later }: Case) =>
{
    let before: Seen | null = null;
    const r = seedRun<string | null, Seen>(['install', ...runs.map(() => 'update')], SEL, {
        failOk: true, tools, each: seen, prepare: ignoreLocal, ...(inspect ? { inspect } : {}),
        args: [['--scope', scope, ...install], ...runs.map((flags, i) => (repo: string, work: string): string[] =>
        {
            if (i === 0)
            {
                if (commit) commitTeam(repo);
                lay?.(repo, work);
                before = seen(repo);
            }
            if (i === 1) later?.(repo);
            return ['--scope', scope, '--installed-only', ...flags];
        })],
    });
    assert.strictEqual(r.codes[0], 0, r.errs[0]);
    return { ...r, before: before as unknown as Seen, after: r.steps.at(-1)!, first: r.steps[1]! };
};
const ok = <T extends { codes: number[]; errs: string[] }>(r: T): T => { assert.deepStrictEqual(r.codes, r.codes.map(() => 0), r.errs.join('\n')); return r; };
const MINE = ['--agents-mine', 'cursor'];
const WROTE = /settings\.local\.json env: ALFRED_CODE_AGENTS absent -> 'cursor' \(--agents-mine\)/;

test('T1: --agents-mine at local scope with a tracked team file writes settings.local.json only', POSIX_ONLY, () =>
{
    const r = ok(team({ scope: 'local', runs: [MINE] }));
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
    assert.match(r.out, WROTE);
    assert.strictEqual(r.after.held, r.before.held);
    assert.doesNotMatch(r.after.managed, /ALFRED_CODE_AGENTS/);
    assert.doesNotMatch(r.after.answered, /ALFRED_CODE_AGENTS/);
    assert.strictEqual(r.after.status, '');
});

// The team file's install recorded the key's row under variables.json; a developer's choice adds none for settings.local.json.
test('T1: --agents-mine at project scope writes settings.local.json only, with no ledger row for it', POSIX_ONLY, () =>
{
    const r = ok(team({ runs: [MINE] }));
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
    assert.match(r.out, WROTE);
    assert.strictEqual(r.after.held, r.before.held);
    assert.doesNotMatch(r.after.managed, /settings\.local\.json:ALFRED_CODE_AGENTS/);
    assert.doesNotMatch(r.after.answered, /ALFRED_CODE_AGENTS/);
    assert.strictEqual(r.after.status, '');
});

const GIT_REAL = process.platform === 'win32' ? '' : execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const NOT_IGNORED = '!! agents: git does not ignore .claude/settings.local.json here - your own choice is not written; add it to .gitignore';

const TRACKED_LOCAL_LINE = '!! agents: .claude/settings.local.json is tracked by git - git rm --cached it - your own choice is not written';

// The settings file moved to `target` and linked to from its old place; `commit` puts the target under git.
const linkLocal = (target: string, { commit = false, make = true }: { commit?: boolean; make?: boolean } = {}) => (repo: string): void =>
{
    const at = path.resolve(repo, '.claude', target);
    // The folder is there even for a dangling link, so a write through it would land.
    fs.mkdirSync(path.dirname(at), { recursive: true });
    if (make)
    {
        if (!fs.existsSync(at)) fs.writeFileSync(at, readOr(localFile(repo)) || '{}\n');
    }
    if (commit) { gitIn(repo, 'add', '-f', path.relative(repo, at)); gitIn(repo, 'commit', '-qm', 'linked'); }
    else if (make) fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), `${path.relative(repo, at).split(path.sep).join('/')}\n`);
    fs.rmSync(localFile(repo), { force: true });
    fs.symlinkSync(target, localFile(repo));
};
const LINKS: [string, (repo: string) => void, string][] = [
    ['a tracked settings.json', linkLocal('settings.json', { commit: true }), 'settings.json'],
    ['a tracked shared/dev.json', linkLocal('../shared/dev.json', { commit: true }), '../shared/dev.json'],
    ['an ignored file', linkLocal('own.json'), 'own.json'],
    ['a dangling target', linkLocal('../shared/gone.json', { make: false }), '../shared/gone.json'],
];
for (const [what, lay, target] of LINKS)
    test(`T2: --agents-mine over a settings.local.json linked to ${what} writes no developer value`, POSIX_ONLY, () =>
    {
        const r = ok(team({ lay, runs: [MINE] }));
        const linked = r.after.local;
        assert.ok(r.out.includes('!! agents: .claude/settings.local.json is a link - your own choice is not written; replace the link with a plain file'), r.out);
        assert.doesNotMatch(r.out, /\(--agents-mine\)/);
        assert.notStrictEqual(envOf(linked)[KEY], 'cursor', `${target}: ${linked}`);
        assert.strictEqual(r.after.held, r.before.held);
        assert.deepStrictEqual(r.after.mdc, r.before.mdc);
    });

// The link's target sits in a folder that is not there, so no write can land.
const danglesIntoNothing = (repo: string): void =>
{
    fs.rmSync(localFile(repo), { force: true });
    fs.symlinkSync('../gone/dev.json', localFile(repo));
};
for (const scope of ['project', 'local'])
    test(`an update over a settings.local.json linked into a missing folder says so once and goes on, ${scope} scope`, POSIX_ONLY, () =>
    {
        // Two updates, one line each: the second says it again only while the link still stands.
        const r = ok(team({ scope, lay: danglesIntoNothing, runs: [[], []] }));
        const updates = r.outs.slice(1);
        const said = '==>   !! settings: .claude/settings.local.json is a link into a folder that does not exist - no settings row was written or moved this run';
        for (const out of updates)
            assert.deepStrictEqual(out.split('\n').filter((line) => line.includes('a link into a folder that does not exist')), [said], out);
        assert.strictEqual(updates.length, 2);
        assert.doesNotMatch(r.outs.join('') + r.errs.join(''), /ENOENT/);
    });

const caseBlind = (): boolean =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-case-'));
    try { fs.writeFileSync(path.join(dir, 'a'), ''); return fs.existsSync(path.join(dir, 'A')); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
test('T2: --agents-mine over a settings.local.json git tracks under another case writes no developer value',
    { skip: POSIX_ONLY.skip || (!caseBlind() && 'this disk tells the two names apart') }, () =>
    {
        const lay = (repo: string): void =>
        {
            const other = path.join(repo, '.claude', 'Settings.local.json');
            fs.renameSync(localFile(repo), other);
            gitIn(repo, 'add', '-f', '.claude/Settings.local.json');
            gitIn(repo, 'commit', '-qm', 'local');
        };
        const r = ok(team({ lay, runs: [MINE] }));
        assert.ok(r.out.includes(TRACKED_LOCAL_LINE), r.out);
        assert.doesNotMatch(r.out, /\(--agents-mine\)/);
        assert.notStrictEqual(envOf(r.after.local)[KEY], 'cursor', r.after.local);
        assert.strictEqual(r.after.held, r.before.held);
    });

const REFUSED: [string, string, Omit<Case, 'runs'>][] = [
    ['an untracked variables.json', "!! agents: variables.json is not the team's here - pass --agents", { commit: false }],
    // A tracked file also reads as not ignored; its own advice, git rm --cached, goes first.
    ['a committed settings.local.json', TRACKED_LOCAL_LINE,
        { lay: (repo) => { setLocal(repo, 'claude'); gitIn(repo, 'add', '-f', '.claude/settings.local.json'); gitIn(repo, 'commit', '-qm', 'local'); } }],
    ['no ignore rule', NOT_IGNORED, { lay: (repo) => fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '') }],
    ['a git that cannot say whether it is ignored', '!! agents: git could not say whether .claude/settings.local.json is ignored - your own choice is not written',
        { tools: { git: `case "$*" in *check-ignore*settings.local.json*) exit 128;; esac\nexec ${GIT_REAL} "$@"` } }],
];
for (const [what, line, c] of REFUSED)
    test(`T2: --agents-mine with ${what} writes nothing`, POSIX_ONLY, () =>
    {
        const r = ok(team({ ...c, runs: [MINE] }));
        assert.ok(r.out.includes(line), r.out);
        assert.notStrictEqual(envOf(r.after.local)[KEY], 'cursor', r.after.local);
        assert.strictEqual(r.after.local, r.before.local, r.out);
        assert.doesNotMatch(r.out, /\(--agents-mine\)/);
        assert.deepStrictEqual(r.after.mdc, r.before.mdc);
        assert.strictEqual(r.after.exclude, r.before.exclude);
    });

test('T3: a garbage settings.local.json refuses --agents-mine', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: (repo) => fs.writeFileSync(localFile(repo), '{'), runs: [MINE] }));
    assert.match(r.out, /!! agents: \.claude\/settings\.local\.json is not valid JSON - your own choice is not written/);
    assert.strictEqual(r.after.local, '{');
    assert.deepStrictEqual(r.after.mdc, r.before.mdc);
    assert.strictEqual(r.after.exclude, r.before.exclude);
});

test('T3: --agents-mine team removes a literal and says so', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
    {
        const r = ok(team({ scope, lay: (repo) => setLocal(repo, 'cursor'), runs: [['--agents-mine', 'team']] }));
        assert.ok(!(KEY in envOf(r.after.local)), r.after.local);
        assert.match(r.out, /settings\.local\.json env: ALFRED_CODE_AGENTS 'cursor' removed \(--agents-mine team\) - the team's value serves you again/);
        assert.strictEqual(r.after.held, r.before.held);
    }
});

// A value that is not one of the three is malformed and a team project refuses the run before any write; white space alone reads
// as unset, so it is the one non-literal that reaches the settings pass.
test('T3: --agents-mine team keeps a non-literal that reads as unset, and names it by its length', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
    {
        const r = ok(team({ scope, lay: (repo) => setLocal(repo, ' '), runs: [['--agents-mine', 'team']] }));
        assert.strictEqual(envOf(r.after.local)[KEY], ' ', r.after.local);
        assert.match(r.out, /!! settings\.local\.json env: ALFRED_CODE_AGENTS kept - \(1 chars\) is not one of claude, cursor, claude,cursor, so it is yours/);
        assert.strictEqual(r.after.held, r.before.held);
    }
});

test('T3: --agents-mine team over a malformed value is refused before anything is written', POSIX_ONLY, () =>
{
    const r = team({ lay: (repo) => setLocal(repo, 'vscode'), runs: [['--agents-mine', 'team']] });
    assert.strictEqual(r.codes[1], 1, r.out);
    assert.match(r.errs[1]!, /delete the ALFRED_CODE_AGENTS line from \.claude\/settings\.local\.json by hand - the team's value then serves/);
    assert.doesNotMatch(r.errs[1]!, /--agents-mine claude\|cursor/);
    assert.strictEqual(r.after.local, r.before.local);
    assert.strictEqual(r.after.held, r.before.held);
    const account = team({ lay: (repo) => { noTeamKey(repo); accountFile(repo, `{ "env": { "${KEY}": "vscode" } }\n`); }, runs: [['--agents-mine', 'team']] });
    assert.strictEqual(account.codes[1], 1, account.out);
    assert.match(account.errs[1]!, /delete the ALFRED_CODE_AGENTS line from the account settings\.json by hand/);
});

test('T3: a second update after --agents-mine keeps the value at each scope', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'user', 'local'])
    {
        const r = ok(team({ scope, runs: [MINE, [], []] }));
        assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', `${scope}: ${r.after.local}`);
        assert.strictEqual(r.after.held, r.before.held, scope);
        assert.doesNotMatch(r.after.managed, /settings\.local\.json:ALFRED_CODE_AGENTS/, scope);
    }
});

test('T3/D8.1: the first --agents-mine at project scope with no stack variable in settings.local.json lands there', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: (repo) => patch(localFile(repo), (data) => { delete data.env; }), runs: [MINE] }));
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
    assert.strictEqual(r.after.held, r.before.held);
});

// The same with nothing held: the key in the merged view is the team's, and taking it out would delete it from the team file.
test('T3: --agents-mine team with nothing held never takes the team\'s own key', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: (repo) => patch(localFile(repo), (data) => { delete data.env; }), runs: [['--agents-mine', 'team']] }));
    assert.strictEqual(r.after.held, r.before.held, r.out);
    assert.match(r.out, /agents: no choice of yours is held here - nothing removed/);
});

test('T7: a plain --agents after a developer value writes the team key at project scope', POSIX_ONLY, () =>
{
    const r = ok(team({ runs: [MINE, ['--agents', 'claude,cursor']] }));
    assert.strictEqual((JSON.parse(r.after.held) as { Agents?: unknown }).Agents?.toString(), 'claude,cursor', r.out);
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor');
    assert.match(r.after.managed, /variables\.json:ALFRED_CODE_AGENTS/);
    // The developer value over the team's is what a team project is for: the run does not report it as an override.
    assert.doesNotMatch(r.out, /variables: ALFRED_CODE_AGENTS set in \.claude\/settings\.local\.json/);
});

test('T7: a plain --agents after a developer value is dropped at local scope', POSIX_ONLY, () =>
{
    const r = ok(team({ scope: 'local', runs: [MINE, ['--agents', 'claude,cursor']] }));
    assert.strictEqual(r.after.held, r.before.held, r.out);
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor');
    assert.match(r.out, /pass --agents-mine claude,cursor/);
});

test('T7: outside a team project a plain --agents still lands in settings.local.json where it holds the key', POSIX_ONLY, () =>
{
    const r = ok(team({ commit: false, lay: (repo) => { fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), ''); setLocal(repo, 'claude'); }, runs: [['--agents', 'cursor']] }));
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
});

test('Review Focus 1: in a linked worktree --agents-mine writes the worktree\'s own file', POSIX_ONLY, () =>
{
    let main = '';
    let linked = '';
    let mainBefore = '';
    // The installer runs in a worktree only where its `.claude` holds its own install record, so the main checkout's is copied in.
    const r = seedRun<{ main: string; linked: string }>(['install', 'update'], SEL, {
        prepare: ignoreLocal, cwds: ['repo', 'linked'], failOk: true,
        inspect: () => ({ main: readOr(localFile(main)), linked: readOr(localFile(linked)) }),
        args: [['--scope', 'project'], (repo: string, work: string) =>
        {
            main = repo;
            linked = path.join(work, 'linked');
            commitTeam(repo);
            gitIn(repo, 'worktree', 'add', '-q', linked);
            fs.cpSync(path.join(repo, '.claude'), path.join(linked, '.claude'), { recursive: true, verbatimSymlinks: true });
            fs.rmSync(localFile(linked), { force: true });
            mainBefore = readOr(localFile(repo));
            return ['--scope', 'project', '--installed-only', ...MINE];
        }],
    });
    assert.deepStrictEqual(r.codes, [0, 0], r.errs.join('\n'));
    assert.strictEqual(envOf(r.result.linked)[KEY], 'cursor', r.out);
    assert.strictEqual(r.result.main, mainBefore);
});

test('Review Focus 3: --agents-mine team with nothing held writes nothing', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
    {
        // Two flagless updates first: the files are settled before the run that is measured.
        const r = ok(team({ scope, runs: [[], ['--agents-mine', 'team']] }));
        assert.match(r.out, /agents: no choice of yours is held here - nothing removed/);
        assert.deepStrictEqual([r.after.local, r.after.held, r.after.localAt, r.after.heldAt], [r.first.local, r.first.held, r.first.localAt, r.first.heldAt], scope);
    }
});

test('Review Focus 4: --agents-mine equal to the team value is written', POSIX_ONLY, () =>
{
    const r = ok(team({ runs: [['--agents-mine', 'claude']] }));
    assert.strictEqual(envOf(r.after.local)[KEY], 'claude', r.out);
});

// The update preflight over the run's project, in the sandbox account and with no stack env.
const preflightOut = (repo: string): string =>
{
    const root = path.join(import.meta.dirname, '..');
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: path.join(repo, '..'), CLAUDE_CONFIG_DIR: path.join(repo, '..', 'acct'),
        PATH: `${path.join(repo, '..', 'bin')}${path.delimiter}${process.env.PATH}` };
    for (const key of Object.keys(env)) if (key.startsWith('ALFRED_CODE_')) delete env[key];
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'update-preflight.js'), '--snapshot', root, '--root', repo, '--fixture', path.join(repo, '..', 'none.json')],
        { encoding: 'utf8', env, cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    return out;
};
const preflightLine = (repo: string): string => preflightOut(repo).split('\n').find((line) => line.startsWith('agents:')) ?? '';
const noTeamKey = (repo: string): void =>
{
    patch(heldFile(repo), (data) => { delete data.Agents; });
    gitIn(repo, 'commit', '-qam', 'no key');
};
const KEEP = ['--agents', 'claude,cursor'];

// What the walk's Keep passes over a value that already serves: nothing. The team's files and the served value stay.
test('keep over an account value and no team key: no tracked file changes, claude stays served, and update asks nothing', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: (repo) =>
    {
        noTeamKey(repo);
        fs.mkdirSync(path.join(repo, '..', 'acct'), { recursive: true });
        fs.writeFileSync(path.join(repo, '..', 'acct', 'settings.json'), `${JSON.stringify({ env: { [KEY]: 'claude' } })}\n`);
    }, runs: [[]], inspect: preflightLine }));
    assert.strictEqual(r.after.status, r.before.status, r.out);
    assert.strictEqual(r.after.held, r.before.held);
    // The preflight's line is what serves this user: still the account's claude, and no `not asked` to ask on.
    assert.strictEqual(r.result, 'agents: claude (saved)');
});
test('an empty-twice answer over a set team value passes no flag, and the value stays', POSIX_ONLY, () =>
{
    const r = ok(team({ runs: [[]] }));
    assert.strictEqual(r.after.held, r.before.held, r.out);
    assert.match(r.out, /^agents: claude \(saved\)$/m);
});
test('configure keep: --agents claude,cursor over an absent team key at local scope is dropped with the mark (Finding 14)', POSIX_ONLY, () =>
{
    const r = ok(team({ scope: 'local', lay: noTeamKey, runs: [KEEP], inspect: preflightLine }));
    assert.strictEqual(r.after.held, r.before.held, r.out);
    assert.strictEqual(envOf(r.after.local)[KEY], undefined);
    assert.doesNotMatch(r.out, /!! variables: ALFRED_CODE_AGENTS|!! agents:/);
    assert.match(r.steps.at(-1)!.told, /\bagents-asked\b/);
    assert.strictEqual(r.result, 'agents: absent, asked');
});
test('configure keep: --agents claude,cursor over an absent team key at project scope writes the team file (Finding 14)', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: noTeamKey, runs: [KEEP], inspect: preflightLine }));
    assert.deepStrictEqual((JSON.parse(r.after.held) as { Agents?: unknown }).Agents, ['claude', 'cursor'], r.out);
    assert.strictEqual(envOf(r.after.local)[KEY], undefined);
    assert.strictEqual(r.result, 'agents: claude,cursor (saved)');
});

test('Review Focus 5: a second identical --agents-mine changes nothing', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
    {
        const r = ok(team({ scope, runs: [MINE, MINE] }));
        assert.doesNotMatch(r.out, /-> 'cursor'/);
        assert.strictEqual(r.after.local, r.first.local, scope);
        assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', scope);
        assert.strictEqual(r.after.held, r.before.held, scope);
    }
});

test('grade finding 6: --agents-mine cursor writes over a malformed settings.local.json value', POSIX_ONLY, () =>
{
    const r = ok(team({ scope: 'local', lay: (repo) => setLocal(repo, 'Cursor'), runs: [MINE] }));
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
    assert.match(r.out, /ALFRED_CODE_AGENTS 'Cursor' -> 'cursor' \(--agents-mine\)/);
    assert.strictEqual(r.after.held, r.before.held);
});

// A value serving this developer alone that leaves Claude Code out renames no instruction file: the name is the team's.
const OWN_HELD = /!! instructions-file: Claude Code is left out for you alone, so no instruction file is renamed - the name is the team's choice: run this with --agents-mine team, or by a developer whom Claude Code serves/;
const tracked = (repo: string): string => gitIn(repo, 'ls-files', '--', '*CLAUDE.md', '*AGENTS.md');
const named = (repo: string): string => `${stampLine(repo, 'instructions-file')}\n${tracked(repo)}`;
// The team's CLAUDE.md, committed: the project's own root file over the install's `claude` answer.
const ownClaudeMd = (repo: string): void =>
{
    fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# the team\'s\n');
    gitIn(repo, 'add', '-f', 'CLAUDE.md');
    gitIn(repo, 'commit', '-qm', 'instructions');
};
const teamAgentsValue = (value: string) => (repo: string): void =>
{
    patch(heldFile(repo), (data) => { data.Agents = value; });
    gitIn(repo, 'commit', '--allow-empty', '-qam', 'team agents');
};
const NAME_AGENTS = ['--instructions-file', 'agents'];
const CLAUDE_ANSWER = ['--instructions-file', 'claude'];

test('an own value without Claude Code renames no CLAUDE.md, at project and local scope', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
        for (const value of ['claude,cursor', 'claude'])
            for (const held of [false, true])
            {
                const what = `${scope}, team ${value}, ${held ? 'a held own value' : '--agents-mine'}`;
                let found = '';
                const r = ok(team({ scope, install: CLAUDE_ANSWER, inspect: named, lay: (repo) =>
                {
                    teamAgentsValue(value)(repo);
                    ownClaudeMd(repo);
                    if (held) setLocal(repo, 'cursor');
                    found = named(repo);
                }, runs: [[...(held ? [] : MINE), ...NAME_AGENTS]] }));
                assert.match(found, /^instructions-file: claude\n/, what);
                assert.strictEqual(r.result, found, `${what}: ${r.out}`);
                assert.strictEqual(r.after.status, r.before.status, what);
                assert.match(r.out, OWN_HELD, what);
            }
});

test('an own value without Claude Code takes over no unedited seed, with no name answer', POSIX_ONLY, () =>
{
    let found = '';
    const seedRows = (repo: string): string => tracked(repo);
    const r = ok(team({ install: CLAUDE_ANSWER, inspect: seedRows, lay: (repo) =>
    {
        // A stamp from before the name question, over the seed as the install wrote it.
        const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
        // ... with the 2.1.6 row the seed was recorded under.
        const row = `CLAUDE.md=${hashItem(path.join(repo, '.claude', 'CLAUDE.md'))}`;
        fs.writeFileSync(stamp, readOr(stamp).replace(/^instructions-file:.*\n/m, '').replace(/(^managed-files: .*?)(?<=[ ,])AGENTS\.md=[0-9a-f]+/m, `$1${row}`));
        assert.ok(readOr(stamp).includes(row), readOr(stamp));
        gitIn(repo, 'add', '-f', '.claude/CLAUDE.md');
        gitIn(repo, 'commit', '-qm', 'the seed');
        found = seedRows(repo);
    }, runs: [MINE] }));
    assert.match(found, /\.claude\/CLAUDE\.md/);
    assert.strictEqual(r.result, found, r.out);
    assert.match(r.out, OWN_HELD);
});

// The seed as an install before the name question left it: no answer on the stamp, recorded under its 2.1.6 name, committed.
const oldSeed = (repo: string): void =>
{
    const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
    const row = `CLAUDE.md=${hashItem(path.join(repo, '.claude', 'CLAUDE.md'))}`;
    fs.writeFileSync(stamp, readOr(stamp).replace(/^instructions-file:.*\n/m, '').replace(/(^managed-files: .*?)(?<=[ ,])AGENTS\.md=[0-9a-f]+/m, `$1${row}`));
    assert.ok(readOr(stamp).includes(row), readOr(stamp));
    gitIn(repo, 'add', '-f', '.claude/CLAUDE.md');
    gitIn(repo, 'commit', '-qm', 'the seed');
};
// The three states that refuse the write of a developer's own value.
const REFUSALS: [string, (repo: string) => void, RegExp][] = [
    ['a link', (repo) =>
    {
        const file = localFile(repo);
        const held = readOr(file) || '{}';
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.rmSync(file, { force: true });
        fs.writeFileSync(path.join(repo, '..', 'elsewhere.json'), held);
        fs.symlinkSync(path.join(repo, '..', 'elsewhere.json'), file);
    }, /settings\.local\.json is a link - your own choice is not written/],
    ['not ignored', (repo) => fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), ''), /git does not ignore \.claude\/settings\.local\.json here/],
    ['read-only', (repo) =>
    {
        if (!fs.existsSync(localFile(repo))) patch(localFile(repo), () => {});
        fs.chmodSync(localFile(repo), 0o444);
    }, /settings\.local\.json is not writable - your own choice is not written/],
];

test('a refused --agents-mine counts for nothing: over a broken account file no seed or instruction file moves', POSIX_ONLY, () =>
{
    for (const [how, refuse, said] of REFUSALS)
        for (const flags of [[], NAME_AGENTS])
        {
            const what = `${how}, ${flags.join(' ') || 'no name answer'}`;
            let found = '';
            const r = ok(team({ install: CLAUDE_ANSWER, inspect: named, lay: (repo) =>
            {
                noTeamKey(repo);
                oldSeed(repo);
                accountFile(repo, BROKEN_ACCOUNT);
                refuse(repo);
                found = named(repo);
            }, runs: [[...MINE, ...flags]] }));
            assert.strictEqual(r.result, found, `${what}: ${r.out}`);
            assert.strictEqual(r.after.status, r.before.status, what);
            assert.match(r.out, said, what);
            assert.doesNotMatch(r.out, /written all the same/, what);
            assert.match(r.out, UNKNOWN_NAME('the account settings\\.json cannot be read \\(not valid JSON\\)'), what);
        }
});

test('a refused --agents-mine team leaves the held own value serving over a broken account file', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: (repo) => { noTeamKey(repo); setLocal(repo, 'cursor'); accountFile(repo, BROKEN_ACCOUNT); fs.chmodSync(localFile(repo), 0o444); }, runs: [['--agents-mine', 'team']] }));
    assert.match(r.out, /^agents: cursor \(yours, \.claude\/settings\.local\.json\)$/m);
    assert.doesNotMatch(r.out, /removes nothing for either/);
});

test('a dropped --agents that leaves Claude Code out renames no CLAUDE.md', POSIX_ONLY, () =>
{
    let found = '';
    const r = ok(team({ scope: 'local', install: CLAUDE_ANSWER, inspect: named, lay: (repo) => { ownClaudeMd(repo); found = named(repo); },
        runs: [['--agents', 'cursor', ...NAME_AGENTS]] }));
    assert.strictEqual(r.result, found, r.out);
    assert.strictEqual(r.after.status, r.before.status);
});

test('a team value without Claude Code takes its name answer as before', POSIX_ONLY, () =>
{
    const r = ok(team({ install: CLAUDE_ANSWER, inspect: named, lay: (repo) => { teamAgentsValue('cursor')(repo); ownClaudeMd(repo); }, runs: [NAME_AGENTS] }));
    assert.match(r.result ?? '', /^instructions-file: agents\n/, r.out);
    assert.doesNotMatch(r.out, OWN_HELD);
});

test('the preflight\'s name line reads the team\'s value in a team project, never a developer\'s', POSIX_ONLY, () =>
{
    const line = (repo: string): string => preflightOut(repo).split('\n').find((l) => l.startsWith('instructions-file:')) ?? '';
    const own = ok(team({ install: CLAUDE_ANSWER, inspect: line, lay: (repo) => { ownClaudeMd(repo); setLocal(repo, 'cursor'); }, runs: [[]] }));
    assert.doesNotMatch(own.result ?? '', /update=agents-only/, own.out);
    const theirs = ok(team({ install: CLAUDE_ANSWER, inspect: line, lay: (repo) => { teamAgentsValue('cursor')(repo); ownClaudeMd(repo); setLocal(repo, 'claude'); }, runs: [[]] }));
    assert.match(theirs.result ?? '', /update=agents-only/, theirs.out);
});

// D16. An install over a committed team file, then one uninstall per entry after the first; `lay` changes the project just
// before the first uninstall, and `before` is the state that uninstall found.
interface Gone { scope?: string; mine?: boolean; teamFile?: boolean; lay?: (repo: string) => void; uninstalls?: number }
const gone = ({ scope = 'project', mine = true, teamFile = true, lay, uninstalls = 1 }: Gone = {}) =>
{
    let before: Seen | null = null;
    const r = seedRun<null, Seen>(['install', ...Array<string>(uninstalls).fill('uninstall')], SEL, {
        failOk: true, each: seen,
        prepare: (repo) => { ignoreLocal(repo); if (teamFile) commitTeam(repo); },
        args: [['--scope', scope, ...(mine ? MINE : [])], ...Array.from({ length: uninstalls }, (_, i) => (repo: string): string[] =>
        {
            if (i === 0) { lay?.(repo); before = seen(repo); }
            return [];
        })],
    });
    assert.deepStrictEqual(r.codes.slice(0, 2), [0, 0], r.errs.join('\n'));
    return { ...r, before: before as unknown as Seen, first: r.steps[1]!, after: r.steps.at(-1)! };
};
// The team's value in the held file: uninstall takes the stack's own seeds out of that file, never this key.
const teamValue = (text: string): unknown => (JSON.parse(text) as { Agents?: unknown }).Agents;
const KEPT_LINK = /!! settings\.local\.json env: ALFRED_CODE_AGENTS kept - \.claude\/settings\.local\.json is a link/;

test('T9: uninstall removes a literal and keeps an edited non-literal', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'user', 'local'])
    {
        const literal = gone({ scope });
        assert.strictEqual(envOf(literal.before.local)[KEY], 'cursor', `${scope}: ${literal.out}`);
        assert.ok(!(KEY in envOf(literal.after.local)), `${scope}: ${literal.after.local}\n${literal.out}`);
        assert.strictEqual(teamValue(literal.after.held), 'claude', scope);
    }
    const edited = gone({ lay: (repo) => setLocal(repo, 'vscode') });
    assert.strictEqual(envOf(edited.after.local)[KEY], 'vscode', edited.out);
    assert.match(edited.out, /!! settings\.local\.json env: ALFRED_CODE_AGENTS kept - \(6 chars\) is not one of claude, cursor, claude,cursor, so it is yours/);
    assert.strictEqual(edited.out.match(/ALFRED_CODE_AGENTS kept/g)?.length, 1, edited.out);
});

test('T9: uninstall takes a value typed by hand that no ledger names, and leaves the other keys', POSIX_ONLY, () =>
{
    for (const teamFile of [true, false])
    {
        const r = gone({ mine: false, teamFile, lay: (repo) => patch(localFile(repo), (data) =>
        {
            data.env = { ...(data.env as object), [KEY]: 'claude,cursor', MY_OWN: 'x' };
            data.myKey = { kept: true };
        }) });
        const after = JSON.parse(r.after.local) as { env?: Record<string, string>; myKey?: unknown };
        assert.strictEqual(after.env?.[KEY], undefined, `${teamFile}: ${r.out}`);
        assert.strictEqual(after.env?.MY_OWN, 'x', r.out);
        assert.deepStrictEqual(after.myKey, { kept: true });
    }
});

test('T9: a second uninstall changes nothing', POSIX_ONLY, () =>
{
    const r = gone({ uninstalls: 2 });
    assert.ok(!(KEY in envOf(r.first.local)), r.first.local);
    // The stamp went with the first run, so the second is refused.
    assert.match(r.errs[2] ?? '', /there is nothing to uninstall/);
    assert.deepStrictEqual([r.after.local, r.after.held, r.after.localAt, r.after.heldAt], [r.first.local, r.first.held, r.first.localAt, r.first.heldAt], r.out);
});

test('T9: uninstall leaves a settings.local.json that does not parse, and names it', POSIX_ONLY, () =>
{
    const r = gone({ lay: (repo) => fs.writeFileSync(localFile(repo), '{') });
    assert.strictEqual(r.after.local, '{', r.out);
    assert.match(r.out, /settings\.local\.json.*nothing of the stack's was removed from it/);
});

test('T9: uninstall keeps the value behind a link of the user, and names it', POSIX_ONLY, () =>
{
    const r = gone({ lay: linkLocal('mine.json') });
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
    assert.match(r.out, KEPT_LINK);
});

test('T9: uninstall keeps the value in a settings.local.json git tracks, and names it', POSIX_ONLY, () =>
{
    const r = gone({ lay: (repo) => { gitIn(repo, 'add', '-f', '.claude/settings.local.json'); gitIn(repo, 'commit', '-qm', 'local'); } });
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
    assert.match(r.out, /!! settings\.local\.json env: ALFRED_CODE_AGENTS kept - \.claude\/settings\.local\.json is tracked by git/);
});

test('T9: uninstall keeps the value in a settings.local.json it cannot write, and names it', { ...POSIX_ONLY, ...(process.getuid?.() === 0 ? { skip: 'root writes anyway' } : {}) }, () =>
{
    const r = gone({ lay: (repo) =>
    {
        // Only the developer's key is left in the file, so no other row asks for a write.
        fs.writeFileSync(localFile(repo), `${JSON.stringify({ env: { [KEY]: 'cursor' } }, null, 2)}\n`);
        fs.chmodSync(localFile(repo), 0o444);
    } });
    assert.strictEqual(envOf(r.after.local)[KEY], 'cursor', r.out);
    assert.match(r.out, /!! settings\.local\.json env: ALFRED_CODE_AGENTS kept - \.claude\/settings\.local\.json is not writable/);
    assert.match(r.out, /is not writable - to take it out by hand, delete the ALFRED_CODE_AGENTS key from \.claude\/settings\.local\.json/);
});

test('T9: a value uninstall leaves on purpose is named with how to take it out by hand, and the stamp goes', POSIX_ONLY, () =>
{
    const byHand = / - to take it out by hand, delete the ALFRED_CODE_AGENTS key from \.claude\/settings\.local\.json$/m;
    for (const [what, lay] of [['non-literal', (repo: string) => setLocal(repo, 'vscode')], ['link', linkLocal('mine.json')]] as const)
    {
        const r = gone({ lay, uninstalls: 2 });
        assert.match(r.outs[1] ?? '', byHand, `${what}: ${r.outs[1]}`);
        // The stamp went with the first run, so the second is refused.
        assert.match(r.errs[2] ?? '', /there is nothing to uninstall/, what);
    }
});

// git that cannot answer for the developer's file under any case of its name, from the second run on (the `unsure` marker).
const ICASE_UNSURE = `case "$*" in *ls-files*icase*) [ -f "$HOME/unsure" ] && exit 128;; esac\nexec ${GIT_REAL} "$@"`;
const unsure = (repo: string): void => fs.writeFileSync(path.join(repo, '..', 'unsure'), '');

test('T9: uninstall keeps the value where git cannot say whether the settings file is tracked', POSIX_ONLY, () =>
{
    const r = seedRun<null, Seen>(['install', 'uninstall'], SEL, {
        failOk: true, each: seen, tools: { git: ICASE_UNSURE }, prepare: (repo) => { ignoreLocal(repo); commitTeam(repo); },
        args: [MINE, (repo: string): string[] => { unsure(repo); return []; }],
    });
    assert.strictEqual(envOf(r.steps.at(-1)!.local)[KEY], 'cursor', r.out);
    assert.match(r.out, /ALFRED_CODE_AGENTS kept - git could not say whether \.claude\/settings\.local\.json is tracked - to take it out by hand/);
});

test('uninstall over a read-only settings.local.json with ledger rows says so, keeps it and the stamp, and exits 1', { ...POSIX_ONLY, ...(process.getuid?.() === 0 ? { skip: 'root writes anyway' } : {}) }, () =>
{
    let held = '';
    const r = seedRun<boolean, Seen>(['install', 'uninstall'], SEL, {
        failOk: true, each: seen, prepare: ignoreLocal, inspect: (repo) => fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')),
        args: [['--scope', 'local'], (repo: string): string[] => { held = readOr(localFile(repo)); fs.chmodSync(localFile(repo), 0o444); return ['--scope', 'local']; }],
    });
    assert.notStrictEqual(held, '');
    assert.strictEqual(r.codes[1], 1, r.out);
    const said = `${r.out}\n${r.errs[1] ?? ''}`;
    assert.doesNotMatch(said, /^\s+at .*\(?node:|EACCES.*\n\s+at /m);
    assert.match(said, /\.claude\/settings\.local\.json cannot be written/);
    assert.strictEqual(r.steps.at(-1)!.local, held);
    assert.strictEqual(r.result, true, 'the stamp stays');
});

// Fix pass 2: where the run cannot tell what serves this developer, the instruction file's name stays - the files, the index and
// the stamp's answer.
const UNKNOWN_NAME = (why: string): RegExp => new RegExp(`!! instructions-file: ${why}, so what serves you is unknown and no instruction file is renamed`);
const BROKEN_OWN = '{ "env": { "ALFRED_CODE_AGENTS": "cursor" }, }\n';
const breakOwn = (repo: string): void => { fs.mkdirSync(path.dirname(localFile(repo)), { recursive: true }); fs.writeFileSync(localFile(repo), BROKEN_OWN); };
const accountFile = (repo: string, text: string): void =>
{
    fs.mkdirSync(path.join(repo, '..', 'acct'), { recursive: true });
    fs.writeFileSync(path.join(repo, '..', 'acct', 'settings.json'), text);
};
const seedClaudeMd = (repo: string): void => { gitIn(repo, 'add', '-f', '.claude/CLAUDE.md'); gitIn(repo, 'commit', '-qm', 'the seed'); };
const UNSURE_GIT = `case "$*" in *ls-files*) [ -f "$HOME/unsure" ] && exit 128;; esac\nexec ${GIT_REAL} "$@"`;

test('a broken own file renames no instruction file and records no name answer', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
        for (const [file, lay] of [['.claude/CLAUDE.md', seedClaudeMd], ['CLAUDE.md', ownClaudeMd]] as const)
            for (const flags of [[], NAME_AGENTS])
            {
                const what = `${scope}, ${file}, ${flags.join(' ') || 'no name answer'}`;
                let found = '';
                const r = team({ scope, install: CLAUDE_ANSWER, inspect: named, lay: (repo) => { lay(repo); breakOwn(repo); found = named(repo); }, runs: [flags] });
                assert.strictEqual(r.result, found, `${what}: ${r.out}`);
                assert.strictEqual(r.after.status, r.before.status, what);
                if (flags.length) assert.match(r.out, UNKNOWN_NAME('\\.claude/settings\\.local\\.json cannot be read \\(not valid JSON\\)'), what);
            }
});

test('a broken own file takes no claude answer either', POSIX_ONLY, () =>
{
    let found = '';
    const r = team({ inspect: named, lay: (repo) => { gitIn(repo, 'add', '-f', '.claude/AGENTS.md'); gitIn(repo, 'commit', '-qm', 'the seed'); breakOwn(repo); found = named(repo); }, runs: [CLAUDE_ANSWER] });
    assert.match(found, /\.claude\/AGENTS\.md/);
    assert.strictEqual(r.result, found, r.out);
});

test('a git with no answer renames no instruction file where the developer holds a value, own or account', POSIX_ONLY, () =>
{
    // An account value serves only over no team key: with one set the team's value wins, and nothing is unknown.
    const account = (repo: string): void => accountFile(repo, `{ "env": { "${KEY}": "cursor" } }\n`);
    for (const [whose, held] of [['own and account', (repo: string) => { setLocal(repo, 'cursor'); account(repo); }], ['account', (repo: string) => { noTeamKey(repo); account(repo); }]] as const)
        for (const scope of ['project', 'local'])
            for (const flags of [[], NAME_AGENTS])
            {
                const what = `${whose}, ${scope}, ${flags.join(' ') || 'no name answer'}`;
                let found = '';
                const r = team({ scope, install: CLAUDE_ANSWER, inspect: named, tools: { git: UNSURE_GIT }, lay: (repo) => { seedClaudeMd(repo); held(repo); found = named(repo); unsure(repo); }, runs: [flags] });
                assert.strictEqual(r.result, found, `${what}: ${r.out}`);
                assert.strictEqual(r.after.status, r.before.status, what);
                if (flags.length) assert.match(r.out, UNKNOWN_NAME('git could not say whether variables\\.json is the team\'s'), what);
            }
});

test('an edited .claude/CLAUDE.md is no seed to move, so an own value prints no held line', POSIX_ONLY, () =>
{
    const r = ok(team({ install: CLAUDE_ANSWER, lay: (repo) =>
    {
        const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
        fs.writeFileSync(stamp, readOr(stamp).replace(/^instructions-file:.*\n/m, ''));
        fs.appendFileSync(path.join(repo, '.claude', 'CLAUDE.md'), 'edited\n');
    }, runs: [MINE] }));
    assert.doesNotMatch(r.out, OWN_HELD);
});

const nameLine = (repo: string): string => preflightOut(repo).split('\n').find((l) => l.startsWith('instructions-file:')) ?? '';

test('the preflight\'s name line never says agents-only on a choice it cannot know', POSIX_ONLY, () =>
{
    const cursorTeam = (then: (repo: string) => void) => (repo: string): void => { teamAgentsValue('cursor')(repo); ownClaudeMd(repo); then(repo); };
    const rows: [string, (repo: string) => void, Record<string, string>][] = [
        ['a broken own file', cursorTeam(breakOwn), {}],
        ['a git with no answer', cursorTeam((repo) => { setLocal(repo, 'cursor'); unsure(repo); }), { git: UNSURE_GIT }],
        ['a broken team file', (repo) => { ownClaudeMd(repo); setLocal(repo, 'cursor'); fs.writeFileSync(heldFile(repo), '{ oops\n'); }, {}],
    ];
    for (const [what, lay, tools] of rows)
    {
        const r = team({ install: CLAUDE_ANSWER, inspect: nameLine, lay, tools, runs: [[]] });
        assert.match(r.result ?? '', /^instructions-file: /, `${what}: ${r.out}`);
        assert.doesNotMatch(r.result ?? '', /update=agents-only/, what);
    }
});

// An own value outranks the account file, so a broken account file changes nothing for it.
const BROKEN_ACCOUNT = `{ "env": { "${KEY}": "claude" }, }\n`;
const rulesOf = (repo: string): string => { try { return fs.readdirSync(path.join(repo, '.claude', 'rules')).sort().join(','); } catch { return ''; } };
const ACCOUNT_SAID = /the account settings\.json cannot be read \(not valid JSON\)/;

test('a broken account file changes nothing for a developer with a value of their own and no team key', POSIX_ONLY, () =>
{
    let found = 'unset';
    const r = ok(team({ inspect: rulesOf, lay: (repo) => { noTeamKey(repo); setLocal(repo, 'cursor'); }, later: (repo) => { found = rulesOf(repo); accountFile(repo, BROKEN_ACCOUNT); }, runs: [[], []] }));
    assert.strictEqual(r.result, found, r.out);
    assert.match(r.out, /^agents: cursor \(yours, \.claude\/settings\.local\.json\)$/m);
    assert.doesNotMatch(r.out, /removes nothing for either/);
});

const UNROOTED = { ...POSIX_ONLY, ...(process.getuid?.() === 0 ? { skip: 'root writes anyway' } : {}) };
const TEAM = ['--agents-mine', 'team'];
const dataDir = (repo: string): string => path.join(repo, '.alfred');

test('a removal takes the own value whether variables.json is locked, its folder closed or neither', UNROOTED, () =>
{
    const rows: [string, (repo: string) => void][] = [
        ['a normal removal', () => {}],
        ['variables.json locked', (repo) => fs.chmodSync(heldFile(repo), 0o444)],
        ['the folder not writable', (repo) => fs.chmodSync(dataDir(repo), 0o555)],
    ];
    for (const [what, lay] of rows)
    {
        const r = ok(team({ inspect: (repo) => { fs.chmodSync(dataDir(repo), 0o755); return ''; }, lay: (repo) => { setLocal(repo, 'cursor'); lay(repo); }, runs: [TEAM] }));
        assert.ok(!(KEY in envOf(r.after.local)), `${what}: ${r.after.local}\n${r.out}`);
        if (what === 'a normal removal') assert.doesNotMatch(r.out, /\d+ keys moved/, r.out);
    }
});

// The copies on disk and the exclude pairs that hide them.
const excluded = (text: string): string[] => [...text.matchAll(/\.cursor\/rules\/(.+)\.mdc$/gm)].map((m) => `${m[1]}.mdc`);
const editOne = (repo: string): void => fs.appendFileSync(path.join(repo, '.cursor', 'rules', 'markdown-docs.mdc'), 'mine\n');

test('M2: a copy the removal leaves keeps its exclude pair', POSIX_ONLY, () =>
{
    const r = ok(team({ later: editOne, runs: [MINE, TEAM] }));
    assert.deepStrictEqual(r.after.mdc, ['markdown-docs.mdc'], r.out);
    assert.deepStrictEqual(excluded(r.after.exclude), ['markdown-docs.mdc'], r.out);
    assert.strictEqual(r.after.status, r.before.status);
});

test('M3: removing the own value takes its .mdc files where the team names no agents', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: noTeamKey, runs: [MINE, TEAM] }));
    assert.notDeepStrictEqual(r.first.mdc, []);
    assert.deepStrictEqual(r.after.mdc, [], r.out);
    assert.deepStrictEqual(excluded(r.after.exclude), [], r.out);
});

const cursorLine = (repo: string): string => stampLine(repo, 'cursor-rules');
const CURSOR_INSTALL = ['--agents', 'cursor'];

test('--agents-mine team with no own value held changes nothing a run without the flag would not', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'user', 'local'])
    {
        const row = (flags: string[]) => ok(team({ scope, install: CURSOR_INSTALL, inspect: cursorLine, lay: noTeamKey, runs: [flags] }));
        const [control, asked] = [row([]), row(TEAM)];
        const held = (r: ReturnType<typeof row>) => [[...r.after.mdc].sort(), excluded(r.after.exclude).sort(), r.after.status, r.result];
        assert.notDeepStrictEqual(control.before.mdc, [], scope);
        assert.deepStrictEqual(held(asked), held(control), `${scope}: ${asked.out}`);
    }
});

test('removing the own value over a tracked stamp says so and changes no Cursor file', POSIX_ONLY, () =>
{
    for (const tracked of [true, false])
    {
        const r = ok(team({ inspect: cursorLine, lay: (repo) => { noTeamKey(repo); }, later: (repo) =>
        {
            gitIn(repo, 'add', '-f', '.claude/alfred-code.stamp', ...(tracked ? ['.cursor/rules'] : []));
            gitIn(repo, 'commit', '-qm', 'the stamp');
        }, runs: [MINE, TEAM] }));
        assert.match(r.out, /agents: cursor is left out for you here, but \.claude\/alfred-code\.stamp is tracked/, `${tracked}: ${r.out}`);
        assert.deepStrictEqual([r.after.mdc, excluded(r.after.exclude)], [r.first.mdc, excluded(r.first.exclude)], `${tracked}`);
        assert.match(r.result ?? '', /^cursor-rules: \S/, `${tracked}: ${r.result}`);
    }
});

test('uninstall over a folder where a settings file belongs exits 1, and a dangling link does not stop it', UNROOTED, () =>
{
    const run = (lay: (file: string) => void) => seedRun<boolean>(['install', 'uninstall'], SEL, {
        failOk: true, prepare: ignoreLocal, inspect: (repo) => fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')),
        args: [['--scope', 'local'], (repo: string): string[] => { lay(path.join(repo, '.claude', 'settings.json')); return ['--scope', 'local']; }],
    });
    const folder = run((file) => { fs.rmSync(file, { force: true }); fs.mkdirSync(file); });
    assert.strictEqual(folder.codes[1], 1, folder.out);
    assert.match(`${folder.out}\n${folder.errs[1] ?? ''}`, /\.claude\/settings\.json cannot be read - nothing was removed/);
    assert.strictEqual(folder.result, true, 'the stamp stays');
    const dangling = run((file) => { fs.rmSync(file, { force: true }); fs.symlinkSync(`${file}.gone`, file); });
    assert.strictEqual(dangling.codes[1], 0, `${dangling.out}\n${dangling.errs[1] ?? ''}`);
    assert.strictEqual(dangling.result, false, dangling.out);
});

test('M1: a served account value that differs from the team\'s is printed', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: (repo) => { noTeamKey(repo); accountFile(repo, `{ "env": { "${KEY}": "cursor" } }\n`); }, runs: [[]] }));
    assert.match(r.out, /^agents: cursor \(yours, the account settings\.json\)$/m);
});

test('M4: --print-plan names a settings.local.json it cannot read', POSIX_ONLY, () =>
{
    const r = ok(team({ lay: breakOwn, runs: [['--print-plan']] }));
    assert.match(r.out, /!! agents: \.claude\/settings\.local\.json cannot be read \(not valid JSON\) - fix it before the next update/);
});

test('uninstall over a settings.local.json it cannot read exits 1 before any change', UNROOTED, () =>
{
    let held = '';
    const r = seedRun<boolean, Seen>(['install', 'uninstall'], SEL, {
        failOk: true, each: seen, prepare: ignoreLocal,
        inspect: (repo) => { fs.chmodSync(localFile(repo), 0o644); return readOr(localFile(repo)) === held && fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')); },
        args: [['--scope', 'local'], (repo: string): string[] => { held = readOr(localFile(repo)); fs.chmodSync(localFile(repo), 0o000); return ['--scope', 'local']; }],
    });
    assert.notStrictEqual(held, '');
    assert.strictEqual(r.codes[1], 1, r.out);
    assert.match(`${r.out}\n${r.errs[1] ?? ''}`, /\.claude\/settings\.local\.json cannot be read - nothing was removed and the stamp stays/);
    assert.strictEqual(r.result, true, 'the file and the stamp stay');
});

test('--agents-mine writes and removes over a broken account file, and says it cannot be read', POSIX_ONLY, () =>
{
    const written = ok(team({ lay: (repo) => { noTeamKey(repo); accountFile(repo, BROKEN_ACCOUNT); }, runs: [MINE] }));
    assert.strictEqual(envOf(written.after.local)[KEY], 'cursor', written.out);
    assert.match(written.out, ACCOUNT_SAID);
    const removed = ok(team({ inspect: rulesOf, lay: (repo) => { noTeamKey(repo); setLocal(repo, 'cursor'); accountFile(repo, BROKEN_ACCOUNT); }, runs: [['--agents-mine', 'team']] }));
    assert.ok(!(KEY in envOf(removed.after.local)), removed.out);
    assert.match(removed.out, ACCOUNT_SAID);
    assert.match(removed.result ?? '', /alfred-security\.md/);
});
