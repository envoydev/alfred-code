// A developer's own agents value in a team project, for the passes that touch only their machine: the native rule copies, the
// Cursor rule files and Claude Code's tuning. The settings write of --agents-mine is install-agents-mine.test.mts's.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
import { hasMarker } from '../stack/hooks/rules-session-read.mts';
import { readAgents } from '../scripts/install/agents-read.mts';
import { AGENTS_MINE_REMOVE, unsavedFlag } from '../scripts/install/agents-mine.mts';

const SEL = 'rule markdown-docs\n';
const KEY = 'ALFRED_CODE_AGENTS';
const readOr = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const filesIn = (dir: string, ext: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(ext)).sort() : []);
const nativeDir = (repo: string): string => path.join(repo, '.claude', 'rules');
const cursorDir = (repo: string): string => path.join(repo, '.cursor', 'rules');
const markedIn = (repo: string): string[] => filesIn(nativeDir(repo), '.md').filter((f) => hasMarker(readOr(path.join(nativeDir(repo), f))));
const stampLine = (repo: string, key: string): string =>
    readOr(path.join(repo, '.claude', 'alfred-code.stamp')).split('\n').find((l) => l.startsWith(`${key}:`)) ?? '';
const gitIn = (repo: string, ...a: string[]): string =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const excludeAt = (repo: string): string => path.join(repo, '.git', 'info', 'exclude');
const ignore = (repo: string, ...lines: string[]): void => fs.appendFileSync(excludeAt(repo), `${lines.join('\n')}\n`);
const ignoreLocal = (repo: string): void => fs.writeFileSync(excludeAt(repo), '.claude/settings.local.json\n');
const heldFile = (repo: string): string => path.join(repo, '.alfred', 'variables.json');
// The team's variables file committed by hand, with no Agents key where `value` is null.
const commitTeam = (repo: string, value: string | null): void =>
{
    const data = JSON.parse(readOr(heldFile(repo)) || '{}') as Record<string, unknown>;
    if (value === null) delete data.Agents;
    else data.Agents = value;
    fs.mkdirSync(path.dirname(heldFile(repo)), { recursive: true });
    fs.writeFileSync(heldFile(repo), `${JSON.stringify(data, null, 2)}\n`);
    gitIn(repo, 'add', '-f', '.alfred/variables.json');
    gitIn(repo, 'commit', '-qm', 'team values');
};
const commitPaths = (repo: string, ...paths: string[]): void => { gitIn(repo, 'add', '-f', ...paths); gitIn(repo, 'commit', '-qm', 'team files'); };
const dropNative = (repo: string): void => { for (const f of markedIn(repo)) fs.rmSync(path.join(nativeDir(repo), f)); };
const copies = (repo: string): string[] => markedIn(repo).map((f) => `${f}\n${readOr(path.join(nativeDir(repo), f))}`);

interface Seen
{
    native: string[]; copies: string[]; mdc: string[]; exclude: string; cursorIgnore: string; status: string; ruleStatus: string;
    stamp: Record<string, string>; hooks: string; held: string; seed: string[];
}
const seen = (repo: string): Seen => ({
    native: markedIn(repo), copies: copies(repo), mdc: filesIn(cursorDir(repo), '.mdc'), exclude: readOr(excludeAt(repo)),
    cursorIgnore: readOr(path.join(repo, '.cursor', '.gitignore')),
    status: gitIn(repo, 'status', '--porcelain', '--untracked-files=no'), ruleStatus: gitIn(repo, 'status', '--porcelain', '--', '.claude/rules'),
    stamp: Object.fromEntries(['cursor-rules', 'created-dirs', 'told-tracked'].map((k) => [k, stampLine(repo, k)])),
    hooks: readAgents(repo, { configDir: path.join(path.dirname(repo), 'acct') }).value, held: readOr(heldFile(repo)),
    seed: ['CLAUDE.md', 'AGENTS.md'].filter((f) => fs.existsSync(path.join(repo, '.claude', f))),
});

