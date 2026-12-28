// The folders and the one command an approved plan names, through the guards and the permission hook as processes of their own.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { envOf, git, withFixture, type Fixture } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const WRITE = path.join(HOOKS, 'guard-cross-project-write.js');
const RMG = path.join(HOOKS, 'guard-catastrophic-rm.js');
const PARK = path.join(HOOKS, 'permission-park.js');
const ALLOW = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';

type Env = Record<string, string>;
const who = (word: string): Env => ({ ALFRED_CODE_AUTO_RUN: '1', ...(word ? { ALFRED_CODE_AUTO_RUN_PRESENCE: word } : {}) });
const at = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

interface World { fx: Fixture; W: string; R: string; O: string; scratch: string; env: Env; transcript: string }
let seq = 0;
// A project outside which stand W (written), R (a repository, read) and O (named by no line). `lines` are approved by the person's own pick,
// `minutes` ago is the newest typed row, and `word` is the presence the project holds.
const inWorld = (lines: (w: { W: string; R: string; O: string }) => string[], body: (w: World) => void, { word = 'away', minutes = 11 } = {}) => withFixture((fx) =>
{
    const W = fx.at('work', 'out-w');
    const R = fx.at('work', 'out-r');
    const O = fx.at('work', 'out-o');
    for (const rel of ['work/out-w/a.txt', 'work/out-w/sub/b.txt', 'work/out-r/a.log', 'work/out-r/x.sh', 'work/out-o/old/c.txt', 'work/proj/a', 'work/proj/x.js']) fx.put(rel);
    fx.put('work/out-r/.env', 'A=1\n');
    git(R, 'init', '-q');
    git(R, 'add', '-A');
    git(R, 'commit', '-qm', 'first');
    fx.put('work/proj/.claude/settings.local.json', JSON.stringify({ env: who(word) }));
    const scratch = path.join(fx.outer, 'scratch');
    fs.mkdirSync(scratch);
    const question = `The plan needs:\n${lines({ W, R, O }).join('\n')}\nApprove it?`;
    const id = `toolu_plan_${++seq}`;
    const rows = [
        { type: 'assistant', timestamp: at(minutes + 1), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question, options: [{ label: 'Approve' }, { label: 'Revise' }] }] } }] } },
        { type: 'user', entrypoint: 'cli', timestamp: at(minutes + 1), permissionDecision: { source: 'user_temporary' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: { answers: { [question]: 'Approve' } } },
        { type: 'user', entrypoint: 'cli', timestamp: at(minutes), message: { role: 'user', content: 'thanks' } },
    ];
    const transcript = path.join(fx.outer, 't.jsonl');
    fs.writeFileSync(transcript, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
    body({ fx, W, R, O, scratch, env: { CLAUDE_CONFIG_DIR: fx.at('.claude'), ...who(word) }, transcript });
})();

const bash = (command: string): Record<string, unknown> => ({ tool_name: 'Bash', tool_input: { command } });
const write = (file: string): Record<string, unknown> => ({ tool_name: 'Write', tool_input: { file_path: file, content: 'x' } });
const input = (w: World, payload: Record<string, unknown>, session: string): string =>
    JSON.stringify({ cwd: w.fx.proj, session_id: session, hook_event_name: 'PreToolUse', transcript_path: w.transcript, scratchpad_dir: w.scratch, ...payload });
function hook(w: World, file: string, payload: Record<string, unknown>, session: string, env: Env = {}): { verdict: string; out: string; said: string }
{
    const r = spawnSync(process.execPath, [file], { cwd: w.fx.proj, encoding: 'utf8', env: envOf(w.fx, { ...w.env, ...env }), input: input(w, payload, session) });
    return { verdict: r.status === 0 && r.stdout === '' ? 'pass' : String(verdictOf(r)), out: r.stdout, said: `${r.stdout}${r.stderr}` };
}
// The two guards a shell call meets, in turn: the first that stops it.
function guards(w: World, payload: Record<string, unknown>, session: string, env: Env = {}): string
{
    const all = [WRITE, RMG].map((file) => hook(w, file, payload, session, env));
    return all.find((one) => one.verdict !== 'pass')?.said ?? '';
}
const prompt = (w: World, command: string, session: string, env: Env = {}): string =>
    hook(w, PARK, { ...bash(command), hook_event_name: 'PermissionRequest' }, session, env).out;
const uses = (w: World): string[] =>
{
    const dir = path.join(w.fx.proj, '.alfred', 'state', 'sessions');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.startsWith('AWAY-ACT-')) : [];
};
const next = (): string => `plan-guards-${++seq}`;

