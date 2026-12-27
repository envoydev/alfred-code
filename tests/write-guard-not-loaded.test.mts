// Where the write guard's code or a shared reader does not load, its entry judges by itself: what is plainly inside the
// project, or only reads, passes, and the rest asks. So the repair stays reachable and a broken install locks nobody out.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { bash, fixture, readTool, session, write, type Fixture } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const ENTRY = 'guard-cross-project-write.js';
type Call = Record<string, unknown>;
// name, call, the verdict of a whole install, the verdict where the guard did not load
type Row = [string, Call, string, string];

const slash = (file: string): string => file.replace(/\\/g, '/');
function rows(fx: Fixture): Row[]
{
    const inside = path.join(fx.proj, 'new', 'file.txt');
    const outside = path.join(fx.other, 'f.txt');
    fs.writeFileSync(path.join(fx.proj, 'here.txt'), 'x\n');
    fs.symlinkSync(fx.other, path.join(fx.proj, 'away'), 'junction');
    return [
        ['a Write inside', write(inside), '0', '0'],
        ['a Write outside', write(outside), 'ask', 'ask'],
        ['a Write through a link that leads outside', write(path.join(fx.proj, 'away', 'f.txt')), 'ask', 'ask'],
        ['a Read inside', readTool(path.join(fx.proj, 'here.txt')), '0', '0'],
        ['ls', bash('ls'), '0', '0'],
        ['ls redirected outside', bash('ls > ../x'), 'ask', 'ask'],
        ['ls and then rm', bash('ls; rm x'), '0', 'ask'],
        ['git diff writing outside', bash('git diff --output=../x'), '0', 'ask'],
        ['git log', bash('git log --oneline -3'), '0', '0'],
        ['the repair', bash('claude plugin update alfred-code@envoydev'), '0', 'ask'],
        ['a seat\'s Write outside', { ...write(outside), agent_id: 'a1' }, 'deny', 'deny'],
        ['a Write with no path', { tool_name: 'Write', tool_input: { content: 'y\n' } }, '0', 'ask'],
    ];
}

// The routes a call goes through: the entry straight, and the dispatcher of its tool.
const routes = (call: Call): string[] => [ENTRY, call['tool_name'] === 'Bash' ? 'shell-guards.js' : 'file-guards.js'];
function ran(fx: Fixture, hooks: string, entry: string, sid: string, call: Call | string): ReturnType<typeof spawnSync>
{
    return spawnSync(process.execPath, [path.join(hooks, entry)], {
        cwd: fx.proj, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, CLAUDE_PROJECT_DIR: fx.proj },
        input: typeof call === 'string' ? call : JSON.stringify({ cwd: slash(fx.proj), session_id: sid, hook_event_name: 'PreToolUse', ...call }),
    });
}

function copied(): string
{
    const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')));
    fs.cpSync(HOOKS, path.join(tree, 'stack', 'hooks'), { recursive: true });
    fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
    return path.join(tree, 'stack', 'hooks');
}

test('a whole install judges the table as ever', () =>
{
    const fx = fixture();
    const s = session(fx, [], { auto: false, prompt: 'go on' });
    for (const [name, call, whole] of rows(fx))
        for (const entry of routes(call))
            assert.strictEqual(String(verdictOf(ran(fx, HOOKS, entry, s.sid, call))), whole, `${name} through ${entry}`);
});

