// library-check.js, the layout rows: native rule files, links, leftover seat denies, a child's excludes. Each case is an
// installer run in the seed sandbox (this tree), then one thing broken by hand, then the check read.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { ROW } from '../scripts/library-check/constants.mts';
import { layoutRows } from '../scripts/library-check/layout-rows.mts';
import type { LayoutFacts, RuleFacts } from '../scripts/library-check/layout-rows.mts';
import { POSIX_ONLY, seedRun, outAt } from '../scripts/seed-sandbox.mts';

const require = createRequire(import.meta.url);

// The members of the four JavaScript modules this file uses, typed by hand: their inferred types do not hold in a test that
// feeds them partial input (a destructured option reads as required, an empty array as `never[]`).
// What a JSON file read from disk holds: the shape is the file's, not the type's.
type Json = ReturnType<typeof JSON.parse>;
type Env = Record<string, string | undefined>;
interface LinkRecord { path: string; kind: string; hash: string | null }
interface LibraryApi { hashItem(item: string): string | null }
interface StampApi { readLinks(file: string): LinkRecord[]; markLine(file: string, key: string, value: string): boolean }
interface NativeRulesApi { withMarker(text: string): string }
interface WorkspaceApi
{
    addChild(record: unknown, rel: string): unknown;
    setParent(record: unknown, rel: string): unknown;
    writeWorkspace(projectRoot: string, mutate: (record: unknown) => unknown, options?: { env?: Env }): { ok: boolean };
}
// What a failed `execFileSync` carries.
interface ExecFailure { stdout?: unknown; status?: number | null }
// The check's answer: what it printed and its exit status.
interface CheckResult { out: string; code: number | null | undefined }
const { hashItem } = require('../scripts/install/library.mts') as LibraryApi;
const stampLib = require('../scripts/install/stamp-command.mts') as StampApi;
const workspace = require('../scripts/install/workspace.mts') as WorkspaceApi;
const nativeRules = require('../scripts/install/native-rules.mts') as NativeRulesApi;