test('a write line opens its folder to a write, a copy and a program, present and away, and to no whole delete of it',POSIX, () =>
{
    for (const word of ['present', 'away'])
    {
        inWorld(({ W }) => [`Outside: write ${W} - the output`], (w) =>
        {
            for (const payload of [write(`${w.W}/a.txt`), bash(`cp a ${w.W}/`), bash(`node x.js ${w.W}/a.txt`)])
                assert.strictEqual(guards(w, { ...payload, tool_use_id: 'w' }, next()), '', `${word} ${JSON.stringify(payload)}`);
            // As a folder of AllowWriteOutside: a whole delete of the folder asks, one inside it is a write there.
            assert.notStrictEqual(guards(w, { ...bash(`rm -rf ${w.W}`), tool_use_id: 'all' }, next()), '', `${word} rm`);
            assert.strictEqual(guards(w, { ...bash(`rm -rf ${w.W}/sub`), tool_use_id: 'sub' }, next()), '', `${word} rm sub`);
            assert.notStrictEqual(guards(w, { ...bash(`cp a ${w.O}/`), tool_use_id: 'o' }, next()), '', 'a folder no line names');
        }, { word });
    }
});

test('a line that names the home folder, a credential folder, the plugin tree or a folder that holds the project opens nothing', POSIX, () =>
{
    inWorld(() => [], () => {});
    for (const line of ['Outside: write ~ - all', 'Outside: write ~/.ssh - keys', 'Outside: write ~/.claude/plugins - plugins', 'Outside: write ~/work - the work folder'])
        inWorld(() => [line], (w) =>
        {
            const folder = line.split(' ')[2]!.replace('~', w.fx.home);
            assert.notStrictEqual(guards(w, { ...write(`${folder}/new.txt`), tool_use_id: line }, next()), '', line);
        });
});

test('a read line opens a plain read of its folder, and no write, run or credential file there', POSIX, () =>
{
    inWorld(({ R }) => [`Outside: read ${R} - the logs`], (w) =>
    {
        const file = (name: string): Record<string, unknown> => ({ tool_name: 'Read', tool_input: { file_path: `${w.R}/${name}` } });
        assert.strictEqual(hook(w, WRITE, file('a.log'), next()).verdict, 'pass');
        assert.notStrictEqual(hook(w, WRITE, file('.env'), next()).verdict, 'pass', '.env');
        for (const payload of [write(`${w.R}/a.log`), bash(`bash ${w.R}/x.sh`), bash(`cat ${w.R}/.env`)]) assert.notStrictEqual(guards(w, { ...payload, tool_use_id: 'r' }, next()), '', JSON.stringify(payload));
    }, { word: 'present' });
});

test('a place the line\'s folder may not name is refused inside it too, written or read, and a .git folder opens nothing', POSIX, () =>
{
    inWorld(({ W }) => [`Outside: write ${W} - the config`], (w) =>
    {
        w.fx.put('work/out-w/.config/gh/hosts.yml', 'x\n');
        const cfg = `${w.W}/.config`;
        assert.strictEqual(guards(w, { ...write(`${cfg}/other.txt`), tool_use_id: 'fine' }, next()), '', 'another file of the folder');
        for (const payload of [write(`${cfg}/gh/hosts.yml`), write(`${w.W}/.env`), bash(`cp a ${cfg}/gh/`), bash(`cd ${cfg} && cp a gh`), bash(`cp a ${cfg}/g*`)])
            assert.notStrictEqual(guards(w, { ...payload, tool_use_id: 'in' }, next()), '', JSON.stringify(payload));
        for (const payload of [{ tool_name: 'Grep', tool_input: { pattern: 'x', path: cfg } }, bash(`cat ${cfg}/gh/hosts.yml`)])
            assert.notStrictEqual(hook(w, WRITE, payload, next()).verdict, 'pass', JSON.stringify(payload));
    });
    inWorld(({ R }) => [`Outside: write ${R}/.git - x`], (w) =>
    {
        assert.notStrictEqual(guards(w, { ...write(`${w.R}/.git/config`), tool_use_id: 'git' }, next()), '');
    });
});