const THROWS = 'throw new Error("x");\n';
const COMMAND = 'guard-cross-project-write-command.mts';
const BREAKS: [string, string][] = [
    ...['absent', 'empty', 'cut', 'throwing'].map((how): [string, string] => [COMMAND, how]),
    ...['shell-writes.mts', 'hook-prelude.mts'].flatMap((file) => ['absent', 'empty', 'throwing'].map((how): [string, string] => [file, how])),
];
for (const [file, how] of BREAKS)
    test(`${file} ${how}: the entry judges with no helper`, () =>
    {
        const hooks = copied();
        const target = path.join(hooks, file);
        if (how === 'absent') fs.rmSync(target);
        else if (how === 'cut') fs.writeFileSync(target, fs.readFileSync(target).subarray(0, Math.floor(fs.statSync(target).size / 2)));
        else fs.writeFileSync(target, how === 'empty' ? '' : THROWS);
        const fx = fixture();
        const s = session(fx, [], { auto: false, prompt: 'go on' });
        const got: string[] = [];
        const want: string[] = [];
        // An EMPTY reader imports with nothing in it, and the secret guard beside this one then holds every call of a
        // dispatcher by its own fallback. So there a dispatcher is only checked to let no held call pass.
        const othersHold = how === 'empty' && file !== COMMAND;
        for (const [name, call, , broken] of rows(fx))
            for (const entry of routes(call))
            {
                const one = String(verdictOf(ran(fx, hooks, entry, s.sid, call)));
                if (othersHold && entry !== ENTRY)
                {
                    if (broken !== '0') assert.notStrictEqual(one, '0', `${name} through ${entry}`);
                    continue;
                }
                got.push(`${name} through ${entry}: ${one}`);
                want.push(`${name} through ${entry}: ${broken}`);
            }
        assert.deepStrictEqual(got, want);
        const asked = String(ran(fx, hooks, ENTRY, s.sid, bash('ls; rm x')).stdout);
        assert.match(asked, /did not load[^"]*update/);
        assert.strictEqual(ran(fx, hooks, ENTRY, s.sid, 'not json').status, 2, 'a payload nobody can read');
    });

test('a command passes a broken install only where it is one plain command that reads', () =>
{
    const hooks = copied();
    fs.rmSync(path.join(hooks, COMMAND));
    const fx = fixture();
    const s = session(fx, [], { auto: false, prompt: 'go on' });
    const verdict = (call: Call): string => String(verdictOf(ran(fx, hooks, ENTRY, s.sid, call)));
    fs.symlinkSync(fx.other, path.join(fx.proj, 'away'), 'junction');
    for (const command of ['pwd', 'cat a.txt', 'head -5 a', 'tail a', 'grep "a b" c', 'rg foo', 'wc -l a', 'git status', 'git diff --stat', 'git show HEAD', 'ls -la x'])
        assert.strictEqual(verdict(bash(command)), '0', command);
    for (const command of ['find . -delete', 'sed -i s/a/b/ x', 'ls && rm x', 'ls | sh', 'ls &', 'cat < a', 'cat `x`', 'cat $(x)', 'cat $X', 'ls (x)', 'ls {a,b}', 'ls\nrm x',
        'git log --output x', 'git diff --outpu=../x', 'git diff "--out"put=../x', 'git -C .. status', 'git commit -m x', 'rg --pre=sh x', 'lsof', 'echo x', 'ls -la ../x', 'cat away/a'])
        assert.strictEqual(verdict(bash(command)), 'ask', command);
    for (const call of [{ tool_name: 'Write', tool_input: { file_path: '../x' } }, { tool_name: 'Write', tool_input: { file_path: '~/x' } },
        { tool_name: 'Write', tool_input: { file_path: 'away/../x' } }, { tool_name: 'Grep', tool_input: { pattern: 'a' } },
        { tool_name: 'Glob', tool_input: { path: '.', pattern: '../../*' } },
        { tool_name: 'mcp__fs__move_file', tool_input: { source: 'a', destination: slash(path.join(fx.other, 'a')) } }])
        assert.strictEqual(verdict(call), 'ask', JSON.stringify(call));
    const powershell = (command: string): Call => ({ tool_name: 'PowerShell', tool_input: { command } });
    // a `:` names a drive or a provider (`Env:`), or gives a flag its path
    for (const command of ['cat -Path:link.md', 'ls Env:', 'cat a,b']) assert.strictEqual(verdict(powershell(command)), 'ask', command);
    assert.strictEqual(verdict(powershell('cat a.txt')), '0', 'a PowerShell read inside');
    fs.symlinkSync(path.join(fx.other, 'none'), path.join(fx.proj, 'dangling'), 'junction');
    assert.strictEqual(verdict(write(path.join(fx.proj, 'dangling'))), 'ask', 'a link to nothing');
    assert.strictEqual(verdict({ tool_name: 'Grep', tool_input: { pattern: 'a', path: '.' } }), '0', 'a Grep inside');
});