const REPO = path.join(import.meta.dirname, '..');
const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'library-check.js');
const SELECTION = 'skill markdown-style\nagent evidence-gatherer\nrule alfred-security\nrule alfred-interaction\n';
const OPTIONS = { env: { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' }, args: ['--scope', 'local'] };
const NEW_ROWS = /^(native-rule-\w+|link-\w+|seat-deny-left|exclude-drift|agents-shared-repo):/m;

const at = (repo: string, ...parts: string[]): string => path.join(repo, ...parts);
const stampOf = (repo: string): string => at(repo, '.claude', 'alfred-code.stamp');
// The sandbox's own account folder, and the workspace switch on, as the installs ran.
function check(repo: string, extra: string[] = [], acct: string = path.join(path.dirname(repo), 'acct'), workspaceSwitch = '1'): CheckResult
{
    const env = { ...process.env, ALFRED_CODE_WORKSPACE: workspaceSwitch };
    try { return { out: execFileSync(process.execPath, [SCRIPT, '--project', repo, '--source', REPO, '--config-dir', acct, ...extra], { encoding: 'utf8', env }), code: 0 }; }
    catch (e) { return { out: String((e as ExecFailure).stdout || ''), code: (e as ExecFailure).status }; }
}
const rowsOf = (out: string): string[] => out.split('\n').filter((l) => NEW_ROWS.test(l));
// One install, `breakIt(repo)` run on it, the check read.
const broken = (breakIt: (repo: string) => void, { selection = SELECTION, options = OPTIONS }: { selection?: string; options?: typeof OPTIONS } = {}): CheckResult =>
    seedRun('install', selection, { ...options, inspect: (repo) => { breakIt(repo); return check(repo); } }).result;
const writeLocal = (repo: string, change: (data: Json) => void): void =>
{
    const file = at(repo, '.claude', 'settings.local.json');
    const data: Json = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    change(data);
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
};

test('a clean install prints none of the new rows', POSIX_ONLY, () =>
{
    const r = broken(() => {});
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(rowsOf(r.out), [], r.out);
    assert.match(r.out, /library: clean/);
});

test('native-rule-missing: a picked rule with no native file fails the check', POSIX_ONLY, () =>
{
    const r = broken((repo) => fs.rmSync(at(repo, '.claude', 'rules', 'alfred-security.md')));
    assert.match(r.out, /^native-rule-missing: \.claude\/rules\/alfred-security\.md - /m, r.out);
    assert.equal(r.code, 1);
    assert.equal(rowsOf(r.out).length, 1, r.out);
});

test('native-rule-unmarked: the user\'s file at a picked rule\'s name is a note, never a failure', POSIX_ONLY, () =>
{
    const r = broken((repo) => fs.writeFileSync(at(repo, '.claude', 'rules', 'alfred-security.md'), 'my own security rule\n'));
    assert.match(r.out, /^native-rule-unmarked: \.claude\/rules\/alfred-security\.md - /m, r.out);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /library: clean/);
});

test('native-rule-unpicked: a marked file of a rule this level no longer picks fails the check', POSIX_ONLY, () =>
{
    const r = broken((repo) => fs.writeFileSync(at(repo, '.claude', 'rules', 'alfred-ghost.md'), nativeRules.withMarker('# ghost\n')));
    assert.match(r.out, /^native-rule-unpicked: \.claude\/rules\/alfred-ghost\.md - .*update/m, r.out);
    assert.equal(r.code, 1);
});

// Agent targets, Task 8: with Claude Code left out the installer writes no native copy, so the check must not ask for one.
// The saved choice goes into the file the install left (variables.json), where the reader looks first.
const saveAgents = (repo: string, value: string): void =>
{
    const file = at(repo, '.alfred', 'variables.json');
    const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> : {};
    fs.mkdirSync(at(repo, '.alfred'), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ...data, Agents: value }, null, 2)}\n`);
};
test('native-rule-missing: with ALFRED_CODE_AGENTS=cursor a picked rule with no native file is no finding', POSIX_ONLY, () =>
{
    const r = broken((repo) => { for (const f of fs.readdirSync(at(repo, '.claude', 'rules'))) fs.rmSync(at(repo, '.claude', 'rules', f)); saveAgents(repo, 'cursor'); });
    assert.doesNotMatch(r.out, /native-rule-missing/, r.out);
    assert.deepEqual(rowsOf(r.out), [], r.out);
});
test('native-rule-missing: with the key absent, or malformed, a missing native copy is still a finding', POSIX_ONLY, () =>
{
    for (const value of [null, 'Cursor'])
    {
        const r = broken((repo) => { fs.rmSync(at(repo, '.claude', 'rules', 'alfred-security.md')); if (value) saveAgents(repo, value); });
        assert.match(r.out, /^native-rule-missing: \.claude\/rules\/alfred-security\.md - /m, `${value}: ${r.out}`);
    }
});
test('native-rule-unpicked: with ALFRED_CODE_AGENTS=cursor a marked copy left from an earlier run is one finding update clears', POSIX_ONLY, () =>
{
    const r = broken((repo) => saveAgents(repo, 'cursor'));
    assert.match(r.out, /^native-rule-unpicked: \.claude\/rules\/alfred-security\.md - .*update/m, r.out);
    assert.match(r.out, /^native-rule-unpicked: \.claude\/rules\/alfred-security\.md - a native file of a rule, and Claude Code is not served here \(ALFRED_CODE_AGENTS\); \/alfred-code:update removes it$/m, r.out);
    assert.doesNotMatch(r.out, /native-rule-missing/, r.out);
});
test('native-rule-unpicked: with Claude Code not served, a copy git tracks or cannot answer for is no row', POSIX_ONLY, () =>
{
    const git = (repo: string, ...a: string[]): void => void execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
    const ghost = (repo: string): void => fs.writeFileSync(at(repo, '.claude', 'rules', 'alfred-ghost.md'), nativeRules.withMarker('# ghost\n'));
    const tracked = broken((repo) =>
    {
        git(repo, 'init', '-q');
        git(repo, 'add', '-f', '.claude/rules/alfred-security.md');
        ghost(repo);
        saveAgents(repo, 'cursor');
    });
    assert.doesNotMatch(tracked.out, /alfred-security\.md/, tracked.out);
    assert.match(tracked.out, /^native-rule-unpicked: \.claude\/rules\/alfred-ghost\.md - /m, tracked.out);
    // A `.git` git cannot follow: the probe fails, so no copy is known to be untracked.
    const unanswered = broken((repo) => { fs.rmSync(at(repo, '.git'), { recursive: true, force: true }); fs.writeFileSync(at(repo, '.git'), 'gitdir: nowhere\n'); saveAgents(repo, 'cursor'); });
    assert.doesNotMatch(unanswered.out, /native-rule-unpicked/, unanswered.out);
});
test('native-rule-unpicked: a marked file of a rule no longer picked keeps the unpicked reason while Claude Code is served', POSIX_ONLY, () =>
{
    const r = broken((repo) => fs.writeFileSync(at(repo, '.claude', 'rules', 'alfred-ghost.md'), nativeRules.withMarker('# ghost\n')));
    assert.match(r.out, /^native-rule-unpicked: \.claude\/rules\/alfred-ghost\.md - a native file of a rule this project no longer picks/m, r.out);
});
test('native-rule-missing: a cursor value in an unmoved data folder reads as the installer reads it', POSIX_ONLY, () =>
{
    // The stamp names an older data folder (var/data) that holds the saved choice: the installer reads it there, so no native copy is wanted.
    const r = broken((repo) =>
    {
        fs.mkdirSync(at(repo, 'var', 'data'), { recursive: true });
        fs.writeFileSync(at(repo, 'var', 'data', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
        fs.appendFileSync(stampOf(repo), 'data-root: var/data\n');
        for (const f of fs.readdirSync(at(repo, '.claude', 'rules'))) fs.rmSync(at(repo, '.claude', 'rules', f));
    });
    assert.doesNotMatch(r.out, /native-rule-missing/, r.out);
    assert.deepEqual(rowsOf(r.out), [], r.out);
});
test('native-rule-unpicked: a cursor value in an unmoved data folder makes the marked copies one finding each', POSIX_ONLY, () =>
{
    const r = broken((repo) =>
    {
        fs.mkdirSync(at(repo, 'var', 'data'), { recursive: true });
        fs.writeFileSync(at(repo, 'var', 'data', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
        fs.appendFileSync(stampOf(repo), 'data-root: var/data\n');
    });
    assert.match(r.out, /^native-rule-unpicked: \.claude\/rules\/alfred-security\.md - /m, r.out);
});

test('link-missing: a picked skill with no link fails; a recorded copy stands where a link cannot be made', POSIX_ONLY, () =>
{
    const r = broken((repo) => fs.unlinkSync(at(repo, '.claude', 'skills', 'markdown-style')));
    assert.match(r.out, /^link-missing: \.claude\/skills\/markdown-style - /m, r.out);
    assert.equal(r.code, 1);
    assert.equal(rowsOf(r.out).length, 1, r.out);
    const copy = broken((repo) =>
    {
        const link = at(repo, '.claude', 'skills', 'markdown-style');
        fs.unlinkSync(link);
        fs.cpSync(at(repo, '.alfred', 'stack', 'skills', 'markdown-style'), link, { recursive: true });
        const record = stampLib.readLinks(stampOf(repo)).filter((e) => e.path !== 'skills/markdown-style');
        record.push({ path: 'skills/markdown-style', kind: 'copy', hash: hashItem(link) });
        stampLib.markLine(stampOf(repo), 'links', record.map((e) => `${e.path}=${e.kind}${e.hash ? `@${e.hash}` : ''}`).join(','));
    });
    assert.deepEqual(rowsOf(copy.out), [], copy.out);
});

test('link-missing: a seat whose flat file is the user\'s is no pick', POSIX_ONLY, () =>
{
    const r = broken((repo) =>
    {
        fs.unlinkSync(at(repo, '.claude', 'agents', 'evidence-gatherer'));
        fs.writeFileSync(at(repo, '.claude', 'agents', 'evidence-gatherer.md'), '---\nname: evidence-gatherer\ndescription: mine\n---\nmine\n');
    });
    assert.deepEqual(rowsOf(r.out), [], r.out);
});

test('link-dangling: a link into the store whose target is gone fails; one to any other place is the user\'s', POSIX_ONLY, () =>
{
    const r = broken((repo) =>
    {
        fs.rmSync(at(repo, '.alfred', 'stack', 'skills', 'markdown-style'), { recursive: true });
        fs.symlinkSync('../../.alfred/stack/skills/ghost', at(repo, '.claude', 'skills', 'ghost'), 'dir');
        fs.symlinkSync('/nonexistent-elsewhere', at(repo, '.claude', 'skills', 'elsewhere'), 'dir');
    });
    assert.match(r.out, /^link-dangling: \.claude\/skills\/markdown-style - /m, r.out);
    assert.match(r.out, /^link-dangling: \.claude\/skills\/ghost - /m, r.out);
    assert.doesNotMatch(r.out, /elsewhere/);
    assert.equal(rowsOf(r.out).length, 2, r.out);
    assert.equal(r.code, 1);
});

const addStoreLink = (repo: string, name: string, { record = false }: { record?: boolean } = {}): void =>
{
    fs.mkdirSync(at(repo, '.alfred', 'stack', 'skills', name));
    fs.writeFileSync(at(repo, '.alfred', 'stack', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: d\n---\nx\n`);
    fs.symlinkSync(`../../.alfred/stack/skills/${name}`, at(repo, '.claude', 'skills', name), 'dir');
    if (!record) return;
    const entries = [...stampLib.readLinks(stampOf(repo)), { path: `skills/${name}`, kind: 'symlink', hash: '' }];
    stampLib.markLine(stampOf(repo), 'links', entries.map((e) => `${e.path}=${e.kind}${e.hash ? `@${e.hash}` : ''}`).join(','));
};

