// --agents-mine in the settings pass: one developer's own agents value lands in settings.local.json, never in a file git tracks
// and with no ledger row. The refusals themselves and the team read are install-agents.test.mts's.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';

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

interface Case { scope?: string; commit?: boolean; lay?: (repo: string, work: string) => void; runs: string[][]; tools?: Record<string, string>; inspect?: (repo: string) => string }
// An install that writes the team project's files, then one update per entry of `runs`. `before` is the state the first update found.
const team = ({ scope = 'project', commit = true, lay, runs, tools = {}, inspect }: Case) =>
{
    let before: Seen | null = null;
    const r = seedRun<string | null, Seen>(['install', ...runs.map(() => 'update')], SEL, {
        failOk: true, tools, each: seen, prepare: ignoreLocal, ...(inspect ? { inspect } : {}),
        args: [['--scope', scope], ...runs.map((flags, i) => (repo: string, work: string): string[] =>
        {
            if (i === 0)
            {
                if (commit) commitTeam(repo);
                lay?.(repo, work);
                before = seen(repo);
            }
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
    assert.match(r.errs[1]!, /pass --agents-mine claude\|cursor\|claude,cursor/);
    assert.strictEqual(r.after.local, r.before.local);
    assert.strictEqual(r.after.held, r.before.held);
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

// The update preflight's agents line over the run's project, in the sandbox account and with no stack env.
const preflightLine = (repo: string): string =>
{
    const root = path.join(import.meta.dirname, '..');
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: path.join(repo, '..'), CLAUDE_CONFIG_DIR: path.join(repo, '..', 'acct'),
        PATH: `${path.join(repo, '..', 'bin')}${path.delimiter}${process.env.PATH}` };
    for (const key of Object.keys(env)) if (key.startsWith('ALFRED_CODE_')) delete env[key];
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'update-preflight.js'), '--snapshot', root, '--root', repo, '--fixture', path.join(repo, '..', 'none.json')],
        { encoding: 'utf8', env, cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    return out.split('\n').find((line) => line.startsWith('agents:')) ?? '';
};
const noTeamKey = (repo: string): void =>
{
    patch(heldFile(repo), (data) => { delete data.Agents; });
    gitIn(repo, 'commit', '-qam', 'no key');
};
const KEEP = ['--agents', 'claude,cursor'];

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
    assert.strictEqual((JSON.parse(r.after.held) as { Agents?: unknown }).Agents !== undefined, true, r.out);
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
