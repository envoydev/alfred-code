// REMOVE-NESTED, END TO END (2026-11-19) - a root installs, then a folder below it installs as its own git repository, and
// its `.git` is deleted: the plain subfolder an older release left. `workspace.js plan --rescan` names it `nested:` (never
// `rescan:`), and `remove-nested` takes out the stack's own files recorded in THAT folder's stamp and nothing else: no byte
// outside the folder changes - the root's install, git's exclude file, the account - and no `claude` call is made.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
import { CURSOR_VERSIONING_IGNORE } from '../scripts/install/agent-folders/constants.mts';
import { SOURCE, WORKSPACE, COPY_ROUTE, EXIT_REFUSED, hashOf, treeHash, layOutNested, sandboxEnv, withNested } from '../scripts/nested-sandbox.mts';
import { SELECTION, PLUGINS } from '../scripts/hooks-off-sandbox.mts';

const require = createRequire(import.meta.url);
interface RunResult { code: number | null; out: string; err: string }

test('plan --rescan names an install in a plain subfolder as nested, never as a rescan row', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) => run(['plan', '--root', '.', '--rescan', '--source', SOURCE]));
    assert.strictEqual(got.code, 0);
    assert.match(got.out, /^nested: pkg$/m);
    assert.doesNotMatch(got.out, /^rescan: pkg$/m);
});

test('remove-nested takes the folder\'s own stack files and keeps its edited copy, its notes, its instruction file and its data', POSIX_ONLY, () =>
{
    const got = withNested((repo, run, work) =>
    {
        const pkg = path.join(repo, 'pkg');
        const agent = path.join(pkg, '.claude', 'agents', 'aspnet-implementer.md');
        const note = path.join(pkg, '.claude', 'my-note.md');
        fs.writeFileSync(note, 'mine\n');
        fs.appendFileSync(agent, '\nmy own line\n');
        const skill = fs.readdirSync(path.join(pkg, '.claude', 'skills'))[0];
        assert.ok(skill !== undefined, 'the nested install has a copied skill');
        const outside = (at: string) => at === path.join(repo, 'pkg') || at === path.join(repo, '.git');
        const before = {
            tree: treeHash(repo, repo, outside),
            exclude: hashOf(path.join(repo, '.git', 'info', 'exclude')),
            account: treeHash(path.join(work, 'acct'), work),
            calls: fs.existsSync(path.join(work, 'claude-calls.log')) ? fs.readFileSync(path.join(work, 'claude-calls.log'), 'utf8').split('\n').filter(Boolean).length : 0,
            rootStamp: hashOf(path.join(repo, '.claude', 'alfred-code.stamp')),
        };
        const stampBefore = fs.existsSync(path.join(pkg, '.claude', 'alfred-code.stamp'));
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        const logAfter = path.join(work, 'claude-calls.log');
        return {
            ran, stampBefore, skill,
            stampGone: !fs.existsSync(path.join(pkg, '.claude', 'alfred-code.stamp')),
            skillGone: !fs.existsSync(path.join(pkg, '.claude', 'skills', skill)),
            keptAgent: fs.readFileSync(agent, 'utf8').includes('my own line'),
            keptNote: fs.existsSync(note),
            keptInstructions: fs.existsSync(path.join(pkg, '.claude', 'AGENTS.md')),
            keptData: fs.existsSync(path.join(pkg, '.alfred', 'docs')),
            ruleCopyGone: !fs.existsSync(path.join(pkg, '.alfred', 'stack', 'rules', 'markdown-docs.md')),
            outsideSame: JSON.stringify(treeHash(repo, repo, outside)) === JSON.stringify(before.tree),
            excludeSame: hashOf(path.join(repo, '.git', 'info', 'exclude')) === before.exclude,
            accountSame: JSON.stringify(treeHash(path.join(work, 'acct'), work)) === JSON.stringify(before.account),
            rootStampSame: hashOf(path.join(repo, '.claude', 'alfred-code.stamp')) === before.rootStamp,
            newCalls: (fs.existsSync(logAfter) ? fs.readFileSync(logAfter, 'utf8').split('\n').filter(Boolean).length : 0) - before.calls,
        };
    });
    assert.ok(got.stampBefore);
    assert.strictEqual(got.ran.code, 0);
    assert.match(got.ran.out, /^remove-nested: pkg - \d+ stack file\(s\) removed$/m);
    assert.match(got.ran.out, /^remove-nested: done pkg$/m);
    assert.ok(got.stampGone, 'the nested stamp is gone');
    assert.ok(got.skillGone, 'an unedited copied skill is gone');
    assert.ok(got.ruleCopyGone, 'an unedited rule copy of the nested store is gone');
    assert.ok(got.keptAgent, 'the edited agent stays');
    assert.ok(got.keptNote && got.keptInstructions && got.keptData, 'the user\'s file, the instruction file and the data root stay');
    for (const kept of ['pkg/.claude/agents/aspnet-implementer.md', 'pkg/.claude/my-note.md', 'pkg/.claude/AGENTS.md', 'pkg/.alfred'])
        assert.match(got.ran.out, new RegExp(`^remove-nested: pkg kept ${kept.replace(/\./g, '\\.')} - `, 'm'), `${kept} is named in a kept line`);
    assert.ok(got.outsideSame, 'no file outside the folder changed');
    assert.ok(got.rootStampSame, 'the root\'s stamp is unchanged');
    assert.ok(got.excludeSame, 'git\'s exclude file is unchanged');
    assert.ok(got.accountSame, 'the account tree is unchanged');
    assert.strictEqual(got.newCalls, 0, 'no claude call was made');
});

