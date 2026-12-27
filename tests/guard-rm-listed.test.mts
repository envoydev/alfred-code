// A folder on the user's outside list (AllowWriteOutside in variables.json, ALFRED_CODE_ALLOW_WRITE_OUTSIDE) is protected from
// a WHOLE recursive delete as the project is (guard-catastrophic-rm-paths.mts setAnchors). Each row drives the hook as its own
// process; the command is read as text and never run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { appendedCopy } from '../scripts/seed-sandbox.mts';
import { realLong } from '../scripts/test-paths.mts';
import { putWorkspace } from './workspace-fixture.mts';

isolateHookSuite({ ownTmp: true });
const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-catastrophic-rm.js');
const KEY = 'AllowWriteOutside';
const ENV_KEY = 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE';

const BASE = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-listed-')));
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));
const slashed = (p: string): string => p.replace(/\\/g, '/');
const folder = (...parts: string[]): string =>
{
    const made = path.join(BASE, ...parts);
    fs.mkdirSync(made, { recursive: true });
    return slashed(made);
};
const HOME = folder('home');
const LISTED = folder('home', 'libs', 'shared');
folder('home', 'libs', 'shared', 'src');
const NEIGHBOUR = folder('home', 'libs', 'sharedx');
const LINK = slashed(path.join(BASE, 'way-in'));
fs.symlinkSync(path.join(BASE, 'home', 'libs', 'shared'), path.join(BASE, 'way-in'), 'junction');

let projects = 0;
// A throwaway project per case; `written` is the text of its variables.json, none where it is undefined.
function project(written?: string): string
{
    const dir = folder(`proj-${++projects}`);
    if (written !== undefined)
    {
        fs.mkdirSync(path.join(dir, '.alfred'));
        fs.writeFileSync(path.join(dir, '.alfred', 'variables.json'), written);
    }
    return dir;
}
const keyed = (entries: string[]): string => project(JSON.stringify({ [KEY]: entries }));

function runHook(dir: string, command: string, env: Record<string, string> = {}, { tool = 'Bash', seat = false, hook = HOOK, cwd = dir }: { tool?: string, seat?: boolean, hook?: string, cwd?: string } = {}): ReturnType<typeof spawnSync>
{
    const payload = { tool_name: tool, tool_input: { command }, session_id: 'rm-listed', cwd, hook_event_name: 'PreToolUse', ...(seat ? { agent_id: 'seat-1' } : {}) };
    return spawnSync(process.execPath, [hook], { input: JSON.stringify(payload), encoding: 'utf8', cwd, timeout: 60000, env: { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: dir, ...env } });
}
const judge = (dir: string, command: string, env: Record<string, string> = {}, tool: string = 'Bash', seat: boolean = false): unknown => verdictOf(runHook(dir, command, env, { tool, seat }));
const PASS = 0;
// a link named by itself: on Windows a remove can go through a junction
const BARE_LINK = process.platform === 'win32' ? 'ask' : PASS;
const asksBoth = (dir: string, command: string, env: Record<string, string> = {}, why: string = command): void =>
{
    assert.equal(judge(dir, command, env), 'ask', why);
    assert.equal(judge(dir, command, env, 'Bash', true), 'deny', `seat: ${why}`);
};

const whole = (listed: string): Array<[string, string]> => [
    ['Bash', `rm -rf ${listed}`],
    ['Bash', `rm -rf ${listed}/`],
    ['Bash', `rm -rf ${listed}/*`],
    ['Bash', `find ${listed} -delete`],
    ['Bash', `find ${listed} -type f -delete`],
    ['PowerShell', `Remove-Item -Recurse -Force ${listed}`],
    ['Bash', `python3 -c "import shutil; shutil.rmtree('${listed}')"`],
    ['Bash', `cd ${listed} && rm -rf ../${path.posix.basename(listed)}`],
];
const routes: Array<[string, () => { dir: string, env: Record<string, string> }]> = [
    ['the key', () => ({ dir: keyed([LISTED]), env: {} })],
    ['the variable', () => ({ dir: project(), env: { [ENV_KEY]: [NEIGHBOUR + '-other', LISTED].join(path.delimiter) } })],
    ['a ~ entry of the key', () => ({ dir: keyed(['~/libs/shared']), env: {} })],
    ['a ~ entry of the variable', () => ({ dir: project(), env: { [ENV_KEY]: '~/libs/shared' } })],
    ['an entry that is a link to the folder', () => ({ dir: project(), env: { [ENV_KEY]: LINK } })],
];
for (const [name, setUp] of routes)
{
    test(`a whole delete of a listed folder asks as the project's does: ${name}`, () =>
    {
        const { dir, env } = setUp();
        for (const [tool, command] of whole(LISTED))
        {
            assert.equal(judge(dir, command, env, tool), 'ask', `${tool}: ${command}`);
            assert.equal(judge(dir, command, env, tool, true), 'deny', `seat ${tool}: ${command}`);
        }
    });
}