type Lay = (repo: string, work: string) => void;
interface Case { scope?: string; value?: string | null; commit?: boolean; install?: string[]; lay?: Lay; between?: Lay[]; runs: string[][]; tools?: Record<string, string> }
// An install, then one update per entry of `runs`. The team file is committed and `lay` run before the first update, `between[i]`
// before update i + 1. `before` is the state the first update found.
const team = ({ scope = 'project', value = 'claude', commit = true, install = [], lay, between = [], runs, tools = {} }: Case) =>
{
    let before: Seen | null = null;
    const r = seedRun<null, Seen>(['install', ...runs.map(() => 'update')], SEL, {
        failOk: true, tools, each: seen, prepare: ignoreLocal,
        args: [['--scope', scope, ...install], ...runs.map((flags, i) => (repo: string, work: string): string[] =>
        {
            if (i === 0)
            {
                if (commit) commitTeam(repo, value);
                lay?.(repo, work);
                before = seen(repo);
            }
            else between[i - 1]?.(repo, work);
            return ['--scope', scope, '--installed-only', ...flags];
        })],
    });
    assert.deepStrictEqual(r.codes, r.codes.map(() => 0), r.errs.join('\n'));
    return { ...r, before: before as unknown as Seen, after: r.steps.at(-1)!, first: r.steps[1]!, installed: r.steps[0]! };
};
const mine = (value: string): string[] => ['--agents-mine', value];
const pairsFor = (s: Seen): void =>
{
    assert.ok(s.mdc.length > 0, 'the .mdc files are written');
    for (const name of s.mdc) assert.match(s.exclude, new RegExp(`/\\.cursor/rules/${name.replace(/\./g, '\\.')}$`, 'm'), name);
};
const noPairs = (s: Seen): void => assert.doesNotMatch(s.exclude, /\.cursor\/rules\//);
const KEPT = (file: string): string => `  rule kept: .claude/rules/${file} - git tracks it, or could not say it does not - the team's copy stays`;
const STAMP_WRITTEN = 'agents: cursor is yours here, but .claude/alfred-code.stamp is tracked, so no Cursor rule file is written for it';
const STAMP_REMOVED = 'agents: cursor is left out for you here, but .claude/alfred-code.stamp is tracked, so no Cursor rule file is removed for it';
const GIT_REAL = process.platform === 'win32' ? '' : execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const gitStub = (pattern: string): string => `case "$*" in ${pattern}) exit 128;; esac\nexec ${GIT_REAL} "$@"`;
// The stub fails only once `work/broken` exists, so the runs before it see a working git.
const laterStub = (pattern: string): string => `case "$*" in ${pattern}) [ -f "$HOME/broken" ] && exit 128;; esac\nexec ${GIT_REAL} "$@"`;
const breakGit: Lay = (_repo, work) => fs.writeFileSync(path.join(work, 'broken'), '');

test('T4: mine claude,cursor over a team claude at project scope writes .mdc files with their exclude pairs', POSIX_ONLY, () =>
{
    const r = team({ runs: [mine('claude,cursor')] });
    pairsFor(r.after);
    assert.strictEqual(r.after.cursorIgnore, r.before.cursorIgnore, '.cursor/.gitignore untouched');
    assert.strictEqual(r.after.status, '');
});

test('T4: mine cursor over a team claude,cursor with tracked native copies keeps and names them, deletes none', POSIX_ONLY, () =>
{
    const r = team({ value: 'claude,cursor', lay: (repo) => commitPaths(repo, '.claude/rules'), runs: [mine('cursor')] });
    assert.ok(r.before.native.length > 0);
    assert.deepStrictEqual(r.after.copies, r.before.copies);
    for (const file of r.before.native) assert.ok(r.out.includes(KEPT(file)), r.out);
    assert.strictEqual(r.after.ruleStatus, '');
    // The team's copy is not the user's: the report does not count it as kept, yours.
    const report = r.out.split('\n').find((l) => l.startsWith('==> report:')) ?? '';
    assert.match(report, /kept, yours/);
    for (const file of r.before.native) assert.doesNotMatch(report, new RegExp(`(?<![-\\w])rule ${file.slice(0, -3)}(?![-\\w])`), report);
});

const NOT_WRITTEN = /^(==> +)? *native rules: (\d+) not written - git does not ignore \.claude\/rules here, or could not say; the session start sends them \(add \.claude\/rules\/ to \.git\/info\/exclude to have them written\)$/gm;

test('T4: a native copy where git does not ignore its path is not written, and one line counts them', POSIX_ONLY, () =>
{
    const bare = team({ value: 'cursor', lay: dropNative, runs: [mine('claude')] });
    assert.deepStrictEqual(bare.after.native, []);
    const said = [...bare.out.matchAll(NOT_WRITTEN)];
    assert.strictEqual(said.length, 1, bare.out);
    assert.strictEqual(Number(said[0]![2]), bare.installed.native.length);
    const ignored = team({ value: 'cursor', lay: (repo) => { dropNative(repo); ignore(repo, '.claude/rules/'); }, runs: [mine('claude')] });
    assert.ok(ignored.after.native.length > 0, ignored.out);
    assert.doesNotMatch(ignored.out, /not written - git does not ignore/);
});

test('T4: mine claude over a team claude,cursor writes and prunes native copies as today', POSIX_ONLY, () =>
{
    const stale = 'gone-rule.md';
    const r = team({ value: 'claude,cursor', lay: (repo) =>
    {
        const first = markedIn(repo)[0]!;
        fs.writeFileSync(path.join(nativeDir(repo), stale), readOr(path.join(nativeDir(repo), first)));
        fs.rmSync(path.join(nativeDir(repo), first));
    }, runs: [mine('claude')] });
    assert.ok(!r.after.native.includes(stale), r.out);
    assert.strictEqual(r.after.native.length, r.installed.native.length);
});

test('T4: mine cursor over a team claude,cursor writes .mdc files with no exclude pair at project scope', POSIX_ONLY, () =>
{
    const r = team({ value: 'claude,cursor', runs: [mine('cursor')] });
    assert.ok(r.after.mdc.length > 0, r.out);
    noPairs(r.after);
});

test('T4: a tracked stamp with differing Cursor bits writes no .mdc and says the line on each run', POSIX_ONLY, () =>
{
    const r = team({ lay: (repo) => commitPaths(repo, '.claude/alfred-code.stamp'), runs: [mine('claude,cursor'), []] });
    for (const out of r.outs.slice(1)) assert.ok(out.includes(STAMP_WRITTEN), out);
    assert.deepStrictEqual(r.after.mdc, []);
    noPairs(r.after);
    assert.deepStrictEqual(r.after.stamp, r.before.stamp);
});

test('T4: git answering 128 for the stamp counts as tracked - no .mdc, the tracked-stamp line (grade finding 2)', POSIX_ONLY, () =>
{
    const r = team({ tools: { git: gitStub('*ls-files*alfred-code.stamp') }, runs: [mine('claude,cursor')] });
    assert.ok(r.out.includes(STAMP_WRITTEN), r.out);
    assert.deepStrictEqual(r.after.mdc, []);
    noPairs(r.after);
    assert.strictEqual(r.after.stamp['cursor-rules'], r.before.stamp['cursor-rules']);
});

test('T4: a developer who leaves Cursor out over a tracked stamp keeps the .mdc files and gets the mirror line', POSIX_ONLY, () =>
{
    const r = team({ value: 'claude,cursor', runs: [[], mine('claude')], between: [(repo) => commitPaths(repo, '.claude/alfred-code.stamp')] });
    assert.ok(r.first.mdc.length > 0, r.outs[1]);
    assert.ok(r.out.includes(STAMP_REMOVED), r.out);
    assert.deepStrictEqual(r.after.mdc, r.first.mdc);
});

// The install writes Claude Code's tuning keys, so there is something to name once it is left out.
const AUTO = ['--auto-compact', 'on'];
const TUNING = /^ {2}modes: Claude Code is not served here \(ALFRED_CODE_AGENTS\) - autoCompactEnabled/m;

test('T4: differing Claude Code bits with the tuning left keep told-tracked unchanged and say the line on every run', POSIX_ONLY, () =>
{
    const r = team({ value: 'claude,cursor', install: AUTO, runs: [mine('cursor'), []] });
    for (const out of r.outs.slice(1)) assert.match(out, TUNING);
    assert.strictEqual(r.after.stamp['told-tracked'], r.before.stamp['told-tracked']);
    assert.doesNotMatch(r.after.stamp['told-tracked']!, /tuning-left/);
});

test('T4: a developer served Claude Code over a team that is not keeps the team\'s told entry', POSIX_ONLY, () =>
{
    const r = team({ value: 'cursor', install: AUTO, runs: [[], mine('claude')] });
    assert.match(r.first.stamp['told-tracked']!, /tuning-left:claude/);
    assert.match(r.after.stamp['told-tracked']!, /tuning-left:claude/);
});

test('T3: on an --agents-mine team run the native copies and Cursor files follow the team read', POSIX_ONLY, () =>
{
    const r = team({ runs: [mine('cursor'), mine('team')] });
    assert.ok(r.first.mdc.length > 0, r.outs[1]);
    assert.ok(r.after.native.length > 0, r.out);
    assert.deepStrictEqual(r.after.mdc, [], r.out);
});

test('T4: a team project with no team key and an account value cursor serves cursor', POSIX_ONLY, () =>
{
    // The account value is read by the run that installs, over a team file already committed.
    const r = seedRun<Seen>('install', SEL, {
        inspect: seen, prepare: (repo, work) =>
        {
            ignoreLocal(repo);
            commitTeam(repo, null);
            fs.mkdirSync(path.join(work, 'acct'), { recursive: true });
            fs.writeFileSync(path.join(work, 'acct', 'settings.json'), JSON.stringify({ env: { [KEY]: 'cursor' } }));
        }, args: ['--scope', 'project'],
    });
    assert.match(r.out, /^agents: claude,cursor \(default - both\)$/m);
    assert.deepStrictEqual(r.result.native, []);
    assert.strictEqual(r.result.hooks, 'cursor');
    pairsFor(r.result);
});

test('T4: mine cursor over an absent team key at project scope writes .mdc files with their exclude pairs (Finding 13)', POSIX_ONLY, () =>
{
    const r = team({ value: null, runs: [mine('cursor')] });
    pairsFor(r.after);
    assert.strictEqual(r.after.status, '');
    assert.strictEqual(r.after.held, r.before.held);
});

test('T4: mine cursor over an absent team key with the stamp tracked writes no .mdc and says the line (Finding 13)', POSIX_ONLY, () =>
{
    const r = team({ value: null, lay: (repo) => commitPaths(repo, '.claude/alfred-code.stamp'), runs: [mine('cursor')] });
    assert.ok(r.out.includes(STAMP_WRITTEN), r.out);
    assert.deepStrictEqual(r.after.mdc, []);
    noPairs(r.after);
    assert.deepStrictEqual(r.after.stamp, r.before.stamp);
});

test('T4: mine claude,cursor over an absent team key writes the native copies a run without it writes (Finding 13)', POSIX_ONLY, () =>
{
    const plain = team({ value: null, lay: dropNative, runs: [[]] });
    const own = team({ value: null, lay: dropNative, runs: [mine('claude,cursor')] });
    assert.ok(plain.after.native.length > 0);
    assert.deepStrictEqual(own.after.copies, plain.after.copies);
    pairsFor(own.after);
});

// The read side sees no team project where git cannot answer, so the developer's earlier cursor serves: the team's copies stay.
for (const scope of ['project', 'local'])
    test(`Unserved prune: a git that answers 128 for ls-files keeps the tracked marked copies, ${scope} scope`, POSIX_ONLY, () =>
    {
        const r = team({ scope, tools: { git: laterStub('*ls-files*') }, lay: (repo) => commitPaths(repo, '.claude/rules'),
            runs: [mine('cursor'), []], between: [breakGit] });
        assert.match(r.out, /^agents: cursor \(saved\)$/m);
        assert.doesNotMatch(r.out, /\(yours,/);
        assert.ok(r.before.native.length > 0);
        assert.deepStrictEqual(r.after.copies, r.before.copies);
        for (const file of r.before.native) assert.ok(r.out.includes(KEPT(file)), r.out);
        assert.strictEqual(r.after.ruleStatus, '');
    });

test('Unserved prune: outside a team project a marked copy git does not track is removed as today', POSIX_ONLY, () =>
{
    const r = team({ value: 'cursor', commit: false, lay: (repo) => { fs.mkdirSync(path.dirname(heldFile(repo)), { recursive: true }); fs.writeFileSync(heldFile(repo), '{\n  "Agents": "cursor"\n}\n'); }, runs: [[]] });
    assert.ok(r.before.native.length > 0);
    assert.deepStrictEqual(r.after.native, []);
    for (const file of r.before.native) assert.match(r.out, new RegExp(`rule removed: \\.claude/rules/${file.replace(/\./g, '\\.')} - Claude Code is not served here`));
});

const breakHeld: Lay = (repo) => fs.writeFileSync(heldFile(repo), '{');

// git's answer for the variables file is unknown while the developer has a value of their own: nothing is taken from either side.
const GIT_DOUBT = 'agents: git could not say whether variables.json is the team\'s here, so the Cursor rule files stay as they are';
const healGit: Lay = (_repo, work) => fs.rmSync(path.join(work, 'broken'));
const statusAll = (repo: string): string => gitIn(repo, 'status', '--porcelain', '--untracked-files=all').split('\n').filter((l) => !l.endsWith('alfred-code.stamp')).join('\n');
// The developer's run, a run while `git ls-files` fails, and a healed one. `all` holds the full git status after the first two.
// `hurt` and `mend` change files around the broken run; `brokenFlags` are that run's own.
const doubted = (o: Case & { flags: string[]; brokenFlags?: string[]; hurt?: Lay; mend?: Lay }) =>
{
    const all: string[] = [];
    const note: Lay = (repo) => { all.push(statusAll(repo)); };
    const r = team({ ...o, tools: { git: laterStub('*ls-files*') }, runs: [o.flags, o.brokenFlags ?? [], []],
        between: [(repo, work) => { note(repo, work); o.hurt?.(repo, work); breakGit(repo, work); }, (repo, work) => { note(repo, work); o.mend?.(repo, work); healGit(repo, work); }] });
    return { ...r, mineRun: r.first, broken: r.steps[2]!, healed: r.after, all };
};
// The developer's run left the tree as the broken and the healed runs found it.
const cleanAfter = (repo: Seen[], all: string[]): void =>
{
    assert.strictEqual(all[1], all[0], 'git status is as the developer\'s run left it');
    for (const step of repo.slice(1)) assert.strictEqual(step.status, repo[0]!.status, 'no tracked file changes');
};

const VERSIONING = ['--docs-versioning', 'local'];

test('unknown git: the folder pass keeps a tracked .cursor/.gitignore a developer without Cursor would drop', POSIX_ONLY, () =>
{
    const r = doubted({ value: 'claude,cursor', install: VERSIONING, lay: (repo) => commitPaths(repo, '.claude/alfred-code.stamp', '.cursor/.gitignore'),
        runs: [], flags: mine('claude') });
    assert.notStrictEqual(r.mineRun.cursorIgnore, '');
    for (const step of [r.broken, r.healed])
    {
        assert.strictEqual(step.cursorIgnore, r.mineRun.cursorIgnore, r.outs[2]);
        assert.strictEqual(step.stamp['created-dirs'], r.mineRun.stamp['created-dirs']);
    }
    cleanAfter([r.mineRun, r.broken, r.healed], r.all);
});

test('unknown git: the folder pass makes no .cursor/.gitignore for a developer who adds Cursor', POSIX_ONLY, () =>
{
    const r = doubted({ install: VERSIONING, runs: [], flags: mine('claude,cursor') });
    assert.strictEqual(r.mineRun.cursorIgnore, '');
    for (const step of [r.broken, r.healed])
    {
        assert.strictEqual(step.cursorIgnore, '', r.outs[2]);
        assert.strictEqual(step.stamp['created-dirs'], r.mineRun.stamp['created-dirs']);
    }
    cleanAfter([r.mineRun, r.broken, r.healed], r.all);
});

const SEEDED = ['--instructions-file', 'claude'];
const RENAME = ['--instructions-file', 'agents'];

test('unknown git: --instructions-file agents keeps the seeded CLAUDE.md of a team that leaves Claude Code out', POSIX_ONLY, () =>
{
    const r = doubted({ value: 'cursor', install: SEEDED, runs: [], flags: mine('claude'), brokenFlags: RENAME });
    // The answer given without git's is not recorded, so the healed run has none to apply and the seed stays.
    assert.deepStrictEqual([r.mineRun.seed, r.broken.seed, r.healed.seed], [['CLAUDE.md'], ['CLAUDE.md'], ['CLAUDE.md']], r.outs[2]);
    cleanAfter([r.mineRun, r.broken, r.healed], r.all);
});

test('pin: with git working the team\'s value decides the seeded CLAUDE.md as today', POSIX_ONLY, () =>
{
    // A team that leaves Claude Code out keeps the seed on the answering run; the saved answer moves it on the next plain update.
    for (const [value, seed] of [['cursor', 'CLAUDE.md'], ['claude', 'AGENTS.md']] as const)
    {
        const r = team({ value, install: SEEDED, runs: [mine('claude'), RENAME, []] });
        assert.deepStrictEqual([r.steps[2]!.seed, r.after.seed], [[seed], ['AGENTS.md']], r.out);
    }
});

const accountValue = (value: string): Lay => (_repo, work) =>
{
    const file = path.join(work, 'acct', 'settings.json');
    const data = JSON.parse(readOr(file) || '{}') as { env?: Record<string, string> };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ...data, env: { ...data.env, [KEY]: value } }, null, 2)}\n`);
};

test('unknown git: a developer value in the account settings.json is their own', POSIX_ONLY, () =>
{
    const r = doubted({ value: null, lay: (repo, work) => { commitPaths(repo, '.claude/alfred-code.stamp'); accountValue('claude,cursor')(repo, work); }, runs: [], flags: [] });
    assert.ok(r.outs[2]!.includes(GIT_DOUBT), r.outs[2]);
    assert.deepStrictEqual([r.mineRun.mdc, r.broken.mdc, r.healed.mdc], [[], [], []]);
    assert.strictEqual(r.broken.stamp['cursor-rules'], r.mineRun.stamp['cursor-rules']);
    cleanAfter([r.mineRun, r.broken, r.healed], r.all);
});

test('unknown git with a broken settings.local.json keeps the .mdc files and their exclude pairs', POSIX_ONLY, () =>
{
    let text = '';
    const local = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
    const r = doubted({ runs: [], flags: mine('claude,cursor'), hurt: (repo) => { text = readOr(local(repo)); fs.writeFileSync(local(repo), '{'); },
        mend: (repo) => fs.writeFileSync(local(repo), text) });
    assert.ok(r.outs[2]!.includes(GIT_DOUBT), r.outs[2]);
    assert.match(r.outs[2]!, /\.claude\/settings\.local\.json is not valid JSON/, 'the broken file is named beside git');
    pairsFor(r.mineRun);
    for (const step of [r.broken, r.healed])
    {
        assert.deepStrictEqual(step.mdc, r.mineRun.mdc);
        assert.strictEqual(step.exclude, r.mineRun.exclude);
    }
    cleanAfter([r.mineRun, r.broken, r.healed], r.all);
});

test('a marked copy git does not ignore is counted apart from a missing one', POSIX_ONLY, () =>
{
    let older = '';
    let missing = '';
    const r = team({ value: 'cursor', runs: [mine('claude')],
        lay: (repo) =>
        {
            [older, missing] = markedIn(repo) as [string, string];
            fs.appendFileSync(path.join(nativeDir(repo), older), 'older\n');
            fs.rmSync(path.join(nativeDir(repo), missing));
            commitPaths(repo, '.claude/rules');
        } });
    assert.ok(older !== '' && missing !== '');
    assert.match(r.out, /native rules: 1 not written - git does not ignore/);
    assert.match(r.out, /native rules: 1 not updated - git does not ignore \.claude\/rules here, or could not say; Claude Code keeps loading the copies there, which differ from the stack's text$/m);
});

test('unknown git with a stored developer value over a tracked stamp writes no Cursor file and no record', POSIX_ONLY, () =>
{
    const r = doubted({ lay: (repo) => commitPaths(repo, '.claude/alfred-code.stamp'), runs: [], flags: mine('claude,cursor') });
    assert.ok(r.outs[2]!.includes(GIT_DOUBT), r.outs[2]);
    assert.strictEqual(r.all[1], r.all[0], 'git status is as the developer\'s run left it');
    assert.deepStrictEqual([r.broken.mdc, r.healed.mdc], [[], []]);
    assert.deepStrictEqual(r.broken.stamp, r.mineRun.stamp);
    assert.deepStrictEqual(r.healed.stamp, r.mineRun.stamp);
    noPairs(r.broken);
});

test('unknown git with a stored developer value over an untracked stamp keeps the .mdc files and their exclude pairs', POSIX_ONLY, () =>
{
    const r = doubted({ runs: [], flags: mine('claude,cursor') });
    assert.ok(r.outs[2]!.includes(GIT_DOUBT), r.outs[2]);
    pairsFor(r.mineRun);
    for (const step of [r.broken, r.healed])
    {
        assert.deepStrictEqual(step.mdc, r.mineRun.mdc);
        assert.strictEqual(step.exclude, r.mineRun.exclude);
        assert.deepStrictEqual(step.stamp, r.mineRun.stamp);
        assert.deepStrictEqual(step.copies, r.mineRun.copies);
    }
});

test('unknown git with a developer value writes native copies only where git ignores them, and leaves the told entry', POSIX_ONLY, () =>
{
    const r = team({ value: 'claude,cursor', install: AUTO, tools: { git: laterStub('*ls-files*') }, lay: dropNative,
        runs: [mine('cursor'), []], between: [(repo, work) => { fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'),
            readOr(path.join(repo, '.claude', 'settings.local.json')).replace(`"${KEY}": "cursor"`, `"${KEY}": "claude"`)); breakGit(repo, work); }] });
    assert.deepStrictEqual(r.after.native, [], r.out);
    assert.strictEqual([...r.out.matchAll(NOT_WRITTEN)].length, 1, r.out);
    assert.strictEqual(r.after.stamp['told-tracked'], r.first.stamp['told-tracked']);
});

test('pin: git failing with no developer value keeps today\'s passes', POSIX_ONLY, () =>
{
    const r = team({ commit: false, tools: { git: laterStub('*') }, runs: [[]], lay: (repo, work) =>
    {
        fs.writeFileSync(heldFile(repo), '{\n  "Agents": "cursor"\n}\n');
        breakGit(repo, work);
    } });
    assert.doesNotMatch(r.out, /so the Cursor rule files stay as they are/);
    assert.ok(r.after.mdc.length > 0, r.out);
});

const LOCAL_DOUBT = 'agents: .claude/settings.local.json cannot be read, so your own choice is unknown and the Cursor rule files stay as they are';
const localOf = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');

test('a broken settings.local.json in a team project removes nothing and writes no Cursor file', POSIX_ONLY, () =>
{
    let text = '';
    const r = team({ value: 'cursor', lay: (repo) => { dropNative(repo); ignore(repo, '.claude/rules/'); }, runs: [mine('claude,cursor'), [], []],
        between: [(repo) => { text = readOr(localOf(repo)); fs.writeFileSync(localOf(repo), '{'); }, (repo) => fs.writeFileSync(localOf(repo), text)] });
    const broken = r.steps[2]!;
    assert.ok(r.outs[2]!.includes(LOCAL_DOUBT), r.outs[2]);
    assert.ok(r.first.native.length > 0 && r.first.mdc.length > 0, r.outs[1]);
    for (const step of [broken, r.after])
    {
        assert.deepStrictEqual(step.copies, r.first.copies);
        assert.deepStrictEqual(step.mdc, r.first.mdc);
        assert.strictEqual(step.exclude, r.first.exclude);
        assert.deepStrictEqual(step.stamp, r.first.stamp);
    }
});

test('a broken settings.local.json in a team project keeps the tuning-left told entry', POSIX_ONLY, () =>
{
    const r = team({ value: 'cursor', install: AUTO, runs: [[], []], between: [(repo) =>
    {
        commitTeam(repo, 'claude');
        fs.writeFileSync(localOf(repo), '{');
    }] });
    assert.match(r.first.stamp['told-tracked']!, /tuning-left:claude/);
    assert.match(r.after.stamp['told-tracked']!, /tuning-left:claude/);
});

test('two plain updates after --agents-mine claude,cursor change no file, pair or stamp line', POSIX_ONLY, () =>
{
    const r = team({ runs: [mine('claude,cursor'), [], []] });
    pairsFor(r.first);
    for (const step of [r.steps[2]!, r.after]) assert.deepStrictEqual(step, r.first);
});

test('uninstall at project scope leaves no exclude pair of the stack\'s and keeps the user\'s own line', POSIX_ONLY, () =>
{
    const own = '# mine\n/.cursor/rules/by-hand.mdc';
    const r = seedRun<string, string>(['install', 'update', 'uninstall'], SEL, {
        inspect: (repo) => readOr(excludeAt(repo)), each: (repo) => readOr(excludeAt(repo)), prepare: ignoreLocal,
        args: [['--scope', 'project'], (repo: string): string[] => { commitTeam(repo, 'claude'); ignore(repo, own); return ['--scope', 'project', '--installed-only', ...mine('claude,cursor')]; },
            ['--scope', 'project']],
    });
    assert.match(r.steps[1]!, /# alfred-code cursor rule|\/\.cursor\/rules\/markdown-docs\.mdc/);
    assert.deepStrictEqual(r.result.split('\n').filter((l) => l.includes('.cursor/rules/')), ['/.cursor/rules/by-hand.mdc'], r.result);
});

test('unsavedFlag names the flag a refused settings write did not save', () =>
{
    assert.strictEqual(unsavedFlag(true, 'cursor', 'yours'), '--agents-mine');
    assert.strictEqual(unsavedFlag(true, AGENTS_MINE_REMOVE, 'saved'), '--agents-mine');
    assert.strictEqual(unsavedFlag(true, null, '--agents'), '--agents');
    assert.strictEqual(unsavedFlag(true, null, 'saved'), '');
    assert.strictEqual(unsavedFlag(false, 'cursor', '--agents'), '');
});

test('unread team file: the tuning-left told entry is kept', POSIX_ONLY, () =>
{
    const r = team({ value: 'cursor', install: AUTO, runs: [[], []], between: [breakHeld] });
    assert.match(r.first.stamp['told-tracked']!, /tuning-left:claude/);
    assert.match(r.out, /cannot be read/);
    assert.match(r.after.stamp['told-tracked']!, /tuning-left:claude/);
});

test('unread team file: --instructions-file agents renames no seeded CLAUDE.md', POSIX_ONLY, () =>
{
    const answer = ['--instructions-file', 'agents'];
    const read = team({ install: ['--instructions-file', 'claude'], runs: [answer] });
    assert.deepStrictEqual(read.after.seed, ['AGENTS.md'], 'a read file renames the seed');
    const unread = team({ install: ['--instructions-file', 'claude'], lay: breakHeld, runs: [answer] });
    assert.deepStrictEqual(unread.before.seed, ['CLAUDE.md']);
    assert.deepStrictEqual(unread.after.seed, ['CLAUDE.md'], unread.out);
});