// The developer's own agents value has no ledger row: a literal is the stack's to take back from a child too, any other is theirs.
for (const [value, left] of [['cursor', undefined], ['Cursor', 'Cursor']] as const)
    test(`remove-nested ${left === undefined ? 'takes a literal' : 'keeps a non-literal'} own agents value out of the child's settings.local.json`, POSIX_ONLY, () =>
    {
        const got = withNested((repo, run) =>
        {
            const local = path.join(repo, 'pkg', '.claude', 'settings.local.json');
            const data = (fs.existsSync(local) ? JSON.parse(fs.readFileSync(local, 'utf8')) : {}) as { env?: Record<string, string> };
            fs.writeFileSync(local, `${JSON.stringify({ ...data, env: { ...data.env, MY_KEY: 'mine', ALFRED_CODE_AGENTS: value } }, null, 2)}\n`);
            const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
            return { ran, env: (JSON.parse(fs.readFileSync(local, 'utf8')) as { env?: Record<string, string> }).env ?? {} };
        });
        assert.strictEqual(got.ran.code, 0, got.ran.out);
        assert.strictEqual(got.env.ALFRED_CODE_AGENTS, left, got.ran.out);
        assert.strictEqual(got.env.MY_KEY, 'mine');
    });

// A literal the stack would take back stays where the file is not the run's to write: left on purpose, so the removal is done.
// A linked file never gets here: the verb refuses it before anything moves (workspace-nested-hard.test.mts).
// Read only by the POSIX_ONLY cases below: Windows has no /bin/sh, and a throw here would fail the whole file.
const realGit = process.platform === 'win32' ? '' : execFileSync('/bin/sh', ['-c', 'command -v git || true'], { encoding: 'utf8' }).trim();
const HELD_FILES: [string, RegExp, (local: string, repo: string, work: string) => void][] = [
    ['tracked by git', /is tracked by git/, (local, repo) => void execFileSync('git', ['add', '-f', '--', local], { cwd: repo })],
    ['unanswered by git', /git could not say whether \.claude\/settings\.local\.json is tracked - to take it out by hand/, (_local, _repo, work) =>
        fs.writeFileSync(path.join(work, 'bin', 'git'),
            `#!/bin/sh\ncase "$*" in *ls-files*--error-unmatch*settings.local.json*) exit 128;; esac\nexec "${realGit}" "$@"\n`, { mode: 0o755 })],
    ['not writable', /is not writable - to take it out by hand/, (local) => fs.chmodSync(local, 0o400)],
];
for (const [what, why, hold] of HELD_FILES)
    test(`remove-nested finishes where the file holding the own agents value is ${what}`, POSIX_ONLY, () =>
    {
        const got = withNested((repo, run, work) =>
        {
            const pkg = path.join(repo, 'pkg');
            const local = path.join(pkg, '.claude', 'settings.local.json');
            // Nothing else of the stack's is in the file, so the value is the only thing the run would write it for.
            fs.writeFileSync(local, '{ "env": { "ALFRED_CODE_AGENTS": "cursor" } }\n');
            hold(local, repo, work);
            const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
            return { ran, text: fs.readFileSync(local, 'utf8'), stampGone: !fs.existsSync(path.join(pkg, '.claude', 'alfred-code.stamp')) };
        });
        assert.strictEqual(got.ran.code, 0, got.ran.out);
        assert.ok(got.stampGone, got.ran.out);
        assert.match(got.ran.out, /^remove-nested: pkg kept pkg\/\.claude\/settings\.local\.json - env\.ALFRED_CODE_AGENTS /m);
        assert.match(got.ran.out, why);
        assert.doesNotMatch(got.ran.out, /^!! /m);
        assert.match(got.text, /"ALFRED_CODE_AGENTS": "cursor"/);
    });