test('a delete inside a listed folder, and beside it, passes', () =>
{
    const dir = keyed([LISTED]);
    for (const command of [`rm -rf ${LISTED}/dir`, `rm -rf ${LISTED}/build`, `find ${LISTED}/src -name '*.ts' -delete`, `rm -rf ${NEIGHBOUR}`, `rm -rf ${path.posix.dirname(LISTED)}/other`])
    {
        assert.equal(judge(dir, command), PASS, command);
        assert.equal(judge(dir, command, { [ENV_KEY]: LISTED }), PASS, `variable: ${command}`);
    }
});

test('no list, an empty one and a broken variables.json add no folder, and the project rows stand', () =>
{
    for (const [name, dir] of [['no variables.json', project()], ['an empty list', keyed([])], ['a broken variables.json', project(`{ "${KEY}": [`)], ['a key that is no list', project(JSON.stringify({ [KEY]: LISTED }))], ['a listed folder', keyed([LISTED])]] as const)
    {
        if (name !== 'a listed folder') assert.equal(judge(dir, `rm -rf ${LISTED}`, { [ENV_KEY]: '' }), PASS, name);
        assert.equal(judge(dir, `rm -rf ${dir}`), 'ask', `${name}: the project`);
        assert.equal(judge(dir, `rm -rf ${dir}`, {}, 'Bash', true), 'deny', `${name}: a seat on the project`);
        assert.equal(judge(dir, 'rm -rf dist'), PASS, `${name}: inside the project`);
    }
});

const EVERYDAY = (dir: string): string[] => ['rm -rf build', 'rm -rf ./dist', `rm -rf ${dir}/build`];

test('an entry inside the project adds no ask', () =>
{
    for (const route of ['key', 'variable'])
    {
        const dir = project();
        const entries = [`${dir}/build`, `${dir}/dist`];
        const env: Record<string, string> = {};
        if (route === 'key') { fs.mkdirSync(path.join(dir, '.alfred')); fs.writeFileSync(path.join(dir, '.alfred', 'variables.json'), JSON.stringify({ [KEY]: entries })); }
        else env[ENV_KEY] = entries.join(path.delimiter);
        for (const command of EVERYDAY(dir)) assert.equal(judge(dir, command, env), PASS, `${route}: ${command}`);
        assert.equal(judge(dir, `rm -rf ${dir}`, env), 'ask', `${route}: the project`);
    }
});

test('the project itself and a folder that holds it, listed, ask as before', () =>
{
    const dir = project();
    for (const entry of [dir, slashed(BASE)]) assert.equal(judge(dir, `rm -rf ${entry}`, { [ENV_KEY]: entry }), 'ask', entry);
});

test('a relative entry under the project adds no ask, and one in the key is no folder', () =>
{
    const dir = project();
    for (const command of EVERYDAY(dir)) assert.equal(judge(dir, command, { [ENV_KEY]: ['build', './dist'].join(path.delimiter) }), PASS, command);
    const relative = keyed([slashed(path.relative(path.join(BASE, 'proj-x'), LISTED))]);
    assert.equal(judge(relative, `rm -rf ${LISTED}`), PASS, 'the key');
});

test('a relative entry of the variable is read against the hook\'s own folder, as the outside guard reads it', () =>
{
    const dir = project();
    const env = { [ENV_KEY]: path.relative(dir, LISTED) };
    for (const command of [`rm -rf ${LISTED}`, `find ${LISTED} -delete`]) asksBoth(dir, command, env);
    const elsewhere = folder('home', 'libs');
    assert.equal(verdictOf(runHook(dir, `rm -rf ${LISTED}`, { [ENV_KEY]: 'shared' }, { cwd: elsewhere })), 'ask', 'the hook runs beside the folder');
});

