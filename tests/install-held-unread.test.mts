// A held variables file that is there and gives no values: the run takes no default in its place - no variable is seeded, and
// nothing an earlier run wrote from a value in that file is removed or rewritten.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
import { liftMemorySwitchOff } from '../scripts/install/alfred-code-mcps.mts';
import { VARIABLE_KEYS } from '../stack/hooks/layout.mts';
import { DATA_IGNORE_HEAD, SECRETS_FILE } from '../stack/mcp/data-root.mts';
import { dataKeptOut } from '../scripts/install/alfred-code-layers.mts';

const SEL = 'rule markdown-docs\n';
const readOr = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const heldAt = (repo: string): string => path.join(repo, '.alfred', 'variables.json');
const localAt = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
const envOf = (text: string): Record<string, string> => (JSON.parse(text || '{}') as { env?: Record<string, string> }).env ?? {};
const gitIn = (repo: string, ...a: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...a], { stdio: 'ignore' }); };
const BROKEN = '{ "Agents": "claude", }\n';
const SAID = /!! variables: \.alfred\/variables\.json cannot be read \(not valid JSON, line \d+, column \d+\) - no variable is taken from the defaults this run; fix the file and update again/g;
// Every stack variable any settings file of the project holds.
const variablesIn = (repo: string): string[] => ['settings.json', 'settings.local.json']
    .flatMap((name) => Object.keys(envOf(readOr(path.join(repo, '.claude', name))))).filter((key) => VARIABLE_KEYS.includes(key)).sort();

const storeAt = (repo: string): string => path.join(repo, '.alfred', SECRETS_FILE);
// Every `.gitignore` and every skill folder or link under the two agent folders, as one comparable text.
const agentTree = (repo: string): string[] =>
{
    const found: string[] = [];
    const walk = (rel: string): void =>
    {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(path.join(repo, rel), { withFileTypes: true }); } catch { return; }
        for (const entry of entries)
        {
            const at = `${rel}/${entry.name}`;
            if (entry.name === '.gitignore') found.push(`${at}\n${readOr(path.join(repo, at))}`);
            else if (rel.endsWith('/skills')) found.push(`${at} ${entry.isSymbolicLink() ? 'link' : 'folder'}`);
            else if (entry.isDirectory()) walk(at);
        }
    };
    for (const dir of ['.claude', '.cursor']) walk(dir);
    return found.sort();
};

interface Seen { local: string; held: string; variables: string[]; ignore: string; attributes: string; store: boolean; agents: string[] }
const seen = (repo: string): Seen => ({ local: readOr(localAt(repo)), held: readOr(heldAt(repo)), variables: variablesIn(repo), ignore: readOr(path.join(repo, '.alfred', '.gitignore')),
    attributes: readOr(path.join(repo, '.alfred', 'docs', 'memory', '.gitattributes')), store: fs.existsSync(storeAt(repo)), agents: agentTree(repo) });

interface Case { scope: string; commit?: boolean; install?: string[]; lay?: (repo: string) => void; flags?: string[]; mend?: boolean; sel?: string }
// An install, the held file broken (committed first where `commit` says so), an update, and with `mend` a second one over the file put back.
const broken = ({ scope, commit = false, install = [], lay, flags = [], mend = false, sel = SEL }: Case) =>
{
    let good = '';
    let before: Seen | null = null;
    const r = seedRun<null, Seen>(['install', 'update', ...(mend ? ['update'] : [])], sel, {
        failOk: true, each: seen,
        args: [['--scope', scope, ...install], (repo: string): string[] =>
        {
            lay?.(repo);
            good = readOr(heldAt(repo));
            if (commit) { gitIn(repo, 'add', '-f', '.alfred/variables.json'); gitIn(repo, 'commit', '-qm', 'team values'); }
            fs.writeFileSync(heldAt(repo), BROKEN);
            before = seen(repo);
            return ['--scope', scope, '--installed-only', ...flags];
        }, ...(mend ? [(repo: string): string[] => { fs.writeFileSync(heldAt(repo), good); return ['--scope', scope, '--installed-only']; }] : [])],
    });
    assert.deepStrictEqual(r.codes, r.codes.map(() => 0), r.errs.join('\n'));
    return { ...r, good, before: before as unknown as Seen, after: r.steps[1]! };
};