test('remove-nested keeps the stamp and exits 1 where a step failed beside a kept own agents value', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const pkg = path.join(repo, 'pkg');
        const local = path.join(pkg, '.claude', 'settings.local.json');
        fs.writeFileSync(local, '{ "env": { "ALFRED_CODE_AGENTS": "cursor" } }\n');
        execFileSync('git', ['add', '-f', '--', local], { cwd: repo });
        fs.writeFileSync(path.join(pkg, '.claude', 'settings.json'), '{ broken\n');
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, stampStays: fs.existsSync(path.join(pkg, '.claude', 'alfred-code.stamp')) };
    });
    assert.strictEqual(got.ran.code, 1, got.ran.out);
    assert.ok(got.stampStays, got.ran.out);
    assert.match(got.ran.out, /^!! remove-nested: pkg - .*settings\.json/m);
    assert.match(got.ran.out, /a step above did not finish/);
});

test('remove-nested twice: the second run refuses with no stamp and changes nothing', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const first = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        const left = treeHash(path.join(repo, 'pkg'), repo);
        const second = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { first, second, same: JSON.stringify(left) === JSON.stringify(treeHash(path.join(repo, 'pkg'), repo)) };
    });
    assert.strictEqual(got.first.code, 0);
    assert.strictEqual(got.second.code, EXIT_REFUSED);
    assert.ok(got.same);
});

test('remove-nested refuses, exit 2 and one !! line each: an escaping path, an absolute one, the root, no stamp, a project with its own .git', POSIX_ONLY, () =>
{
    const got = withNested((repo, run, work) =>
    {
        fs.mkdirSync(path.join(repo, 'plain'));
        fs.mkdirSync(path.join(repo, 'evil'));
        fs.symlinkSync(path.join(work, 'acct'), path.join(repo, 'evil', '.claude'));
        fs.symlinkSync(path.join(repo, 'pkg'), path.join(repo, 'alias'));
        fs.mkdirSync(path.join(work, 'acct'), { recursive: true });
        const account = treeHash(path.join(work, 'acct'), work);
        const before = treeHash(repo, repo, (at) => at === path.join(repo, '.git') || at === path.join(repo, 'alias'));
        const refusals: Record<string, RunResult> = {
            parent: run(['remove-nested', '--root', '.', '--path', '../x']),
            absolute: run(['remove-nested', '--root', '.', '--path', path.join(repo, 'pkg')]),
            root: run(['remove-nested', '--root', '.', '--path', '.']),
            unstamped: run(['remove-nested', '--root', '.', '--path', 'plain']),
            missing: run(['remove-nested', '--root', '.', '--path', 'nowhere']),
            noPath: run(['remove-nested', '--root', '.']),
            linkedClaude: run(['remove-nested', '--root', '.', '--path', 'evil']),
            linkedFolder: run(['remove-nested', '--root', '.', '--path', 'alias']),
        };
        const untouched = JSON.stringify(treeHash(repo, repo, (at) => at === path.join(repo, '.git') || at === path.join(repo, 'alias'))) === JSON.stringify(before)
            && JSON.stringify(treeHash(path.join(work, 'acct'), work)) === JSON.stringify(account);
        execFileSync('git', ['init', '-q', path.join(repo, 'pkg')]);
        refusals.ownGit = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { refusals, untouched };
    });
    for (const [name, r] of Object.entries(got.refusals))
    {
        assert.strictEqual(r.code, EXIT_REFUSED, `${name} exits 2`);
        assert.strictEqual(r.out.split('\n').filter((l) => l.startsWith('!!')).length, 1, `${name} prints one !! line`);
        assert.doesNotMatch(r.out, /^remove-nested: /m, `${name} removes nothing`);
    }
    assert.match(got.refusals.ownGit?.out ?? '', /own git repository/);
    assert.ok(got.untouched, 'a refusal changes no file');
});