test('a link that leads to a listed folder is removed as a link; its content asks', () =>
{
    const dir = project();
    folder(path.basename(dir), 'node_modules');
    fs.symlinkSync(path.join(BASE, 'home', 'libs', 'shared'), path.join(dir, 'node_modules', 'shared-lib'), 'junction');
    const env = { [ENV_KEY]: LISTED };
    const link = 'node_modules/shared-lib';
    for (const [tool, command] of [['Bash', `rm -rf ${link}`], ['Bash', `rm -rf ./${link}`], ['Bash', `rm -rf ${dir}/${link}`], ['Bash', `rm -rf ${LINK}`], ['Bash', 'cd node_modules && rm -rf shared-lib'], ['Bash', `find ${link} -delete`], ['PowerShell', `Remove-Item -Recurse -Force ${link}`]] as const)
        assert.equal(judge(dir, command, env, tool), BARE_LINK, `${tool}: ${command}`);
    for (const command of [`rm -rf ${link}/`, `rm -rf "${link}/"`, `rm -rf ${link}/*`, `find ${link}/ -delete`, 'cd node_modules && rm -rf shared-lib/', `rm -rf ${LINK}/`]) asksBoth(dir, command, env);
    assert.equal(judge(dir, `Remove-Item -Recurse "${link}/"`, env, 'PowerShell'), 'ask', 'a quoted slash');
    // a find that follows links, and one that climbs back to the link
    for (const command of [`find -L ${link} -delete`, `find -H ${link} -delete`, `find ${link} -follow -delete`, `find ${link}/src/.. -delete`, `find ${link}/. -delete`]) asksBoth(dir, command, env);
    folder(path.basename(dir), 'src');
    assert.equal(judge(dir, 'find -L src -name \'*.ts\' -delete', env), PASS);
    assert.equal(judge(dir, 'find -L build -delete', env), PASS);
    const own = slashed(path.join(BASE, 'to-project'));
    fs.symlinkSync(path.resolve(dir), own, 'junction');
    assert.equal(judge(dir, `rm -rf ${own}`, env), 'ask', 'the project\'s own link');
});

test('a listing piped into a remove goes through a link to the listed folder', () =>
{
    const dir = project();
    folder(path.basename(dir), 'node_modules');
    fs.symlinkSync(path.join(BASE, 'home', 'libs', 'shared'), path.join(dir, 'node_modules', 'shared-lib'), 'junction');
    const env = { [ENV_KEY]: LISTED };
    const link = 'node_modules/shared-lib';
    for (const listed of [link, `"${link}"`, `${link}/`, `-Path ${link}`])
    {
        const command = `Get-ChildItem ${listed} | Remove-Item -Recurse -Force`;
        assert.equal(judge(dir, command, env, 'PowerShell'), 'ask', command);
        assert.equal(judge(dir, command, env, 'PowerShell', true), 'deny', `seat: ${command}`);
    }
    assert.equal(judge(dir, `Remove-Item -Recurse ${link}`, env, 'PowerShell'), BARE_LINK);
    assert.equal(judge(dir, 'Get-ChildItem build | Remove-Item -Recurse', env, 'PowerShell'), PASS);
    assert.equal(judge(dir, 'Get-ChildItem | Remove-Item -Recurse', env, 'PowerShell'), 'ask', 'no target is the cwd');
});

test('the data volume spelling of an entry is the folder', { skip: process.platform !== 'darwin' }, () =>
{
    asksBoth(project(), `rm -rf ${LISTED}`, { [ENV_KEY]: `/System/Volumes/Data${LISTED}` });
});