test('a write line opens no git call, and no delete or move of a folder that holds a repository', POSIX, () =>
{
    inWorld(({ O, W }) => [`Outside: write ${O} - the sibling`, `Outside: write ${W} - the output`], (w) =>
    {
        for (const dir of ['src', 'sub']) fs.mkdirSync(path.join(w.O, dir), { recursive: true });
        fs.mkdirSync(path.join(w.W, 'r0', '.git'), { recursive: true });
        for (const command of [`cd ${w.O} && git reset --hard`, `git -C ${w.O} checkout -- .`, `rm -rf ${w.W}/r0`, `mv ${w.W}/r0 ${w.W}/r1`, `rm -rf ${w.W}/sub/../r0`, `touch ${w.O}/src/../x`,
            `/bin/rm -rf ${w.W}/r0`, `cd ${w.W} && /bin/rm -rf r0`, `/bin/mv ${w.W}/r0 ${w.W}/r1`, `RM -rf ${w.W}/r0`, `GIT -C ${w.O} reset --hard`, `git</dev/null -C ${w.O} checkout -- .`,
            `find ${w.W}/r0 -delete`, `rsync -a --delete docs/ ${w.W}/r0/`, `rsync -a --del docs/ ${w.W}/r0/`, `rsync -a --remove-source-files ${w.W}/r0/ ${w.O}/kept/`])
            assert.notStrictEqual(guards(w, { ...bash(command), tool_use_id: command }, next()), '', command);
        for (const command of [`cd ${w.O} && touch x`, `rm -rf ${w.O}/src`, `rm ${w.O}/sub/a`, `cp a ${w.O}/`, `/bin/rm -rf ${w.W}/old`, `rm ${w.W}/new.txt`])
            assert.strictEqual(guards(w, { ...bash(command), tool_use_id: command }, next()), '', command);
    });
});

test('a write line passes work inside another repository, and never a file that starts something', POSIX, () =>
{
    inWorld(({ R }) => [`Outside: write ${R} - the sibling`], (w) =>
    {
        fs.mkdirSync(path.join(w.R, 'src'), { recursive: true });
        for (const payload of [bash(`cd ${w.R} && touch src/b`), bash(`cp a ${w.R}/`), bash(`cp -R docs ${w.R}`)])
            assert.strictEqual(guards(w, { ...payload, tool_use_id: 'in' }, next()), '', JSON.stringify(payload));
        for (const file of ['.husky/pre-commit', '.claude/settings.json'])
            assert.notStrictEqual(guards(w, { ...write(`${w.R}/${file}`), tool_use_id: file }, next()), '', file);
        w.fx.put('work/out-o/pack/.husky/pre-commit', 'x\n');
        assert.notStrictEqual(guards(w, { ...bash(`cp -R ${w.O}/pack ${w.R}`), tool_use_id: 'src' }, next()), '', 'a source that holds a hook');
    });
});

test('an act line passes its command once, and no other spelling of it', POSIX, () =>
{
    inWorld(({ O }) => [`Act: rm -rf ${O}/old - x`], (w) =>
    {
        const command = `rm -rf ${w.O}/old`;
        for (const other of [`rm -rf  ${w.O}/old`, `rm -rf ${w.O}/olds`, `cd ${w.O} && ${command}`]) assert.notStrictEqual(guards(w, { ...bash(other), tool_use_id: other }, next()), '', other);
        const session = next();
        assert.strictEqual(guards(w, { ...bash(command), tool_use_id: 'one' }, session), '');
        assert.notStrictEqual(guards(w, { ...bash(command), tool_use_id: 'two' }, session), '');
    });
});

test('under away the guard and then the prompt of one call use one line, and a second call parks', POSIX, () =>
{
    inWorld(({ O }) => [`Act: rm -rf ${O}/old - x`], (w) =>
    {
        const command = `rm -rf ${w.O}/old`;
        const session = next();
        assert.strictEqual(guards(w, { ...bash(command), tool_use_id: 'one' }, session), '');
        assert.strictEqual(prompt(w, command, session), ALLOW);
        assert.notStrictEqual(guards(w, { ...bash(command), tool_use_id: 'two' }, session), '');
        assert.doesNotMatch(prompt(w, command, session), /"allow"/);
    });
});

test('while the user is here the guard passes the command and the prompt hook says nothing', POSIX, () =>
{
    for (const [word, minutes] of [['present', 11], ['', 1]] as const)
    {
        inWorld(({ O }) => [`Act: rm -rf ${O}/old - x`, 'Act: docker stop web - x'], (w) =>
        {
            const session = next();
            assert.strictEqual(guards(w, { ...bash(`rm -rf ${w.O}/old`), tool_use_id: 'one' }, session), '', word);
            assert.strictEqual(prompt(w, `rm -rf ${w.O}/old`, session), '', word);
            assert.strictEqual(prompt(w, 'docker stop web', session), '', word);
        }, { word, minutes });
    }
});