test('remove-nested never reaches the root: run with the root as the folder it is told, the root\'s stamp stays', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
        const before = hashOf(stamp);
        const r = run(['remove-nested', '--root', 'pkg', '--path', '.']);
        const r2 = run(['remove-nested', '--root', '.', '--path', 'pkg/..']);
        return { r, r2, same: hashOf(stamp) === before };
    });
    assert.strictEqual(got.r.code, EXIT_REFUSED);
    assert.strictEqual(got.r2.code, EXIT_REFUSED);
    assert.ok(got.same);
});

// The folder-level links the review probed (2026-11-19): each pointed the nested folder's own path at the ROOT's copy, and the
// removal deleted or rewrote the root's files through it. Every shape must now be refused before a byte moves.
const link = (at: string, to: string): void => { fs.rmSync(at, { recursive: true, force: true }); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(to, at); };
const LINKED: Record<string, (pkg: string, repo: string) => void> = {
    '.alfred': (pkg: string) => link(path.join(pkg, '.alfred'), '../.alfred'),
    '.alfred/stack': (pkg: string) => link(path.join(pkg, '.alfred', 'stack'), '../../.alfred/stack'),
    '.claude/agents': (pkg: string) => link(path.join(pkg, '.claude', 'agents'), '../../.claude/agents'),
    '.claude/skills': (pkg: string) => link(path.join(pkg, '.claude', 'skills'), '../../.claude/skills'),
    '.claude/settings.local.json': (pkg: string, repo: string) =>
    {
        const rootFile = path.join(repo, '.claude', 'settings.local.json');
        const data = fs.existsSync(rootFile) ? JSON.parse(fs.readFileSync(rootFile, 'utf8')) : {};
        fs.writeFileSync(rootFile, JSON.stringify({ ...data, myOwn: 1 }, null, 2));
        link(path.join(pkg, '.claude', 'settings.local.json'), '../../.claude/settings.local.json');
    },
    '.claude/hooks': (pkg: string, repo: string) =>
    {
        fs.mkdirSync(path.join(repo, '.claude', 'hooks'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.claude', 'hooks', 'root-hook.js'), '// the root\'s\n');
        link(path.join(pkg, '.claude', 'hooks'), '../../.claude/hooks');
    },
    '.mcp.json': (pkg: string, repo: string) =>
    {
        fs.writeFileSync(path.join(repo, '.mcp.json'), '{"mcpServers":{"mine":{"command":"x"}}}\n');
        link(path.join(pkg, '.mcp.json'), '../.mcp.json');
    },
};
for (const [shape, mutate] of Object.entries(LINKED))
    test(`remove-nested refuses a linked ${shape}: exit 2, one !! line naming it, no file outside the folder changes`, POSIX_ONLY, () =>
    {
        const got = withNested((repo, run) =>
        {
            const pkg = path.join(repo, 'pkg');
            mutate(pkg, repo);
            const outside = (at: string) => at === pkg || at === path.join(repo, '.git');
            const before = JSON.stringify(treeHash(repo, repo, outside));
            const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
            return { ran, same: JSON.stringify(treeHash(repo, repo, outside)) === before, stamp: fs.existsSync(path.join(pkg, '.claude', 'alfred-code.stamp')) };
        });
        const bang = got.ran.out.split('\n').filter((l) => l.startsWith('!!'));
        assert.strictEqual(got.ran.code, EXIT_REFUSED);
        assert.strictEqual(bang.length, 1);
        assert.ok(bang[0]?.includes(`pkg/${shape}`), 'the line names the path');
        assert.doesNotMatch(got.ran.out, /^remove-nested: /m, 'nothing was removed');
        assert.ok(got.same, 'no file outside the folder changed');
        assert.ok(got.stamp, 'the folder\'s stamp stays');
    });

test('remove-nested only unlinks an item-level link to the root\'s copy and leaves the root unchanged', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const pkg = path.join(repo, 'pkg');
        const skill = fs.readdirSync(path.join(pkg, '.claude', 'skills'))[0];
        assert.ok(skill !== undefined, 'the nested install has a copied skill');
        link(path.join(pkg, '.claude', 'skills', skill), `../../../.claude/skills/${skill}`);
        link(path.join(pkg, '.claude', 'agents', 'aspnet-implementer.md'), '../../../.claude/agents/aspnet-implementer.md');
        link(path.join(pkg, '.alfred', 'stack', 'rules', 'markdown-docs.md'), '../../../../.alfred/stack/rules/markdown-docs.md');
        const outside = (at: string) => at === pkg || at === path.join(repo, '.git');
        const before = JSON.stringify(treeHash(repo, repo, outside));
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, same: JSON.stringify(treeHash(repo, repo, outside)) === before, rootSkill: fs.existsSync(path.join(repo, '.claude', 'skills', skill)) };
    });
    assert.strictEqual(got.ran.code, 0);
    assert.ok(got.same, 'no file outside the folder changed');
    assert.ok(got.rootSkill, 'the root\'s skill stays');
});