test('link-unpicked: a link the stamp records, into the store, for an item this level does not pick fails', POSIX_ONLY, () =>
{
    const r = broken((repo) => addStoreLink(repo, 'extra', { record: true }));
    assert.match(r.out, /^link-unpicked: \.claude\/skills\/extra - /m, r.out);
    assert.equal(r.code, 1);
    assert.equal(rowsOf(r.out).length, 1, r.out);
});

test('link-yours: a link into the store the stamp does not record is kept, yours - a note, never a failure', POSIX_ONLY, () =>
{
    const r = broken((repo) => addStoreLink(repo, 'extra'));
    assert.match(r.out, /^link-yours: \.claude\/skills\/extra - kept, yours - update leaves it/m, r.out);
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /link-unpicked/);
    assert.match(r.out, /library: clean .*1 note\(s\) that fail nothing/);
});

test('with the workspace switch off, a deleted skill link is one link-missing row - no rule reads as unpicked', POSIX_ONLY, () =>
{
    const r = seedRun('install', SELECTION, { ...OPTIONS, inspect: (repo) =>
    {
        fs.unlinkSync(at(repo, '.claude', 'skills', 'markdown-style'));
        return check(repo, [], undefined, '0');
    } }).result;
    assert.deepEqual(rowsOf(r.out).map((l) => l.split(' - ')[0]), ['link-missing: .claude/skills/markdown-style'], r.out);
    assert.equal(r.code, 1);
});