for (const [name, scope, commit] of [['project', 'project', true], ['user', 'user', true], ['local, a tracked file', 'local', true], ['local, an untracked file', 'local', false]] as const)
    test(`a broken held file, ${name}: no variable is seeded, said once; the mended file seeds as usual`, POSIX_ONLY, () =>
    {
        const r = broken({ scope, commit, mend: true });
        assert.deepStrictEqual(r.after.variables, [], r.outs[1]);
        assert.strictEqual(r.after.held, BROKEN);
        assert.strictEqual(r.outs[1]!.match(SAID)?.length, 1, r.outs[1]);
        assert.doesNotMatch(r.outs[1]!, /env: ALFRED_CODE_(?!HOOKS_OFF)\w+ seeded/);
        assert.doesNotMatch(r.outs[2]!, SAID);
        assert.deepStrictEqual(r.steps[2]!.variables, []);
        assert.strictEqual(r.steps[2]!.held, r.good, r.outs[2]);
    });

// A flag over a tracked file at local scope: one equal to the catalog default lands in settings.local.json as it does over a
// readable file, one that differs is dropped with the team line - the unread file's own value is unknown.
test('a broken held file: at local scope a flag equal to the default is written, one that differs is dropped with the team line', POSIX_ONLY, () =>
{
    const same = broken({ scope: 'local', commit: true, flags: ['--memory', 'default'] });
    assert.match(same.outs[1]!, /ALFRED_CODE_MEMORY absent -> 'default' \(--memory\)/);
    assert.strictEqual(envOf(same.after.local).ALFRED_CODE_MEMORY, 'default', same.outs[1]);
    const differs = broken({ scope: 'local', commit: true, flags: ['--memory', 'custom'] });
    assert.match(differs.outs[1]!, /!! variables: ALFRED_CODE_MEMORY - variables\.json is tracked here; change it with the team/);
    assert.strictEqual(envOf(differs.after.local).ALFRED_CODE_MEMORY, undefined, differs.outs[1]);
});

// The team's data-root ignore file without the line for the credentials file: git would commit one, so none is made.
const UNCOVERED = `${DATA_IGNORE_HEAD}\nstate/\n`;
const uncover = (repo: string): void =>
{
    fs.writeFileSync(path.join(repo, '.alfred', '.gitignore'), UNCOVERED);
    fs.rmSync(storeAt(repo), { force: true });
};

test('a broken held file: no credentials file is made where git would not ignore it, and the run says why', POSIX_ONLY, () =>
{
    const r = broken({ scope: 'project', commit: true, lay: uncover });
    assert.strictEqual(r.before.store, false);
    assert.strictEqual(r.after.store, false, r.outs[1]);
    assert.strictEqual(r.after.ignore, UNCOVERED);
    assert.ok(r.outs[1]!.includes(`!! sensitive data: .alfred/${SECRETS_FILE} not written - git would not ignore it, or did not say; ignore it, then run /alfred-code:update`), r.outs[1]);
});

test('a broken held file: outside a git repository the credentials file is made as on a healthy run', POSIX_ONLY, () =>
{
    const r = broken({ scope: 'project', lay: (repo) => { uncover(repo); fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true }); } });
    assert.strictEqual(r.after.store, true, r.outs[1]);
});