test('remove-nested also takes the stamp\'s .mcp.json entries, mcp-denied rows and tool-ignore block, and names a kept .mcp.json', POSIX_ONLY, () =>
{
    const { entryHash } = require('../scripts/install/stamp-command.mts') as typeof import('../scripts/install/stamp-command.mts');
    const { MARK, END } = require('../scripts/install/tool-ignores-constants.mts') as typeof import('../scripts/install/tool-ignores-constants.mts');
    const got = withNested((repo, run, work) =>
    {
        const pkg = path.join(repo, 'pkg');
        const ours = { command: 'x' };
        fs.writeFileSync(path.join(pkg, '.mcp.json'), JSON.stringify({ mcpServers: { srv: ours, mine: { command: 'y' } } }));
        fs.writeFileSync(path.join(pkg, '.prettierignore'), `${MARK}\n/.alfred/\n/.claude/\n${END}\n`);
        const local = path.join(pkg, '.claude', 'settings.local.json');
        const data = fs.existsSync(local) ? JSON.parse(fs.readFileSync(local, 'utf8')) : {};
        fs.writeFileSync(local, JSON.stringify({ ...data, deniedMcpServers: [{ serverName: 'gone' }, { serverName: 'mine' }] }));
        const stamp = path.join(pkg, '.claude', 'alfred-code.stamp');
        const text = fs.readFileSync(stamp, 'utf8').split('\n').filter((l) => !/^(managed-mcp|mcp-denied|tool-ignores):/.test(l));
        fs.writeFileSync(stamp, [...text.filter(Boolean), `managed-mcp: srv=${entryHash(ours)}`, 'mcp-denied: local:gone', 'tool-ignores: .prettierignore=created', ''].join('\n'));
        const outside = (at: string) => at === pkg || at === path.join(repo, '.git');
        const before = JSON.stringify(treeHash(repo, repo, outside));
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, same: JSON.stringify(treeHash(repo, repo, outside)) === before,
            servers: Object.keys(JSON.parse(fs.readFileSync(path.join(pkg, '.mcp.json'), 'utf8')).mcpServers),
            denied: JSON.parse(fs.readFileSync(local, 'utf8')).deniedMcpServers, ignoreGone: !fs.existsSync(path.join(pkg, '.prettierignore')) };
    });
    assert.strictEqual(got.ran.code, 0);
    assert.deepStrictEqual(got.servers, ['mine'], 'the ledgered server left, the user\'s stays');
    assert.deepStrictEqual(got.denied, [{ serverName: 'mine' }], 'the stamp\'s deniedMcpServers row left, the user\'s stays');
    assert.ok(got.ignoreGone, 'the ignore file the stack made, holding only its block, is gone');
    assert.match(got.ran.out, /^remove-nested: pkg kept pkg\/\.mcp\.json - /m, 'the kept .mcp.json is named');
    assert.ok(got.same, 'no file outside the folder changed');
});

