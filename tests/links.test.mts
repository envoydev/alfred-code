// Workspace stage 3, Task 1: scripts/install/links.mts - the store, the links, their record - and the two stamp lines.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { hashItem as hashOrNull } from '../scripts/install/library.mts';
import * as links from '../scripts/install/links.mts';
import type { Log, Runtime, Want } from '../scripts/install/links-types.mts';
import * as runtime from '../scripts/install/runtime.mts';
import * as stamp from '../scripts/install/stamp-command.mts';
import { copyIn } from '../scripts/install/workspace.mts';
import { samePath } from '../scripts/test-paths.mts';
import { present } from '../scripts/seed-sandbox.mts';

type LineLog = Log & { out: string[] };
type SyncOptions = Omit<Parameters<typeof links.syncLinks>[0], 'projectRoot' | 'log'>;

// The hash of an item the case made: a failure where there is none.
const hashItem = (item: string): string => present(hashOrNull(item), `the hash of ${item}`);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'links-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const fresh = (name: string = `p${n += 1}`) => { const d = path.join(TMP, name); fs.mkdirSync(d, { recursive: true }); return d; };
const gitEnv = { PATH: process.env.PATH, HOME: TMP, GIT_CONFIG_GLOBAL: path.join(TMP, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: TMP };
fs.writeFileSync(path.join(TMP, 'gitconfig'), '');
const rt: Runtime = { spawnCommand: (bin, argv, opts) => runtime.spawnCommand(bin, argv, { ...opts, env: gitEnv }) };
const noGit: Runtime = { spawnCommand: () => ({ status: null, stdout: '', error: new Error('git not found') }) };
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env: gitEnv, stdio: 'pipe' });
function repo(ignore: string | null = '.claude/\n')
{
    const d = fresh();
    git(d, 'init', '-q', '-b', 'main');
    if (ignore !== null) fs.writeFileSync(path.join(d, '.gitignore'), ignore);
    return d;
}
// A project's store holding a skill folder and an agent folder; its own items in the store are the holders.
function store(root: string, { skills = [], agents = [] }: { skills?: string[]; agents?: string[] } = {})
{
    for (const s of skills) { fs.mkdirSync(path.join(root, '.alfred', 'stack', 'skills', s), { recursive: true }); fs.writeFileSync(path.join(root, '.alfred', 'stack', 'skills', s, 'SKILL.md'), `# ${s}\n`); }
    for (const a of agents) { fs.mkdirSync(path.join(root, '.alfred', 'stack', 'agents', a), { recursive: true }); fs.writeFileSync(path.join(root, '.alfred', 'stack', 'agents', a, `${a}.md`), `# ${a}\n`); }
    return root;
}
const lines = (): LineLog => { const out: string[] = []; return Object.assign((l: string) => { out.push(l); }, { out }); };
const sync = (root: string, o: SyncOptions & { log?: LineLog } = {}) => { const log = o.log || lines(); const record = links.syncLinks({ projectRoot: root, rt, ...o, log }); return { record, log: log.out }; };
const want = (skills: string[] = [], agents: string[] = []): Want[] => [...skills.map((name) => ({ kind: 'skills', name })), ...agents.map((name) => ({ kind: 'agents', name }))];
const at = (root: string, p: string) => path.join(root, '.claude', p);

test('links: the four git states of a folder', () =>
{
    const ignored = repo();
    const visible = repo('');
    const outside = fresh();
    assert.strictEqual(links.gitState(path.join(outside, '.claude', 'skills'), { rt }), 'none');
    assert.strictEqual(links.gitState(path.join(ignored, '.claude', 'skills'), { rt }), 'ignored');
    assert.strictEqual(links.gitState(path.join(visible, '.claude', 'skills'), { rt }), 'visible');
    assert.strictEqual(links.gitState(path.join(ignored, '.claude', 'skills'), { rt: noGit }), 'unknown');
    // A file tracked inside an ignored folder makes the folder visible: a link there would replace a committed path.
    fs.mkdirSync(path.join(ignored, '.claude', 'skills', 'own'), { recursive: true });
    fs.writeFileSync(path.join(ignored, '.claude', 'skills', 'own', 'SKILL.md'), 'x');
    git(ignored, 'add', '-f', '.claude/skills/own/SKILL.md');
    assert.strictEqual(links.gitState(path.join(ignored, '.claude', 'skills'), { rt }), 'visible');
});

test('links: gitState reads a repo git refuses (rev-parse exit 128 under a .git) as unknown, and a folder under no .git as none', () =>
{
    const refused: Runtime = { spawnCommand: (_bin, argv) => ({ status: argv[0] === 'rev-parse' ? 128 : 0, stdout: '', error: undefined }) as ReturnType<Runtime['spawnCommand']> };
    const withGitDir = fresh();
    fs.mkdirSync(path.join(withGitDir, '.git'));
    const deep = path.join(withGitDir, 'sub', 'deeper');
    fs.mkdirSync(deep, { recursive: true });
    assert.strictEqual(links.gitState(path.join(deep, '.claude', 'skills'), { rt: refused }), 'unknown', 'a .git folder in a parent');
    const withGitFile = fresh();
    fs.writeFileSync(path.join(withGitFile, '.git'), 'gitdir: ../elsewhere\n');
    assert.strictEqual(links.gitState(path.join(withGitFile, '.claude', 'skills'), { rt: refused }), 'unknown', 'a .git file (worktree or submodule) at the folder');
    // No .git anywhere above: the same exit 128 is no repository, so the store route stays open.
    const plain = fresh();
    assert.strictEqual(links.gitState(path.join(plain, '.claude', 'skills'), { rt: refused }), 'none', 'a stubbed exit 128 with no .git above');
    assert.strictEqual(links.gitState(path.join(plain, '.claude', 'skills'), { rt }), 'none', 'the real exit 128 outside a repository');
});