test('an update with the switch off over a deleted picked link makes the link again and prunes nothing as linked from above', POSIX_ONLY, () =>
{
    const copyRoute = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
    const link = (repo: string): string => at(repo, '.claude', 'skills', 'markdown-style');
    const { outs, result } = seedRun(['install', 'update'], SELECTION, {
        env: [copyRoute, { ...copyRoute, ALFRED_CODE_WORKSPACE: '0' }],
        args: [['--scope', 'local'], (repo) => { fs.unlinkSync(link(repo)); return ['--installed-only', '--scope', 'local']; }],
        inspect: (repo) => ({ isLink: Boolean(fs.lstatSync(link(repo), { throwIfNoEntry: false })?.isSymbolicLink()), check: check(repo, [], undefined, '0') }),
    });
    assert.doesNotMatch(outAt(outs, 1), /linked from above/, outs[1]);
    assert.equal(result.isLink, true, outs[1]);
    assert.deepEqual(rowsOf(result.check.out), [], result.check.out);
});

test('seat-deny-left: an Agent(alfred-code:<seat>) row of a shipped seat fails, in settings.json and at local scope; another row stays', POSIX_ONLY, () =>
{
    const r = broken((repo) =>
    {
        fs.mkdirSync(at(repo, '.claude'), { recursive: true });
        fs.writeFileSync(at(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Agent(alfred-code:evidence-gatherer)', 'Agent(other-plugin:evidence-gatherer)', 'Agent(alfred-code:no-such-seat)'] } }));
        writeLocal(repo, (data) => { data.permissions.deny.push('Agent(alfred-code:code-quality-analyzer)'); });
    });
    assert.match(r.out, /^seat-deny-left: \.claude\/settings\.json - .*evidence-gatherer/m, r.out);
    assert.match(r.out, /^seat-deny-left: \.claude\/settings\.local\.json - .*code-quality-analyzer.*does nothing.*project-scope update/m, r.out);
    assert.doesNotMatch(r.out, /other-plugin|no-such-seat/);
    assert.equal(r.code, 1);
});

test('a fallback .claude/rules store is not judged: no unmarked, missing or unpicked row', POSIX_ONLY, () =>
{
    const r = broken((repo) =>
    {
        const store = at(repo, '.alfred', 'stack', 'rules');
        for (const f of fs.readdirSync(store)) fs.copyFileSync(path.join(store, f), at(repo, '.claude', 'rules', f));
        fs.rmSync(store, { recursive: true });
    });
    assert.deepEqual(rowsOf(r.out), [], r.out);
});

test('the layout rows are in the --json result, notes apart from failures', POSIX_ONLY, () =>
{
    const r = seedRun('install', SELECTION, { ...OPTIONS, inspect: (repo) =>
    {
        fs.writeFileSync(at(repo, '.claude', 'rules', 'alfred-security.md'), 'mine\n');
        fs.rmSync(at(repo, '.claude', 'rules', 'alfred-interaction.md'));
        return check(repo, ['--json']);
    } }).result;
    const rows = JSON.parse(r.out).layout;
    assert.deepEqual(rows.map((x: { row: string; note: boolean }) => [x.row, x.note]).sort(), [[ROW.nativeMissing, false], [ROW.nativeUnmarked, true]]);
    assert.equal(r.code, 1);
});

// A joined child below a workspace root: `ws` a plain folder holding the root, `ws/api` a child in its own repository.
const gitInit = (dir: string): void => { fs.mkdirSync(dir, { recursive: true }); execFileSync('git', ['init', '-q', dir]); };
function withChild<Result>(inspect: (kid: string, ws: string, acct: string) => Result): Result  // inspect(kid, ws, acct)
{
    const sel = 'skill javascript\nagent evidence-gatherer\nrule alfred-security\n';
    return seedRun(['install', 'install'], '', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]),
        cwds: ['ws', path.join('ws', 'api')],
        env: { ALFRED_CODE_WORKSPACE: '1', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' },
        args: [(repo: string, work: string): string[] => ['--selection', path.join(work, 'sel-0.txt'), '--scope', 'local'], (repo: string, work: string): string[] =>
        {
            const ws = path.join(work, 'ws');
            const env = { CLAUDE_CONFIG_DIR: path.join(work, 'acct') };
            assert.ok(workspace.writeWorkspace(path.join(ws, 'api'), (m) => workspace.setParent(m, '..'), { env }).ok);
            assert.ok(workspace.writeWorkspace(ws, (m) => workspace.addChild(m, 'api'), { env }).ok);
            return ['--selection', path.join(work, 'sel-1.txt'), '--scope', 'local'];
        }],
        prepare: (repo, work) => { gitInit(path.join(work, 'ws', 'api')); for (const i of [0, 1]) fs.writeFileSync(path.join(work, `sel-${i}.txt`), sel); },
        inspect: (repo) => inspect(path.join(path.dirname(repo), 'ws', 'api'), path.join(path.dirname(repo), 'ws'), path.join(path.dirname(repo), 'acct')),
    }).result;
}