test('the guard allows a folder\'s own files, refuses a target whose folder is a link out, and never writes through a link', POSIX_ONLY, () =>
{
    const { guardFor, ledgerWithout } = require('../scripts/install/nested-guard.mts') as typeof import('../scripts/install/nested-guard.mts');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nested-guard-'));
    try
    {
        const nested = path.join(dir, 'pkg');
        fs.mkdirSync(path.join(nested, '.claude'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'top', 'skills'), { recursive: true });
        fs.symlinkSync(path.join(dir, 'top', 'skills'), path.join(nested, '.claude', 'skills'));
        fs.writeFileSync(path.join(dir, 'top', 'skills', 'x'), 'x');
        fs.writeFileSync(path.join(dir, 'top', 'f.json'), '{}');
        fs.symlinkSync(path.join(dir, 'top', 'f.json'), path.join(nested, '.claude', 'settings.json'));
        const guard = guardFor(nested);
        assert.ok(guard.canRemove(path.join(nested, '.claude', 'agents', 'x.md')), 'a file below the folder, here absent');
        assert.ok(guard.canWrite(path.join(nested, '.mcp.json')), 'a write in the folder itself');
        assert.ok(!guard.canRemove(path.join(nested, '.claude', 'skills', 'x')), 'an item below a linked folder');
        assert.ok(!guard.canWrite(path.join(nested, '.claude', 'settings.json')), 'a write through a linked file');
        assert.ok(guard.canRemove(path.join(nested, '.claude', 'settings.json')), 'a linked file is only unlinked');
        const ledger = { env: { 'a.json': { K: 'h' }, 'b.json': { K: 'h' } }, deny: [{ file: 'a.json', entry: 'e' }], hooks: [{ file: 'b.json', hook: 'h', id: 'i' }], settings: {} };
        const left = ledgerWithout(ledger, ['a.json']);
        assert.deepStrictEqual([Object.keys(left.env ?? {}), left.deny?.length, left.hooks?.length], [['b.json'], 0, 1]);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a joined child that lost its .git is no project row: plan prints it only as nested, the cascade counts it nested and never runs the installer there', POSIX_ONLY, () =>
{
    const got = seedRun(['install', 'install'], SELECTION, {
        plugins: PLUGINS, env: COPY_ROUTE, source: SOURCE, cwds: ['repo', 'repo/pkg'], prepare: layOutNested,
        inspect(repo)
        {
            const work = path.dirname(repo);
            const pkg = path.join(repo, 'pkg');
            const run = (args: string[], cwd = repo) => { const g = spawnSync(process.execPath, [WORKSPACE, ...args], { cwd, env: sandboxEnv(work), encoding: 'utf8' }); return { code: g.status, out: String(g.stdout || '') }; };
            const joined = run(['join', '--root', 'pkg', '--answer', 'join']);
            fs.rmSync(path.join(pkg, '.git'), { recursive: true, force: true });
            const stamp = path.join(pkg, '.claude', 'alfred-code.stamp');
            const before = fs.readFileSync(stamp, 'utf8');
            const plan = run(['plan', '--root', '.', '--rescan', '--source', SOURCE]);
            const cascade = run(['cascade', '--root', '.', '--source', SOURCE, '--answers', path.join(work, 'none.json')]);
            return { joined, plan, cascade, stampSame: fs.readFileSync(stamp, 'utf8') === before };
        },
    }).result;
    assert.strictEqual(got.joined.code, 0);
    assert.match(got.plan.out, /^nested: pkg$/m);
    assert.doesNotMatch(got.plan.out, /^project: pkg\t/m);
    assert.match(got.plan.out, /^workspace-plan: 1 projects$/m);
    assert.match(got.cascade.out, /^cascade: pkg\tnested$/m);
    assert.match(got.cascade.out, /^cascade: pkg is part of this repository now - not updated; \/alfred-code:update offers to remove its install$/m);
    assert.doesNotMatch(got.cascade.out, /^!! /m);
    assert.match(got.cascade.out, /^cascade: done 0 updated, 0 failed, 0 skipped, 1 nested$/m);
    assert.ok(got.stampSame, 'no installer ran in the folder');
});

// Cursor rule files (Task 7): the nested install's `.mdc` copies go with it, and nothing outside its folder is touched.
const CURSOR_AGENTS = ['--agents', 'claude,cursor'];
const mdcNames = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.mdc')).sort() : []);

test('remove-nested: the nested install\'s recorded .mdc copies and its .cursor/rules folder go, a user file stays', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const rules = path.join(repo, 'pkg', '.cursor', 'rules');
        const copies = mdcNames(rules);
        fs.writeFileSync(path.join(rules, 'mine.mdc'), '# mine\n');
        const rootCursor = treeHash(path.join(repo, '.cursor'), repo);
        const exclude = hashOf(path.join(repo, '.git', 'info', 'exclude'));
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return {
            ran, copies, left: mdcNames(rules),
            rootSame: JSON.stringify(treeHash(path.join(repo, '.cursor'), repo)) === JSON.stringify(rootCursor),
            rootHadCopies: mdcNames(path.join(repo, '.cursor', 'rules')).length,
            excludeSame: hashOf(path.join(repo, '.git', 'info', 'exclude')) === exclude,
            stampGone: !fs.existsSync(path.join(repo, 'pkg', '.claude', 'alfred-code.stamp')),
        };
    }, CURSOR_AGENTS);
    assert.ok(got.copies.length >= 1, 'the nested install wrote copies');
    assert.deepStrictEqual(got.left, ['mine.mdc']);
    assert.strictEqual(got.ran.code, 0, got.ran.out);
    assert.match(got.ran.out, /^remove-nested: done pkg$/m);
    assert.ok(got.stampGone);
    assert.ok(got.rootHadCopies >= 1 && got.rootSame, 'the root\'s own .cursor/rules is unchanged');
    assert.ok(got.excludeSame, 'the repository\'s exclude file is unchanged');
});