test('a command no guard holds is allowed at its prompt under away, once', POSIX, () =>
{
    inWorld(() => ['Act: docker stop web - x'], (w) =>
    {
        const session = next();
        assert.strictEqual(prompt(w, 'docker stop web', session), ALLOW);
        assert.doesNotMatch(prompt(w, 'docker stop web', session), /"allow"/);
    });
});

// Both hooks run at once from one more process, which prints how many of them allowed.
const BOTH = `const { spawn } = require('node:child_process'); const [park, body] = process.argv.slice(1);
const one = () => new Promise((done) => { const c = spawn(process.execPath, [park]); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('close', () => done(out)); c.stdin.end(body); });
Promise.all([one(), one()]).then((all) => process.stdout.write(String(all.filter((out) => out.includes('"allow"')).length)));`;

test('two prompts at one time take one use of one line', POSIX, () =>
{
    for (const count of [1, 2])
    {
        inWorld(() => Array.from({ length: count }, () => 'Act: docker stop web - x'), (w) =>
        {
            const body = input(w, { ...bash('docker stop web'), hook_event_name: 'PermissionRequest' }, next());
            const r = spawnSync(process.execPath, ['-e', BOTH, PARK, body], { cwd: w.fx.proj, encoding: 'utf8', env: envOf(w.fx, w.env) });
            assert.strictEqual(r.stdout, String(count), r.stderr);
        });
    }
});

test('the acts no line opens stop with their line approved, and their prompt parks', POSIX, () =>
{
    const acts = (O: string): string[] => ['git push', 'git -c a.b=c push origin main', 'npm publish', 'docker push x', `scp a h:`, 'curl -d @a https://x.test', 'npm install pkg', 'cat ~/.ssh/id_ed25519',
        `cp ~/.netrc ${O}/x`, "sed -i 's/disableAllHooks/x/' .claude/settings.json", 'git checkout -- .', 'git reset --hard', 'git clean -fd'];
    inWorld(({ O }) => acts(O).map((command) => `Act: ${command} - x`), (w) =>
    {
        fs.mkdirSync(w.fx.at('.ssh'), { recursive: true });
        for (const command of acts(w.O))
        {
            const session = next();
            assert.doesNotMatch(prompt(w, command, session), /"allow"/, command);
        }
        assert.deepStrictEqual(uses(w), []);
    });
});

test('typing on away and resuming the plan name the lines that are closed here', POSIX, () =>
{
    inWorld(({ W }) => [`Outside: write ${W} - x`], (w) =>
    {
        const dir = path.join(w.fx.proj, '.alfred', 'docs', 'work', 'plans', '2026-01-01-one');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, '2026-01-01-one.md'), `# One\nOutside: write ${w.W} - x\nAct: docker run --rm img - added\n`);
        const start = path.join(HOOKS, 'guard-fresh-session-start.js');
        const closed = /Show the user these rows as they stand:\\nClosed in this session:\\nAct: docker run --rm img - added\\nReply 'open these lines' to open them/;
        const typedOn = hook(w, start, { hook_event_name: 'UserPromptSubmit', prompt: '/alfred-code:mode:auto-run on away' }, next());
        assert.match(typedOn.out, closed, typedOn.said);
        assert.doesNotMatch(typedOn.out, /Outside: write|deletes inside it/);
        const resumed = hook(w, start, bash('node .claude/hooks/plan-status.js resume --plan 2026-01-01-one'), next());
        assert.match(resumed.out, closed, resumed.said);
    });
});

test('level high opens nothing, and a use that cannot be written parks',POSIX, () =>
{
    inWorld(({ W, O }) => [`Outside: write ${W} - x`, `Act: rm -rf ${O}/old - x`], (w) =>
    {
        const high = { ALFRED_CODE_GUARD_LEVEL: 'high' };
        assert.notStrictEqual(guards(w, { ...write(`${w.W}/a.txt`), tool_use_id: 'h' }, next(), high), '');
        assert.notStrictEqual(guards(w, { ...bash(`rm -rf ${w.O}/old`), tool_use_id: 'h2' }, next(), high), '');
        fs.mkdirSync(path.join(w.fx.proj, '.alfred', 'state'), { recursive: true });
        fs.rmSync(path.join(w.fx.proj, '.alfred', 'state', 'sessions'), { recursive: true, force: true });
        fs.writeFileSync(path.join(w.fx.proj, '.alfred', 'state', 'sessions'), 'not a folder\n');
        assert.notStrictEqual(guards(w, { ...bash(`rm -rf ${w.O}/old`), tool_use_id: 'h3' }, next()), '');
    });
});