test('dataKeptOut: only git answering ignored counts; not ignored, no answer and a throw do not, and no repository does', () =>
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'held-unread-'));
    try
    {
        assert.strictEqual(dataKeptOut(work, 'x', () => null), true, 'no repository');
        fs.mkdirSync(path.join(work, '.git'));
        assert.strictEqual(dataKeptOut(work, 'x', () => true), true);
        assert.strictEqual(dataKeptOut(work, 'x', () => false), false);
        assert.strictEqual(dataKeptOut(work, 'x', () => null), false, 'no git, or it timed out');
        assert.strictEqual(dataKeptOut(work, 'x', () => { throw new Error('no'); }), false);
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

// The first agent-folder pass runs before the settings: it takes no docs versioning from the unread file either. The team
// committed `git`; docs written and not yet committed would read, with no answer, as docs kept out of git.
const LINKED = 'rule markdown-docs\nskill markdown-style\n';
for (const [name, scope, tracked] of [['.claude uncommitted', 'project', false], ['.claude tracked', 'project', true], ['local scope', 'local', false]] as const)
    test(`a broken held file, ${name}: the agent folders are left as they are`, POSIX_ONLY, () =>
    {
        const r = broken({ scope, commit: true, sel: LINKED, install: ['--docs-versioning', 'git'], lay: (repo) =>
        {
            fs.mkdirSync(path.join(repo, '.alfred', 'docs', 'architecture'), { recursive: true });
            fs.writeFileSync(path.join(repo, '.alfred', 'docs', 'architecture', 'ARCHITECTURE.md'), '# a\n');
            if (tracked) { gitIn(repo, 'add', '-A', '.claude'); gitIn(repo, 'commit', '-qm', 'claude'); }
        } });
        assert.ok(r.before.agents.some((line) => line.includes('/skills/markdown-style ')), r.outs[0]);
        assert.deepStrictEqual(r.after.agents, r.before.agents, r.outs[1]);
        assert.doesNotMatch(r.outs[1]!, /untrack them/, r.outs[1]);
    });

// An old dotenv file beside the broken one: the conversion's ignore pre-write takes no default either.
test('a broken held file beside an old variables file: the data root\'s ignore file is left, and the old file stays', POSIX_ONLY, () =>
{
    const r = broken({ scope: 'project', commit: true, install: ['--docs-versioning', 'local'], lay: (repo) => fs.writeFileSync(path.join(repo, '.alfred', '.variables'), '# old\n') });
    assert.strictEqual(r.after.ignore, r.before.ignore, r.outs[1]);});

// The user's own answers live only in the broken file: nothing an earlier run wrote from them goes.
test('a broken held file: the memory switch-off an earlier run wrote for custom memory stays', POSIX_ONLY, () =>
{
    for (const [scope, commit] of [['project', true], ['local', true]] as const)
    {
        const r = broken({ scope, commit, install: ['--memory', 'custom'], mend: true });
        assert.strictEqual((JSON.parse(r.before.local) as { autoMemoryEnabled?: unknown }).autoMemoryEnabled, false);
        assert.strictEqual((JSON.parse(r.after.local) as { autoMemoryEnabled?: unknown }).autoMemoryEnabled, false, r.outs[1]);
        assert.strictEqual((JSON.parse(r.steps[2]!.local) as { autoMemoryEnabled?: unknown }).autoMemoryEnabled, false, r.outs[2]);
    }
});

test('a broken held file: the memory folder of docs memory stays', POSIX_ONLY, () =>
{
    const r = broken({ scope: 'project', commit: true, install: ['--memory', 'docs'] });
    const dirOf = (text: string): unknown => (JSON.parse(text) as { autoMemoryDirectory?: unknown }).autoMemoryDirectory;
    assert.ok(dirOf(r.before.local), r.outs[0]);
    assert.strictEqual(dirOf(r.after.local), dirOf(r.before.local), r.outs[1]);
    assert.strictEqual(r.after.attributes, r.before.attributes);
});

test('a broken held file: the data root\'s ignore file of a team that commits its docs is not turned to local', POSIX_ONLY, () =>
{
    // Docs written and not yet committed read, with no answer, as docs kept out of git.
    const r = broken({ scope: 'project', commit: true, install: ['--docs-versioning', 'git'], lay: (repo) =>
    {
        fs.mkdirSync(path.join(repo, '.alfred', 'docs', 'architecture'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.alfred', 'docs', 'architecture', 'ARCHITECTURE.md'), '# a\n');
    } });
    assert.strictEqual(r.after.ignore, r.before.ignore, r.outs[1]);
});

// The window rows stand for the triggers the unread file holds; a hand-made value shows any rewrite from the defaults.
test('a broken held file: Claude Code\'s tuning is not rewritten from default window triggers', POSIX_ONLY, () =>
{
    const windows = (text: string): Record<string, { autoCompactWindow?: unknown }> => (JSON.parse(text) as { modelSettings?: Record<string, { autoCompactWindow?: unknown }> }).modelSettings ?? {};
    const r = broken({ scope: 'local', commit: true, install: ['--auto-compact', 'on'], lay: (repo) =>
    {
        const data = JSON.parse(readOr(localAt(repo))) as { modelSettings?: Record<string, { autoCompactWindow?: unknown }> };
        for (const row of Object.values(data.modelSettings ?? {})) row.autoCompactWindow = 111111;
        fs.writeFileSync(localAt(repo), `${JSON.stringify(data, null, 2)}\n`);
    } });
    assert.ok(Object.keys(windows(r.before.local)).length > 0, r.outs[0]);
    assert.deepStrictEqual(windows(r.after.local), windows(r.before.local), r.outs[1]);
});

// A settings file closed to a write keeps the switch-off: the run says so, goes on, and the answer names the file for the next one.
test('a read-only settings file: the old memory switch-off waits, and the run is not stopped', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'held-unread-'));
    const claudeDir = path.join(work, '.claude');
    const file = path.join(claudeDir, 'settings.local.json');
    try
    {
        fs.mkdirSync(claudeDir, { recursive: true });
        fs.writeFileSync(file, '{ "autoMemoryEnabled": false }\n', { mode: 0o444 });
        const notes: string[] = [];
        const lift = () => liftMemorySwitchOff({ sourceDir: path.join(import.meta.dirname, '..'), stampFile: path.join(claudeDir, 'alfred-code.stamp'), legacyUnstamped: true,
            claudeDir, scope: 'local', log: () => {}, note: (line) => { notes.push(line); } });
        assert.strictEqual(lift(), 'settings.local.json');
        assert.strictEqual(readOr(file), '{ "autoMemoryEnabled": false }\n');
        assert.strictEqual(notes.length, 1);
        assert.match(notes[0] ?? '', /^settings\.local\.json: autoMemoryEnabled: false could not be removed \(.+\) - make the file writable; the next run tries again$/);
        fs.chmodSync(file, 0o644);
        assert.strictEqual(lift(), '');
        assert.deepStrictEqual(JSON.parse(readOr(file)), {});
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

// The retired memory server's switch-off is lifted once, on the run past its release; unread, the mode it serves is unknown.
test('a broken held file: the old memory switch-off waits for the mended file', POSIX_ONLY, () =>
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'held-unread-'));
    try
    {
        const claudeDir = path.join(work, '.claude');
        const file = path.join(claudeDir, 'settings.local.json');
        fs.mkdirSync(claudeDir, { recursive: true });
        fs.mkdirSync(path.join(work, '.alfred'));
        fs.writeFileSync(path.join(work, '.alfred', 'variables.json'), BROKEN);
        fs.writeFileSync(file, '{ "autoMemoryEnabled": false }\n');
        const lift = () => liftMemorySwitchOff({ sourceDir: path.join(import.meta.dirname, '..'), stampFile: path.join(claudeDir, 'alfred-code.stamp'), legacyUnstamped: true,
            claudeDir, scope: 'local', writerFollows: true, log: () => {}, note: () => {} });
        assert.strictEqual(lift(), 'settings.local.json');
        assert.strictEqual(readOr(file), '{ "autoMemoryEnabled": false }\n');
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});