test('remove-nested: with no user file the .cursor/rules and .cursor folders the install made are gone too', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, rules: fs.existsSync(path.join(repo, 'pkg', '.cursor', 'rules')), cursor: fs.existsSync(path.join(repo, 'pkg', '.cursor')), root: mdcNames(path.join(repo, '.cursor', 'rules')).length };
    }, CURSOR_AGENTS);
    assert.strictEqual(got.ran.code, 0, got.ran.out);
    assert.strictEqual(got.rules, false);
    assert.strictEqual(got.cursor, false);
    assert.ok(got.root >= 1, 'the root keeps its own');
    assert.match(got.ran.out, /^remove-nested: done pkg$/m);
});

test('remove-nested: a link at the nested .cursor/rules removes nothing behind it', POSIX_ONLY, () =>
{
    const got = withNested((repo, run, work) =>
    {
        const rules = path.join(repo, 'pkg', '.cursor', 'rules');
        const elsewhere = path.join(work, 'elsewhere');
        fs.renameSync(rules, elsewhere);
        fs.symlinkSync(elsewhere, rules);
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, behind: mdcNames(elsewhere).length };
    }, CURSOR_AGENTS);
    assert.ok(got.behind >= 1, 'the files behind the link stay');
    assert.match(got.ran.out, /^remove-nested: pkg kept pkg\/\.cursor\/rules - it is a link/m);
});

test('remove-nested: a local nested install names its exclude pairs and leaves the file', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const stamp = path.join(repo, 'pkg', '.claude', 'alfred-code.stamp');
        fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^scope: .*$/m, 'scope: local'));
        const names = mdcNames(path.join(repo, 'pkg', '.cursor', 'rules')).map((f) => f.slice(0, -'.mdc'.length));
        const file = path.join(repo, '.git', 'info', 'exclude');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, names.map((n) => `# alfred-code: a local install's Cursor rule file\n/pkg/.cursor/rules/${n}.mdc\n`).join(''));
        const before = hashOf(file);
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, names, same: hashOf(file) === before };
    }, CURSOR_AGENTS);
    assert.ok(got.names.length >= 1);
    assert.ok(got.same, 'the exclude file is byte for byte as it was');
    for (const n of got.names) assert.ok(got.ran.out.includes(`exclude line left: /pkg/.cursor/rules/${n}.mdc in .git/info/exclude - the file is gone; remove the line by hand`), n);
});