test('a clean root and joined child print none of the new rows', POSIX_ONLY, () =>
{
    const r = withChild((kid: string, ws: string, acct: string) => ({ kid: check(kid, [], acct), root: check(ws, [], acct) }));
    assert.deepEqual(rowsOf(r.kid.out), [], r.kid.out);
    assert.deepEqual(rowsOf(r.root.out), [], r.root.out);
    assert.equal(r.kid.code, 0, r.kid.out);
});

test('exclude-drift: a child whose claudeMdExcludes differs from the chain\'s fails', POSIX_ONLY, () =>
{
    const r = withChild((kid: string, ws: string, acct: string) =>
    {
        writeLocal(kid, (data) => { data.claudeMdExcludes = (data.claudeMdExcludes || []).slice(1); });
        return check(kid, [], acct);
    });
    assert.match(r.out, /^exclude-drift: \.claude\/settings\.local\.json - /m, r.out);
    assert.equal(r.code, 1);
});

test('exclude-drift: an entry of the user\'s own is no drift', POSIX_ONLY, () =>
{
    const r = withChild((kid: string, ws: string, acct: string) =>
    {
        writeLocal(kid, (data) => { data.claudeMdExcludes = [...(data.claudeMdExcludes || []), '/somewhere/mine/**']; });
        return check(kid, [], acct);
    });
    assert.deepEqual(rowsOf(r.out), [], r.out);
});