test('links: gitState reads a real repo git refuses for dubious ownership as unknown', (t) =>
{
    const owned = repo();
    const refusing: Runtime = { spawnCommand: (bin, argv, opts) => runtime.spawnCommand(bin, argv, { ...opts, env: { ...gitEnv, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' } }) };
    const probe = runtime.spawnCommand('git', ['rev-parse', '--is-inside-work-tree'], { cwd: owned, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...gitEnv, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' } });
    if (probe.status !== 128) { t.skip('this git does not honour GIT_TEST_ASSUME_DIFFERENT_OWNER'); return; }
    assert.strictEqual(links.gitState(path.join(owned, '.claude', 'skills'), { rt: refusing }), 'unknown');
    assert.strictEqual(links.gitState(path.join(owned, '.claude', 'skills'), { rt }), 'ignored', 'the same repo without the refusal is read as before');
});

test('links: gitState reads a timed-out git call as unknown, at each of its three calls, and passes its timeout to each', () =>
{
    // A tracked file in an ignored .claude/ (repo()'s default '.claude/\n'): its true answer is 'visible'. Git 2.56 answers
    // check-ignore with 1 for a folder that holds a tracked file, so the second call is stubbed to the 0 that an ignored
    // folder gets. A failed ls-files must not read as 'ignored': each case below stubs the call that fails, and the last
    // case lets ls-files run for real against the tracked file.
    const tracked = repo();
    fs.mkdirSync(path.join(tracked, '.claude', 'skills', 'own'), { recursive: true });
    fs.writeFileSync(path.join(tracked, '.claude', 'skills', 'own', 'SKILL.md'), 'x');
    git(tracked, 'add', '-f', '.claude/skills/own/SKILL.md');
    assert.strictEqual(links.gitState(path.join(tracked, '.claude', 'skills'), { rt }), 'visible', 'the real runtime reads the tracked folder as visible');
    for (const failAt of [1, 2, 3])
    {
        const seen: (number | undefined)[] = [];
        let n = 0;
        const timing: Runtime = { spawnCommand: (bin, argv, opts) =>
        {
            seen.push(opts.timeout);
            if (++n === failAt) return { status: null, stdout: '', error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
            return n === 2 ? { status: 0, stdout: '' } : rt.spawnCommand(bin, argv, opts);
        } };
        assert.strictEqual(links.gitState(path.join(tracked, '.claude', 'skills'), { rt: timing }), 'unknown', `call ${failAt}`);
        assert.strictEqual(n, failAt, `call ${failAt}: the stub was reached`);
        assert.ok(seen.every((t) => t === 5000), `call ${failAt}: ${seen.join(',')}`);
    }
    const skills = path.join(tracked, '.claude', 'skills');
    // A killed git with no error object (a null status alone) reads the same way, at the first and the third call.
    for (const nullAt of [1, 3])
    {
        let m = 0;
        const killed: Runtime = { spawnCommand: (bin, argv, opts) => (++m === nullAt ? { status: null, stdout: '' } : m === 2 ? { status: 0, stdout: '' } : rt.spawnCommand(bin, argv, opts)) };
        assert.strictEqual(links.gitState(skills, { rt: killed }), 'unknown', `a null status at call ${nullAt}`);
    }
    // An ls-files that exits non-zero with empty stdout (128) is a failed read, not an empty answer: never 'ignored'.
    let k = 0;
    const failedLs: Runtime = { spawnCommand: (bin, argv, opts) => (++k === 3 ? { status: 128, stdout: '' } : k === 2 ? { status: 0, stdout: '' } : rt.spawnCommand(bin, argv, opts)) };
    assert.strictEqual(links.gitState(skills, { rt: failedLs }), 'unknown', 'ls-files exit 128');
    assert.strictEqual(k, 3, 'ls-files was reached');
    // The first call at 128 is a plain folder outside a repository: 'none', as before.
    assert.strictEqual(links.gitState(path.join(fresh(), '.claude', 'skills'), { rt }), 'none');
    // ls-files runs for real on a folder that holds a tracked file (check-ignore stubbed to 0): 'visible'.
    let r = 0;
    const realLs: Runtime = { spawnCommand: (bin, argv, opts) => (++r === 2 ? { status: 0, stdout: '' } : rt.spawnCommand(bin, argv, opts)) };
    assert.strictEqual(links.gitState(skills, { rt: realLs }), 'visible', 'ls-files ran for real');
    assert.strictEqual(r, 3, 'ls-files was reached');
    // And an empty ls-files answer with status 0 is still 'ignored'.
    const empty = repo();
    let e = 0;
    const emptyLs: Runtime = { spawnCommand: (bin, argv, opts) => (++e === 2 ? { status: 0, stdout: '' } : rt.spawnCommand(bin, argv, opts)) };
    assert.strictEqual(links.gitState(path.join(empty, '.claude', 'skills'), { rt: emptyLs }), 'ignored', 'nothing tracked');
});

test('links: homeOf - the store where the kind is linkable, .claude where git sees it; write false needs the folder', () =>
{
    const p = repo();
    assert.deepStrictEqual(links.homeOf(p, 'skills', { rt }), { dir: path.join(p, '.alfred', 'stack', 'skills'), store: true, state: 'ignored' });
    assert.deepStrictEqual(links.homeOf(p, 'skills', { rt, write: false }), { dir: path.join(p, '.claude', 'skills'), store: false, state: 'ignored' });
    store(p, { skills: ['a'] });
    assert.strictEqual(links.homeOf(p, 'skills', { rt, write: false }).store, true);
    const v = repo('');
    assert.deepStrictEqual(links.homeOf(v, 'agents', { rt }), { dir: path.join(v, '.claude', 'agents'), store: false, state: 'visible' });
    assert.strictEqual(links.fileOf('agents', 'x'), 'x');
    assert.strictEqual(links.fileOf('skills', 'x'), 'x');
});

test('links: a skill and an agent are each a directory link resolving to the store; a second run changes nothing', { skip: process.platform === 'win32' && 'the win32 shape (a junction and a copy) is the next test' }, () =>
{
    const p = store(fresh(), { skills: ['a'], agents: ['x'] });
    const { record, log } = sync(p, { want: want(['a'], ['x']) });
    assert.deepStrictEqual(record, [{ path: 'agents/x', kind: 'symlink', hash: '' }, { path: 'skills/a', kind: 'symlink', hash: '' }]);
    assert.ok(fs.lstatSync(at(p, 'skills/a')).isSymbolicLink());
    assert.ok(samePath(fs.realpathSync.native(at(p, 'skills/a')), path.join(p, '.alfred', 'stack', 'skills', 'a')));
    assert.ok(fs.lstatSync(at(p, 'agents/x')).isSymbolicLink());
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x/x.md'), 'utf8'), '# x\n');
    assert.ok(!path.isAbsolute(fs.readlinkSync(at(p, 'skills/a'))), 'a relative target off Windows');
    assert.ok(log.includes('link: .claude/skills/a -> .alfred/stack/skills/a'), log.join('\n'));
    const again = sync(p, { want: want(['a'], ['x']), prior: record });
    assert.deepStrictEqual(again.record, record);
    assert.deepStrictEqual(again.log.filter((l) => /link/.test(l)), []);
});

test('links: inherited - a link or a copy that is not on disk is not a link from above', () =>
{
    const p = store(fresh(), { skills: ['a'], agents: ['x'] });
    const record = [{ path: 'skills/a', kind: 'symlink', hash: '' }, { path: 'agents/x', kind: 'copy', hash: 'f'.repeat(64) }];
    assert.deepStrictEqual(links.inherited(p, record), [], 'nothing at either path');
});

test('links: inherited - a copy its store holds and a dangling link into its store are its own; a link elsewhere, dangling or not, is not', () =>
{
    const p = store(fresh(), { skills: ['own', 'gone'], agents: ['x'] });
    const away = store(fresh(), { skills: ['up', 'lost'] });
    fs.mkdirSync(at(p, 'skills'), { recursive: true });
    const link = (name: string, dir: string) => fs.symlinkSync(path.relative(at(p, 'skills'), path.join(dir, '.alfred', 'stack', 'skills', name)), at(p, `skills/${name}`), 'dir');
    for (const [n, d] of [['own', p], ['gone', p], ['up', away], ['lost', away]] as [string, string][]) link(n, d);
    fs.rmSync(path.join(p, '.alfred', 'stack', 'skills', 'gone'), { recursive: true });
    fs.rmSync(path.join(away, '.alfred', 'stack', 'skills', 'lost'), { recursive: true });
    for (const a of ['x', 'y']) { fs.mkdirSync(at(p, `agents/${a}`), { recursive: true }); fs.writeFileSync(at(p, `agents/${a}/${a}.md`), `# ${a}\n`); }
    const record = ['skills/own', 'skills/gone', 'skills/up', 'skills/lost'].map((q) => ({ path: q, kind: 'symlink', hash: '' }))
        .concat(['agents/x', 'agents/y'].map((q) => ({ path: q, kind: 'copy', hash: hashItem(at(p, q)) })));
    assert.deepStrictEqual(links.inherited(p, record).map((e) => e.path), ['skills/up', 'skills/lost', 'agents/y']);
});

test('links: a link whose target is no holder any more is removed and says so', () =>
{
    const c = fresh();
    const elsewhere = path.join(fresh(), 'a');
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.mkdirSync(at(c, 'skills'), { recursive: true });
    fs.symlinkSync(elsewhere, at(c, 'skills/a'), process.platform === 'win32' ? 'junction' : 'dir');
    const { record, log } = sync(c, { want: want(['a']), prior: [{ path: 'skills/a', kind: process.platform === 'win32' ? 'junction' : 'symlink', hash: '' }] });
    assert.deepStrictEqual(record, []);
    assert.ok(log.includes('link removed: .claude/skills/a - nothing this project links from holds it now'), log.join('\n'));
    assert.ok(fs.existsSync(elsewhere));
});

test('links: switched off (keep), a listed agent copy at its hash stays though no holder is found', () =>
{
    const kid = fresh();
    fs.mkdirSync(at(kid, 'agents/x'), { recursive: true });
    fs.writeFileSync(at(kid, 'agents/x/x.md'), '# x\n');
    const prior = [{ path: 'agents/x', kind: 'copy', hash: hashItem(at(kid, 'agents/x')) }];
    const { record } = sync(kid, { want: want([], ['x']), prior, keep: true, platform: 'win32', agentJunction: false });
    assert.deepStrictEqual(record, prior);
    assert.ok(fs.existsSync(at(kid, 'agents/x/x.md')));
    const gone = sync(kid, { want: want([], ['x']), prior, platform: 'win32', agentJunction: false });
    assert.ok(gone.log.includes('copy removed: .claude/agents/x - its target is gone'), gone.log.join('\n'));
});

test('links: a visible kind with no .claude folder yet says why without throwing', () =>
{
    const { log } = sync(repo(''), { want: want(['a']) });
    assert.ok(log.some((l) => /skills stay as copies/.test(l)), log.join('\n'));
});

test('links: inherited reads a dangling link into a store removed whole as its own, from a root path not yet resolved', () =>
{
    const p = store(fresh(), { skills: ['a'] });
    fs.mkdirSync(at(p, 'skills'), { recursive: true });
    fs.symlinkSync(path.join('..', '..', '.alfred', 'stack', 'skills', 'a'), at(p, 'skills/a'), 'dir');
    fs.rmSync(path.join(p, '.alfred', 'stack'), { recursive: true });
    assert.deepStrictEqual(links.inherited(p, [{ path: 'skills/a', kind: 'symlink', hash: '' }]), []);
});

test('links: a released child keeps an agent the stamp lists as a copy (Windows, or a link refused), now held in its own store', () =>
{
    const kid = fresh();
    fs.mkdirSync(at(kid, 'agents/x'), { recursive: true });
    fs.writeFileSync(at(kid, 'agents/x/x.md'), '# x\n');
    fs.writeFileSync(at(kid, 'alfred-code.stamp'), `links: agents/x=copy@${hashItem(at(kid, 'agents/x'))}\n`);
    copyIn(kid);
    assert.strictEqual(fs.readFileSync(at(kid, 'agents/x/x.md'), 'utf8'), '# x\n');
    assert.strictEqual(fs.readFileSync(path.join(kid, '.alfred', 'stack', 'agents', 'x', 'x.md'), 'utf8'), '# x\n');
    assert.strictEqual(stamp.readLinks(at(kid, 'alfred-code.stamp')).length, 1);
});

test('links: a .claude linked into a repository whose git sees the kind keeps copies and says where the ignore line goes', () =>
{
    const p = store(fresh(), { skills: ['a'] });
    const dot = repo('');
    fs.symlinkSync(dot, path.join(p, '.claude'), process.platform === 'win32' ? 'junction' : 'dir');
    const { log } = sync(p, { want: want(['a']) });
    assert.ok(log.some((l) => /skills stay as copies in \.claude\/skills: \.claude is a link into a folder whose git sees skills - an ignore line for it there lets the store be used/.test(l)), log.join('\n'));
});

test('links: a .claude that is itself a link (a dotfiles folder) gets links that resolve, and a second run changes nothing', () =>
{
    const p = store(fresh(), { skills: ['a'], agents: ['x'] });
    const dot = fresh();
    fs.symlinkSync(dot, path.join(p, '.claude'), process.platform === 'win32' ? 'junction' : 'dir');
    const { record } = sync(p, { want: want(['a'], ['x']) });
    assert.strictEqual(fs.readFileSync(at(p, 'skills/a/SKILL.md'), 'utf8'), '# a\n');
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x/x.md'), 'utf8'), '# x\n');
    const again = sync(p, { want: want(['a'], ['x']), prior: record });
    assert.deepStrictEqual(again.record, record);
    assert.deepStrictEqual(again.log, []);
    assert.deepStrictEqual(links.checkLinks({ projectRoot: p, record }).map((c) => c.state), ['ok', 'ok']);
});

test('links: on win32 a skill is a junction and an agent a folder copy at its hash when agentJunction is off, and a junction when it is on (AGENT_JUNCTION_ON_WIN32, proven in the VM 2026-11-24)', () =>
{
    assert.strictEqual(links.AGENT_JUNCTION_ON_WIN32, true);
    const p = store(fresh(), { skills: ['a'], agents: ['x'] });
    const types: (fs.symlink.Type | null | undefined)[] = [];
    const symlink: typeof fs.symlinkSync = (target, linkPath, type) => { types.push(type); fs.symlinkSync(target, linkPath, process.platform === 'win32' ? type : 'dir'); };
    const { record, log } = sync(p, { want: want(['a'], ['x']), platform: 'win32', symlink, agentJunction: false });
    const agent = record.find((e) => e.path === 'agents/x');
    assert.strictEqual(present(record.find((e) => e.path === 'skills/a'), 'the skill entry').kind, 'junction');
    assert.deepStrictEqual(types, ['junction'], 'the skill alone is linked');
    if (process.platform === 'win32') assert.ok(path.isAbsolute(fs.readlinkSync(at(p, 'skills/a'))));
    assert.deepStrictEqual(agent, { path: 'agents/x', kind: 'copy', hash: hashItem(path.join(p, '.alfred', 'stack', 'agents', 'x')) });
    assert.ok(!fs.lstatSync(at(p, 'agents/x')).isSymbolicLink() && fs.lstatSync(at(p, 'agents/x')).isDirectory());
    assert.ok(log.includes('agent copy: .claude/agents/x - a link cannot be made here'), log.join('\n'));
    // Whole: kept. The store moved on: written again, the new hash recorded.
    assert.deepStrictEqual(sync(p, { want: want(['a'], ['x']), prior: record, platform: 'win32', agentJunction: false }).record, record);
    fs.writeFileSync(path.join(p, '.alfred', 'stack', 'agents', 'x', 'x.md'), '# x v2\n');
    const moved = sync(p, { want: want(['a'], ['x']), prior: record, platform: 'win32', agentJunction: false }).record;
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x/x.md'), 'utf8'), '# x v2\n');
    assert.strictEqual(present(moved.find((e) => e.path === 'agents/x'), 'the agent entry').hash, hashItem(path.join(p, '.alfred', 'stack', 'agents', 'x')));
    // Edited: kept, named, off the record.
    fs.writeFileSync(at(p, 'agents/x/x.md'), '# mine\n');
    const edited = sync(p, { want: want(['a'], ['x']), prior: moved, platform: 'win32', agentJunction: false });
    assert.ok(!edited.record.some((e) => e.path === 'agents/x'));
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x/x.md'), 'utf8'), '# mine\n');
    assert.ok(edited.log.includes('  agent kept: .claude/agents/x - edited since it was copied from the store, so it is yours'), edited.log.join('\n'));
    // The constant true: the agent is a junction like the skill.
    const q = store(fresh(), { agents: ['x'] });
    const junctioned: string[] = [];
    const asJunction: typeof fs.symlinkSync = (target, linkPath, type) => { junctioned.push(String(type)); fs.symlinkSync(target, linkPath, process.platform === 'win32' ? type : 'dir'); };
    const on = sync(q, { want: want([], ['x']), platform: 'win32', symlink: asJunction, agentJunction: true });
    assert.deepStrictEqual(on.record, [{ path: 'agents/x', kind: 'junction', hash: '' }]);
    assert.deepStrictEqual(junctioned, ['junction']);
});

test('links: on win32 an agent copy at its recorded hash becomes a junction once agent junctions are on, and an edited one stays yours', () =>
{
    const p = store(fresh(), { agents: ['x', 'y'] });
    const asJunction: typeof fs.symlinkSync = (target, linkPath, type) => fs.symlinkSync(target, linkPath, process.platform === 'win32' ? type : 'dir');
    const copies = sync(p, { want: want([], ['x', 'y']), platform: 'win32', symlink: asJunction, agentJunction: false }).record;
    assert.deepStrictEqual(copies.map((e) => e.kind), ['copy', 'copy']);
    fs.writeFileSync(at(p, 'agents/y/y.md'), '# mine\n');
    const { record, log } = sync(p, { want: want([], ['x', 'y']), prior: copies, platform: 'win32', symlink: asJunction, agentJunction: true });
    assert.deepStrictEqual(record, [{ path: 'agents/x', kind: 'junction', hash: '' }]);
    assert.ok(fs.lstatSync(at(p, 'agents/x')).isSymbolicLink(), 'the unedited copy is a link now');
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x/x.md'), 'utf8'), '# x\n');
    assert.ok(log.includes('agent copy replaced by a junction: .claude/agents/x'), log.join('\n'));
    assert.strictEqual(fs.readFileSync(at(p, 'agents/y/y.md'), 'utf8'), '# mine\n', 'the edited copy is the user\'s');
    assert.ok(!fs.lstatSync(at(p, 'agents/y')).isSymbolicLink());
    // a second run changes nothing
    assert.deepStrictEqual(sync(p, { want: want([], ['x', 'y']), prior: record, platform: 'win32', symlink: asJunction, agentJunction: true }).record, record);
});

test('links: an agent is linked as a folder and removed when unpicked', { skip: process.platform === 'win32' && 'a posix link shape' }, () =>
{
    const p = store(fresh(), { agents: ['x'] });
    const first = sync(p, { want: want([], ['x']) });
    assert.deepStrictEqual(first.record, [{ path: 'agents/x', kind: 'symlink', hash: '' }]);
    assert.strictEqual(fs.readlinkSync(at(p, 'agents/x')), path.join('..', '..', '.alfred', 'stack', 'agents', 'x'));
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x/x.md'), 'utf8'), '# x\n');
    const second = sync(p, { want: [], prior: first.record });
    assert.deepStrictEqual(second.record, []);
    assert.ok(!fs.existsSync(at(p, 'agents/x')) && !fs.lstatSync(at(p, 'agents'), { throwIfNoEntry: false })?.isSymbolicLink());
    assert.ok(fs.existsSync(path.join(p, '.alfred', 'stack', 'agents', 'x', 'x.md')), 'the store keeps the agent');
});

test('links: an agent of the user\'s at a link path is kept', () =>
{
    const p = store(fresh(), { agents: ['x'] });
    fs.mkdirSync(at(p, 'agents/x'), { recursive: true });
    fs.writeFileSync(at(p, 'agents/x/x.md'), 'mine');
    const { record, log } = sync(p, { want: want([], ['x']) });
    assert.deepStrictEqual(record, []);
    assert.ok(log.includes('  !! link skipped: .claude/agents/x - a real folder or file of that name is yours'), log.join('\n'));
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x/x.md'), 'utf8'), 'mine');
});

test('links: a flat agent file of the user\'s beside the store folder is kept, named, and no link is made over it', () =>
{
    const p = store(fresh(), { agents: ['x'] });
    fs.mkdirSync(at(p, 'agents'), { recursive: true });
    fs.writeFileSync(at(p, 'agents/x.md'), 'mine');
    const { record, log } = sync(p, { want: want([], ['x']) });
    assert.deepStrictEqual(record, []);
    assert.ok(log.includes('  agent kept: .claude/agents/x.md - edited since it was copied from the store, so it is yours'), log.join('\n'));
    assert.ok(!fs.existsSync(at(p, 'agents/x')));
    assert.strictEqual(fs.readFileSync(at(p, 'agents/x.md'), 'utf8'), 'mine');
});

test('links: a flat agent copy at a stamped hash moves into a folder, one at another hash stays', () =>
{
    const p = repo();
    const store1 = path.join(p, '.alfred', 'stack', 'agents');
    fs.mkdirSync(store1, { recursive: true });
    fs.mkdirSync(at(p, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(store1, 'old.md'), '# old\n');
    fs.writeFileSync(path.join(store1, 'edited.md'), '# edited\n');
    fs.writeFileSync(at(p, 'agents/lone.md'), '# lone\n');
    const hashes = { old: [hashItem(path.join(store1, 'old.md'))], edited: ['0'.repeat(64)], lone: [hashItem(at(p, 'agents/lone.md'))] };
    const log = lines();
    links.migrateFlatAgents({ projectRoot: p, home: links.homeOf(p, 'agents', { rt }), hashes, log });
    assert.strictEqual(fs.readFileSync(path.join(store1, 'old', 'old.md'), 'utf8'), '# old\n');
    assert.ok(!fs.existsSync(path.join(store1, 'old.md')));
    assert.strictEqual(fs.readFileSync(path.join(store1, 'lone', 'lone.md'), 'utf8'), '# lone\n');
    assert.ok(!fs.existsSync(at(p, 'agents/lone.md')));
    assert.ok(fs.existsSync(path.join(store1, 'edited.md')), 'an edited flat copy stays');
    assert.deepStrictEqual(log.out.filter((l) => /moved to a folder/.test(l)), ['agent moved to a folder: old', 'agent moved to a folder: lone']);
    assert.ok(log.out.includes('  agent kept: .alfred/stack/agents/edited.md - edited since it was copied from the store, so it is yours'), log.out.join('\n'));
    const again = lines();
    links.migrateFlatAgents({ projectRoot: p, home: links.homeOf(p, 'agents', { rt }), hashes, log: again });
    assert.deepStrictEqual(again.out.filter((l) => /moved/.test(l)), [], 'a second run changes nothing');
});

test('links: a link that cannot be made - the agent a copy with its hash, the skill named and left out', () =>
{
    const p = store(fresh(), { skills: ['a'], agents: ['x'] });
    const symlink = () => { throw Object.assign(new Error('no links here'), { code: 'EPERM' }); };
    const { record, log } = sync(p, { want: want(['a'], ['x']), symlink });
    assert.deepStrictEqual(record, [{ path: 'agents/x', kind: 'copy', hash: hashItem(path.join(p, '.alfred', 'stack', 'agents', 'x')) }]);
    assert.ok(log.includes('  !! link not made: .claude/skills/a - EPERM'), log.join('\n'));
    assert.ok(!fs.existsSync(at(p, 'skills/a')));
});

test('links: a real folder, a real file and an unlisted link at the path are the user\'s - skipped and named', () =>
{
    const p = store(fresh(), { skills: ['a', 'b'], agents: ['x'] });
    fs.mkdirSync(at(p, 'skills/a'), { recursive: true });
    fs.writeFileSync(at(p, 'skills/a/SKILL.md'), 'mine');
    fs.mkdirSync(at(p, 'agents/x'), { recursive: true });
    fs.writeFileSync(at(p, 'agents/x/x.md'), 'mine');
    fs.symlinkSync(path.join(p, '.alfred', 'stack', 'skills', 'b'), at(p, 'skills/b'), 'dir');
    const { record, log } = sync(p, { want: want(['a', 'b'], ['x']) });
    assert.deepStrictEqual(record, []);
    assert.ok(log.includes('  !! link skipped: .claude/skills/a - a real folder or file of that name is yours'), log.join('\n'));
    assert.ok(log.includes('  !! link skipped: .claude/agents/x - a real folder or file of that name is yours'), log.join('\n'));
    assert.ok(log.includes('  !! link skipped: .claude/skills/b - a link the stamp does not list, so it is yours'), log.join('\n'));
    assert.strictEqual(fs.readFileSync(at(p, 'skills/a/SKILL.md'), 'utf8'), 'mine');
});

test('links: a moved target is re-pointed; a missing target is removed and named; the target\'s files stay after every removal', () =>
{
    const root = store(fresh(), { skills: ['a', 'b'] });
    const child = fresh();
    const members = [{ root }];
    const first = sync(child, { members, want: want(['a', 'b']) }).record;
    assert.strictEqual(first.length, 2);
    // The workspace moved: the holder is now elsewhere, so the listed link is re-pointed.
    const moved = path.join(TMP, `moved-${n += 1}`);
    fs.renameSync(root, moved);
    const second = sync(child, { members: [{ root: moved }], want: want(['a', 'b']), prior: first });
    assert.ok(second.log.includes('link re-pointed: .claude/skills/a'), second.log.join('\n'));
    assert.ok(samePath(fs.realpathSync.native(at(child, 'skills/a')), path.join(moved, '.alfred', 'stack', 'skills', 'a')));
    // The target of b is gone: the link goes, named.
    fs.rmSync(path.join(moved, '.alfred', 'stack', 'skills', 'b'), { recursive: true });
    const third = sync(child, { members: [{ root: moved }], want: want(['a', 'b']), prior: second.record });
    assert.ok(third.log.includes('link removed: .claude/skills/b - its target is gone'), third.log.join('\n'));
    assert.ok(!fs.existsSync(at(child, 'skills/b')) && !third.record.some((e) => e.path === 'skills/b'));
    // Not wanted any more: unlinked, the target whole. removeLinks: the same.
    const fourth = sync(child, { members: [{ root: moved }], want: [], prior: third.record });
    assert.deepStrictEqual(fourth.record, []);
    assert.ok(!fs.existsSync(at(child, 'skills/a')));
    assert.strictEqual(fs.readFileSync(path.join(moved, '.alfred', 'stack', 'skills', 'a', 'SKILL.md'), 'utf8'), '# a\n');
    const again = sync(child, { members: [{ root: moved }], want: want(['a']) }).record;
    links.removeLinks({ projectRoot: child, record: again, log: () => {} });
    assert.ok(!fs.existsSync(at(child, 'skills/a')));
    assert.strictEqual(fs.readFileSync(path.join(moved, '.alfred', 'stack', 'skills', 'a', 'SKILL.md'), 'utf8'), '# a\n');
});

test('links: removeLinks takes a copy only at its hash', () =>
{
    const p = store(fresh(), { agents: ['x', 'y'] });
    const record = sync(p, { want: want([], ['x', 'y']), platform: 'win32', agentJunction: false }).record;
    fs.writeFileSync(at(p, 'agents/y/y.md'), 'mine');
    const log = lines();
    links.removeLinks({ projectRoot: p, record, log });
    assert.ok(!fs.existsSync(at(p, 'agents/x')));
    assert.strictEqual(fs.readFileSync(at(p, 'agents/y/y.md'), 'utf8'), 'mine');
    assert.ok(log.out.includes('  agent kept: .claude/agents/y - edited since it was copied from the store, so it is yours'), log.out.join('\n'));
});

test('links: three levels - the nearest holder wins, a member\'s link is never a target, a visible member holds from .claude', () =>
{
    const root = store(repo(), { skills: ['a', 'b'] });
    const mid = store(fresh(), { skills: ['b'] });
    fs.mkdirSync(at(mid, 'skills'), { recursive: true });
    fs.symlinkSync(path.join(root, '.alfred', 'stack', 'skills', 'a'), at(mid, 'skills/a'), 'dir');
    const visible = repo('');
    fs.mkdirSync(at(visible, 'skills/c'), { recursive: true });
    fs.writeFileSync(at(visible, 'skills/c/SKILL.md'), '# c\n');
    const leaf = fresh();
    const members = [{ root: mid }, { root: visible }, { root }];
    sync(leaf, { members, want: want(['a', 'b', 'c']) });
    assert.ok(samePath(fs.realpathSync.native(at(leaf, 'skills/a')), path.join(root, '.alfred', 'stack', 'skills', 'a')));
    assert.ok(samePath(fs.realpathSync.native(at(leaf, 'skills/b')), path.join(mid, '.alfred', 'stack', 'skills', 'b')));
    assert.ok(samePath(fs.realpathSync.native(at(leaf, 'skills/c')), at(visible, 'skills/c')));
    assert.ok(samePath(present(links.holderOf({ projectRoot: leaf, members, kind: 'skills', name: 'a', rt }), 'the holder'), path.join(root, '.alfred', 'stack', 'skills', 'a')));
    assert.strictEqual(links.holderOf({ projectRoot: leaf, members, kind: 'skills', name: '../a', rt }), null);
});

test('links: a project whose kind git sees gets no link, one line, and no entry; git that could not run keeps them', () =>
{
    const v = repo('');
    fs.mkdirSync(at(v, 'agents/x'), { recursive: true });
    fs.writeFileSync(at(v, 'agents/x/x.md'), '# x\n');
    const prior = [{ path: 'agents/x', kind: 'copy', hash: hashItem(at(v, 'agents/x')) }, { path: 'skills/old', kind: 'symlink', hash: '' }];
    const { record, log } = sync(v, { want: want(['a'], ['x']), prior });
    assert.deepStrictEqual(record, []);
    assert.strictEqual(fs.readFileSync(at(v, 'agents/x/x.md'), 'utf8'), '# x\n', 'the copy stays, a plain library copy now');
    assert.deepStrictEqual(sync(fresh(), { want: want(['a']), prior, rt: noGit }).record, prior);
    assert.ok(log.includes("  skills stay as copies in .claude/skills: git does not ignore that folder here - the store needs the local scope, or an ignore line for it and 'git rm -r --cached .claude/skills'"), log.join('\n'));
    const u = sync(fresh(), { want: want(['a']), rt: noGit });
    assert.ok(u.log.includes('  skills stay as copies in .claude/skills: git could not read the repository here'), u.log.join('\n'));
});

test('links: a path with a space and a non-ASCII letter', () =>
{
    const name = `a b${String.fromCodePoint(0xe9)}(1)`;
    const root = store(fresh(name), { skills: ['a'] });
    const child = fresh(path.join(name, `c${String.fromCodePoint(0x0436)} d`));
    sync(child, { members: [{ root }], want: want(['a']) });
    assert.strictEqual(fs.readFileSync(at(child, 'skills/a/SKILL.md'), 'utf8'), '# a\n');
    assert.deepStrictEqual(links.checkLinks({ projectRoot: child, record: [{ path: 'skills/a', kind: 'symlink', hash: '' }], members: [{ root }], rt }), [{ path: 'skills/a', state: 'ok' }]);
});

test('links: checkLinks names every state', () =>
{
    const p = store(fresh(), { skills: ['a', 'b'], agents: ['x', 'y', 'z'] });
    const record = [...sync(p, { want: want(['a', 'b']) }).record, ...sync(p, { want: want([], ['x', 'y', 'z']), platform: 'win32', agentJunction: false }).record];
    fs.rmSync(path.join(p, '.alfred', 'stack', 'skills', 'b'), { recursive: true });
    fs.writeFileSync(at(p, 'agents/y/y.md'), 'mine');
    fs.writeFileSync(path.join(p, '.alfred', 'stack', 'agents', 'z', 'z.md'), '# z v2\n');
    const gone = [...record, { path: 'skills/c', kind: 'symlink', hash: '' }];
    assert.deepStrictEqual(links.checkLinks({ projectRoot: p, record: gone, rt }), [
        { path: 'skills/a', state: 'ok' }, { path: 'skills/b', state: 'dangling' },
        { path: 'agents/x', state: 'ok' }, { path: 'agents/y', state: 'edited' }, { path: 'agents/z', state: 'stale' },
        { path: 'skills/c', state: 'missing' },
    ]);
});

test('links: moveIn moves real items, passes over a link and a name the store holds, and puts back what it moved on a failed rename', () =>
{
    const p = repo();
    for (const s of ['a', 'b', 'c']) { fs.mkdirSync(at(p, `skills/${s}`), { recursive: true }); fs.writeFileSync(at(p, `skills/${s}/SKILL.md`), s); }
    store(p, { skills: ['b'] });
    fs.symlinkSync(path.join(p, '.alfred', 'stack', 'skills', 'b'), at(p, 'skills/l'), 'dir');
    const log = lines();
    const home = links.homeOf(p, 'skills', { rt });
    assert.deepStrictEqual(links.moveIn({ projectRoot: p, kind: 'skills', names: ['a', 'b', 'l', 'missing'], home, log }), { moved: ['a'], failed: [] });
    assert.strictEqual(fs.readFileSync(path.join(p, '.alfred', 'stack', 'skills', 'a', 'SKILL.md'), 'utf8'), 'a');
    assert.ok(!fs.existsSync(at(p, 'skills/a')) && fs.existsSync(at(p, 'skills/b')));
    assert.ok(log.out.includes('skill moved to the store: a'), log.out.join('\n'));
    // The store folder is a file: nothing moves, the first name is named, every copy stays in .claude.
    const s = repo();
    for (const x of ['a', 'b']) { fs.mkdirSync(at(s, `skills/${x}`), { recursive: true }); fs.writeFileSync(at(s, `skills/${x}/SKILL.md`), x); }
    fs.mkdirSync(path.join(s, '.alfred', 'stack'), { recursive: true });
    fs.writeFileSync(path.join(s, '.alfred', 'stack', 'skills'), 'a file where the store goes');
    const slog = lines();
    const failed = links.moveIn({ projectRoot: s, kind: 'skills', names: ['a', 'b'], home: links.homeOf(s, 'skills', { rt }), log: slog });
    assert.deepStrictEqual(failed.moved, []);
    assert.deepStrictEqual(failed.failed, ['a']);
    assert.ok(fs.existsSync(at(s, 'skills/a/SKILL.md')) && fs.existsSync(at(s, 'skills/b/SKILL.md')));
    assert.ok(slog.out.some((l) => /^ {2}!! skills stay in \.claude this run: a could not be moved \(E[A-Z]+\)$/.test(l)), slog.out.join('\n'));
    // A rename that throws after one moved: the moved one is put back.
    const t = repo();
    for (const x of ['a', 'b']) { fs.mkdirSync(at(t, `skills/${x}`), { recursive: true }); fs.writeFileSync(at(t, `skills/${x}/SKILL.md`), x); }
    const realRename = fs.renameSync;
    let calls = 0;
    fs.renameSync = (from, to) => { calls += 1; if (calls === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return realRename(from, to); };
    let back;
    try { back = links.moveIn({ projectRoot: t, kind: 'skills', names: ['a', 'b'], home: links.homeOf(t, 'skills', { rt }), log: () => {} }); }
    finally { fs.renameSync = realRename; }
    assert.deepStrictEqual(back, { moved: [], failed: ['b'] });
    assert.ok(fs.existsSync(at(t, 'skills/a/SKILL.md')) && !fs.existsSync(path.join(t, '.alfred', 'stack', 'skills', 'a')));
});

test('links: moveIn moves a stamped rule file into the store and leaves an unlisted one', () =>
{
    const p = fresh();
    fs.mkdirSync(at(p, 'rules'), { recursive: true });
    for (const x of ['a', 'mine']) fs.writeFileSync(at(p, `rules/${x}.md`), x);
    const dir = links.storeOf(p, 'rules');
    const log = lines();
    const r = links.moveIn({ projectRoot: p, kind: 'rules', names: ['a'], home: { store: true, dir }, log });
    assert.deepStrictEqual(r, { moved: ['a'], failed: [] });
    assert.strictEqual(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), 'a');
    assert.ok(!fs.existsSync(at(p, 'rules/a.md')) && fs.existsSync(at(p, 'rules/mine.md')));
    assert.ok(log.out.includes('rule moved to the store: a'), log.out.join('\n'));
});

test('links: a rule that cannot be moved puts back what this call moved', () =>
{
    const p = fresh();
    fs.mkdirSync(at(p, 'rules'), { recursive: true });
    for (const x of ['a', 'b']) fs.writeFileSync(at(p, `rules/${x}.md`), x);
    const realRename = fs.renameSync;
    let calls = 0;
    fs.renameSync = (from, to) => { calls += 1; if (calls === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return realRename(from, to); };
    let r;
    try { r = links.moveIn({ projectRoot: p, kind: 'rules', names: ['a', 'b'], home: { store: true, dir: links.storeOf(p, 'rules') }, log: () => {} }); }
    finally { fs.renameSync = realRename; }
    assert.deepStrictEqual(r, { moved: [], failed: ['b'] });
    assert.ok(fs.existsSync(at(p, 'rules/a.md')) && fs.existsSync(at(p, 'rules/b.md')));
    assert.ok(!fs.existsSync(path.join(links.storeOf(p, 'rules'), 'a.md')));
});

test('stamp: links and member-picks round trip; a bad path, kind or name is dropped', () =>
{
    const p = fresh();
    const file = path.join(p, 'alfred-code.stamp');
    const h = 'a'.repeat(64);
    fs.writeFileSync(file, stamp.renderStamp({ repoUrl: 'u', ref: 'r', sha: 's', version: '1', installed: 'i', action: 'install', scope: 'local', hooks: [], alwaysRules: [],
        links: [{ path: 'skills/a', kind: 'symlink', hash: '' }, { path: 'agents/x', kind: 'copy', hash: h }, { path: 'agents/old.md', kind: 'symlink', hash: '' }], memberPicks: ['skill b', 'agent y', 'skill b'] }));
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, new RegExp(`^links: skills/a=symlink,agents/x=copy@${h},agents/old\\.md=symlink\\nmember-picks: agent/y,skill/b\\nlibrary-skills:`, 'm'));
    assert.deepStrictEqual(stamp.readLinks(file), [{ path: 'skills/a', kind: 'symlink', hash: '' }, { path: 'agents/x', kind: 'copy', hash: h }, { path: 'agents/old.md', kind: 'symlink', hash: '' }]);
    assert.deepStrictEqual(stamp.readMemberPicks(file), ['agent y', 'skill b']);
    stamp.markLine(file, 'links', `skills/a=symlink,skills/../x=symlink,agents/y/q=symlink,skills/b=hard,agents/z.md=copy,agents/z=copy,skills/C=junction,skills/d=junction@${h}`);
    stamp.markLine(file, 'member-picks', 'skill/ok,rule/r,hook/h,skill/../x,agent/Bad,skill');
    assert.deepStrictEqual(stamp.readLinks(file), [{ path: 'skills/a', kind: 'symlink', hash: '' }]);
    assert.deepStrictEqual(stamp.readMemberPicks(file), ['skill ok', 'rule r'], 'a rule a member picked is held at the root too (4c); a hook is no store item');
    stamp.markLine(file, 'member-picks', null);
    stamp.markLine(file, 'links', null);
    assert.strictEqual(stamp.readMemberPicks(file), null);
    assert.deepStrictEqual(stamp.readLinks(file), []);
    assert.strictEqual(stamp.linksValue([{ path: 'skills/a', kind: 'junction', hash: '' }, { path: 'agents/x', kind: 'copy', hash: h }]), `skills/a=junction,agents/x=copy@${h}`);
});