// Fix round 1.
test('remove-nested: the stack\'s own .cursor/.gitignore goes with the folder it made, a changed one stays', POSIX_ONLY, () =>
{
    const own = withNested((repo, run) =>
    {
        fs.writeFileSync(path.join(repo, 'pkg', '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, cursor: fs.existsSync(path.join(repo, 'pkg', '.cursor')) };
    }, CURSOR_AGENTS);
    assert.strictEqual(own.ran.code, 0, own.ran.out);
    assert.strictEqual(own.cursor, false, 'the stack\'s .gitignore and the folder are both gone');
    const mine = withNested((repo, run) =>
    {
        fs.writeFileSync(path.join(repo, 'pkg', '.cursor', '.gitignore'), 'mine\n');
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, kept: fs.readFileSync(path.join(repo, 'pkg', '.cursor', '.gitignore'), 'utf8') };
    }, CURSOR_AGENTS);
    assert.strictEqual(mine.kept, 'mine\n');
});

test('remove-nested: a link at .cursor removes nothing behind it, not even a stack .gitignore', POSIX_ONLY, () =>
{
    const got = withNested((repo, run, work) =>
    {
        const cursor = path.join(repo, 'pkg', '.cursor');
        const elsewhere = path.join(work, 'elsewhere');
        fs.renameSync(cursor, elsewhere);
        fs.writeFileSync(path.join(elsewhere, '.gitignore'), CURSOR_VERSIONING_IGNORE);
        fs.symlinkSync(elsewhere, cursor);
        const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
        return { ran, behind: fs.readdirSync(elsewhere).sort(), linked: fs.lstatSync(cursor).isSymbolicLink() };
    }, CURSOR_AGENTS);
    assert.ok(got.behind.includes('.gitignore'), 'the file behind the link stays');
    assert.ok(got.behind.includes('rules'), 'the folder behind the link keeps its rules folder');
    assert.strictEqual(got.linked, true);
});

// Task 8, carried item (a): a .cursor the stack made that cannot be removed is a failure, so the stamp stays and the run says so.
test('remove-nested: a .cursor that cannot be removed fails the run and keeps the stamp', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const got = withNested((repo, run) =>
    {
        const pkg = path.join(repo, 'pkg');
        fs.chmodSync(pkg, 0o555);
        try
        {
            const ran = run(['remove-nested', '--root', '.', '--path', 'pkg']);
            return { ran, stamp: fs.existsSync(path.join(pkg, '.claude', 'alfred-code.stamp')), cursor: fs.existsSync(path.join(pkg, '.cursor')) };
        }
        finally { fs.chmodSync(pkg, 0o755); }
    }, CURSOR_AGENTS);
    assert.strictEqual(got.cursor, true, 'the folder could not go');
    assert.strictEqual(got.stamp, true, 'the stamp stays so a second run can finish');
    assert.notStrictEqual(got.ran.code, 0, got.ran.out);
    assert.match(got.ran.out, /\.cursor could not be removed \(EACCES\)/);
});

test('remove-nested: a .cursor/rules that is a file reads as not a folder, and a local install\'s lines are still named', POSIX_ONLY, () =>
{
    const got = withNested((repo, run) =>
    {
        const stamp = path.join(repo, 'pkg', '.claude', 'alfred-code.stamp');
        fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^scope: .*$/m, 'scope: local'));
        const rules = path.join(repo, 'pkg', '.cursor', 'rules');
        const names = mdcNames(rules).map((f) => f.slice(0, -'.mdc'.length));
        fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), names.map((n) => `# alfred-code: a local install's Cursor rule file\n/pkg/.cursor/rules/${n}.mdc\n`).join(''));
        fs.rmSync(rules, { recursive: true });
        fs.writeFileSync(rules, 'a file\n');
        return { ran: run(['remove-nested', '--root', '.', '--path', 'pkg']), names };
    }, CURSOR_AGENTS);
    assert.ok(got.names.length >= 1);
    assert.doesNotMatch(got.ran.out, /cursor rules failed/);
    assert.match(got.ran.out, /^remove-nested: pkg kept pkg\/\.cursor\/rules - it is not a folder/m);
    for (const n of got.names) assert.ok(got.ran.out.includes(`exclude line left: /pkg/.cursor/rules/${n}.mdc`), n);
});