test('a session in a sub-folder of the checkout: a listed folder of the checkout adds no ask', () =>
{
    const checkout = project();
    folder(path.basename(checkout), '.git');
    folder(path.basename(checkout), '.claude');
    fs.writeFileSync(path.join(checkout, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
    const sub = folder(path.basename(checkout), 'sub');
    const env = { [ENV_KEY]: `${checkout}/build` };
    assert.equal(judge(sub, `rm -rf ${checkout}/build`, env), PASS);
    assert.equal(judge(sub, `rm -rf ${checkout}`, env), 'ask', 'the checkout holds the project');
});

test('two listed folders, one in the other: the inner one asks', () =>
{
    asksBoth(project(), `rm -rf ${LISTED}/src`, { [ENV_KEY]: [LISTED, `${LISTED}/src`].join(path.delimiter) });
});

test('a whole delete of a workspace member asks, from a sibling and from the root', () =>
{
    const top = project();
    const name = path.basename(top);
    const stamp = (dir: string): void => { fs.mkdirSync(path.join(dir, '.claude'), { recursive: true }); fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n'); };
    const [api, web] = [folder(name, 'api'), folder(name, 'web')];
    for (const dir of [top, api, web]) stamp(dir);
    putWorkspace(top, { children: ['api', 'web'] });
    for (const dir of [api, web]) putWorkspace(dir, { parent: '..' });
    for (const [from, member] of [[api, web], [top, api]] as const)
    {
        for (const command of [`rm -rf ${member}`, `rm -rf ${member}/*`, `find ${member} -delete`]) asksBoth(from, command);
        for (const command of [`rm -rf ${member}/build`, `rm -rf ${member}/src/`]) assert.equal(judge(from, command), PASS, command);
    }
    fs.symlinkSync(path.resolve(web), path.join(api, 'web-link'), 'junction');
    assert.equal(judge(api, 'rm -rf web-link'), BARE_LINK, 'a link to a member');
    // a membership test that throws leaves every other ask standing
    const hook = guardIn('member-throws', 'layout-docs-memory.mts', '\n;{ memberOf = () => { process.stderr.write(\'member asked\\n\'); throw new Error(\'stub\'); }; }\n');
    for (const command of ['rm -rf /', `rm -rf ${api}`, 'rm -rf .git', 'rm -rf /usr /etc'])
    {
        fs.mkdirSync(path.join(api, '.git'), { recursive: true });
        assert.equal(verdictOf(runHook(api, command, {}, { hook })), 'ask', command);
    }
    assert.match(String(runHook(api, 'rm -rf .git', {}, { hook }).stderr), /member asked/, 'the stub engaged');
});

test('a folder that only holds a listed one keeps its verdict, and an entry is trimmed', () =>
{
    const dir = project();
    assert.equal(judge(dir, `rm -rf ${path.posix.dirname(LISTED)}`, { [ENV_KEY]: LISTED }), PASS);
    assert.equal(judge(dir, `rm -rf ${LISTED}`, { [ENV_KEY]: `  ${LISTED}  ` }), 'ask');
});

// A copy of the hooks whose layout part is missing, throws, or says when the list's reader runs.
const guardIn = (name: string, file: string, appended: string): string => path.join(appendedCopy(path.join(BASE, name), `stack/hooks/${file}`, appended, ['stack/hooks']), 'stack', 'hooks', 'guard-catastrophic-rm.js');
const reading = (name: string, answer: string): string => guardIn(name, 'layout-variables.mts', `\n;{ const real = allowOutsideOf; allowOutsideOf = (...args) => { process.stderr.write('listed read\\n'); return ${answer}; }; }\n`);

test('a layout part that is missing or throws never stops the guard, and the variable still counts', () =>
{
    const broken = guardIn('layout-throws', 'layout.mts', '\nthrow new Error(\'stub\');\n');
    const gone = guardIn('layout-gone', 'layout.mts', '');
    fs.rmSync(path.join(path.dirname(gone), 'layout.mts'));
    const thrown = reading('reader-throws', '(() => { throw new Error(\'stub\'); })()');
    const dir = project();
    for (const hook of [broken, gone, thrown])
        for (const command of ['rm -rf /', `rm -rf ${dir}`, `rm -rf ${LISTED}`])
            assert.equal(verdictOf(runHook(dir, command, { [ENV_KEY]: LISTED }, { hook })), 'ask', `${hook}: ${command}`);
});

test('the list is read only for a delete past the project, once, and a bad entry drops itself alone', () =>
{
    const counting = reading('reader-counts', 'real(...args)');
    const dir = keyed([LISTED]);
    const reads = (command: string): number => String(runHook(dir, command, {}, { hook: counting }).stderr).split('listed read').length - 1;
    for (const command of ['ls', 'rm -rf build', `rm -rf ${dir}/build`]) assert.equal(reads(command), 0, command);
    assert.equal(reads(`rm -rf ${NEIGHBOUR} ${NEIGHBOUR}-other ${LISTED}`), 1);
    const odd = reading('reader-odd', `({ entries: [1, null, ${JSON.stringify(LISTED)}], problem: null, file: null })`);
    assert.equal(verdictOf(runHook(project(), `rm -rf ${LISTED}`, {}, { hook: odd })), 'ask');
});

test('an entry that cannot be resolved never stops the guard', () =>
{
    fs.symlinkSync(path.join(BASE, 'loop-b'), path.join(BASE, 'loop-a'), 'junction');
    fs.symlinkSync(path.join(BASE, 'loop-a'), path.join(BASE, 'loop-b'), 'junction');
    const long = `${slashed(BASE)}/${'x'.repeat(5000)}`;
    const loop = `${slashed(BASE)}/loop-a/in`;
    // a variable cannot hold a NUL, and the key's reader refuses a control character
    for (const [name, dir, env] of [
        ['NUL in the key', keyed([`${slashed(BASE)}/a\0b`]), { [ENV_KEY]: LISTED }],
        ['5,000 characters and a link loop', keyed([long, loop]), { [ENV_KEY]: [long, loop, LISTED].join(path.delimiter) }],
    ] as const)
    {
        assert.equal(judge(dir, `rm -rf ${LISTED}`, env), 'ask', `${name}: the listed folder`);
        assert.equal(judge(dir, 'rm -rf dist', env), PASS, `${name}: inside the project`);
    }
});

test('the ask names the outside list', () =>
{
    const dir = keyed([LISTED]);
    const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, session_id: 'rm-listed', cwd: dir, hook_event_name: 'PreToolUse', agent_id: 'seat-1' }), encoding: 'utf8', cwd: dir, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
    assert.match(`${run.stdout}${run.stderr}`, /a folder on your outside list/);
});