test('agents-shared-repo: a child with no repository of its own is a note, never a failure', POSIX_ONLY, () =>
{
    const r = withChild((kid: string, ws: string, acct: string) =>
    {
        fs.rmSync(at(kid, '.git'), { recursive: true, force: true });
        return check(kid, [], acct);
    });
    assert.match(r.out, /^agents-shared-repo: \.claude\/agents - .* under \.\., which links agents/m, r.out);
    assert.equal(r.code, 0, r.out);
});

// The decisions on gathered facts, with no file system.
const facts = (over: Partial<LayoutFacts>): LayoutFacts => ({ rules: null, links: { skills: null, agents: null }, denies: [], excludes: null, sharedRepo: null, ...over });
test('the canary, the generated awareness rules and a fallback-store install are not unmarked', () =>
{
    const rules: RuleFacts = { picked: ['alfred-rules', 'alfred-awareness', 'alfred-security'], hasText: [], onDisk: { 'alfred-rules': 'unmarked', 'alfred-awareness': 'unmarked' }, exempt: ['alfred-rules', 'alfred-awareness'] };
    assert.deepEqual(layoutRows(facts({ rules })), []);
    assert.deepEqual(layoutRows(facts({ rules: null })), [], 'no judgement without the store');
    const user: RuleFacts = { ...rules, picked: ['alfred-security'], onDisk: { 'alfred-security': 'unmarked' } };
    assert.deepEqual(layoutRows(facts({ rules: user })).map((x) => x.row), [ROW.nativeUnmarked]);
});
