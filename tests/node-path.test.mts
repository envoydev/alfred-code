// scripts/install/node-path.mts: the warning for a node that rests on one nvm version folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { nvmPathWarning } from '../scripts/install/node-path.mts';
import type { NvmPathInput } from '../scripts/install/node-path-types.mts';
import { seedRun, POSIX_ONLY } from '../scripts/seed-sandbox.mts';

const HOME = '/Users/x';
const VERSIONED = `${HOME}/.nvm/versions/node/v20.11.0/bin/node`;
const CURRENT_BIN = `${HOME}/.nvm/current/bin`;
const call = (over: NvmPathInput = {}): string | null => nvmPathWarning({
    execPath: VERSIONED,
    pathEnv: `${HOME}/.nvm/versions/node/v20.11.0/bin:/usr/bin`,
    home: HOME,
    platform: 'darwin',
    exists: () => false,
    nvmDir: '',
    realpath: (p) => p,
    ...over,
});
// The warning a call gives: a failure where it gives no line.
const warned = (over: NvmPathInput = {}): string =>
{
    const line = call(over);
    assert.ok(typeof line === 'string', 'a warning line');
    return line;
};

const ONE_FOLDER = /^node comes from one nvm version folder \(/;
const CURRENT_LINK = /^node comes from nvm's current link \(/;

test('node on a versioned nvm folder with no current link on PATH names the removal risk and the fix', () =>
{
    const line = warned();
    assert.match(line, ONE_FOLDER);
    assert.match(line, /\(~\/\.nvm\/versions\/node\/v20\.11\.0\)/);
    assert.match(line, /every alfred-code hook/);
    assert.match(line, /run 'nvm install 26', then 'nvm alias default 26'/, 'a Node under the floor is never advised as the default');
    assert.doesNotMatch(line, /alias default 20|keep that version/);
    assert.doesNotMatch(line, /NVM_SYMLINK_CURRENT|current\/bin/, 'the machine-wide link is no longer advised');
});

test('a current link that holds a node and is on PATH is warned, with the way off it', () =>
{
    const seen: string[] = [];
    const line = warned({
        pathEnv: `${CURRENT_BIN}:/usr/bin`,
        exists: (p) => { seen.push(p); return p === `${CURRENT_BIN}/node`; },
    });
    assert.match(line, CURRENT_LINK);
    assert.match(line, /\(~\/\.nvm\/current\/bin\)/);
    assert.match(line, /'nvm use'/);
    assert.match(line, /every shell/);
    assert.match(line, /take out NVM_SYMLINK_CURRENT and ~\/\.nvm\/current\/bin, then run 'nvm install 26', then 'nvm alias default 26'\./);
    assert.match(line, /Keep the line that loads nvm, then start Claude Code from a new terminal\.$/);
    assert.doesNotMatch(line, /alias default 20/);
    assert.match(line, /so a switch in one terminal to a Node that is not 22\.18 or newer \(23\.6 or newer in the 23 line\) stops every alfred-code hook\./);
    assert.deepEqual(seen, [`${CURRENT_BIN}/node`]);
});

test('a running node at the floor or above is named as the default, one under it never is', () =>
{
    const at = (version: string, over: NvmPathInput = {}): string => warned({ execPath: `${HOME}/.nvm/versions/node/${version}/bin/node`, ...over });
    const link: NvmPathInput = { pathEnv: `${CURRENT_BIN}:/usr/bin`, exists: (p) => p === `${CURRENT_BIN}/node` };
    for (const version of ['v22.18.0', 'v22.24.0', 'v23.6.0', 'v24.11.0', 'v25.0.0', 'v26.0.0', 'v26.13.1', 'v27.0.0'])
    {
        const number = version.slice(1).replaceAll('.', '\\.');
        const major = version.slice(1).split('.')[0];
        assert.match(at(version), new RegExp(`run 'nvm alias default ${number}', and keep that version until a newer Node ${major} is the default\\.$`), version);
        assert.match(at(version, link), new RegExp(`then run 'nvm alias default ${number}'\\. Keep the line`), version);
        assert.doesNotMatch(at(version) + at(version, link), /nvm install/, `${version} serves: never told to move`);
    }
    for (const version of ['v20.19.0', 'v22.17.1', 'v23.0.0', 'v23.5.0'])
    {
        assert.match(at(version), /run 'nvm install 26', then 'nvm alias default 26'\./, version);
        assert.match(at(version, link), /run 'nvm install 26', then 'nvm alias default 26'\./, version);
    }
});

// The pick: an nvm folder that holds 22.18.0 alone is taken as it is, one that holds 22.17.1 alone is not.
test('an nvm folder that holds 22.18.0 alone serves, and one that holds 22.17.1 alone does not', () =>
{
    const execPath = (version: string): string => `${HOME}/.nvm/versions/node/${version}/bin/node`;
    assert.equal(call({ execPath: execPath('v22.18.0'), ...nvmDisk({ default: '22' }, ['v22.18.0']) }), null);
    assert.match(warned({ execPath: execPath('v22.18.0'), ...nvmDisk({}, ['v22.18.0']) }), /run 'nvm alias default 22\.18\.0', and keep that version/);
    assert.match(warned({ execPath: execPath('v22.17.1'), ...nvmDisk({}, ['v22.17.1']) }), /run 'nvm install 26', then 'nvm alias default 26'\./);
});

test('an nvm folder that holds 26.0.0 alone is served by the default 26, and kept by name without it', () =>
{
    const execPath = `${HOME}/.nvm/versions/node/v26.0.0/bin/node`;
    assert.equal(call({ execPath, ...nvmDisk({ default: '26' }, ['v26.0.0']) }), null);
    assert.match(warned({ execPath, ...nvmDisk({}, ['v26.0.0']) }), /run 'nvm alias default 26\.0\.0', and keep that version/);
});

test('the current link is named only where it is the first PATH entry that holds a node', () =>
{
    const holding = (...dirs: string[]): NvmPathInput['exists'] => (file) => dirs.some((dir) => file === `${dir}/node`);
    const own = `${HOME}/.nvm/versions/node/v20.11.0/bin`;
    for (const first of ['/usr/local/bin', own])
        assert.match(warned({ pathEnv: `${first}:${CURRENT_BIN}`, exists: holding(first, CURRENT_BIN) }), ONE_FOLDER, first);
    assert.match(warned({ pathEnv: `/empty::${CURRENT_BIN}:/usr/local/bin`, exists: holding(CURRENT_BIN, '/usr/local/bin') }), CURRENT_LINK);
    const unreadable = (file: string): boolean => { if (file.startsWith('/locked/')) throw new Error('EACCES'); return file === `${CURRENT_BIN}/node`; };
    assert.match(warned({ pathEnv: `/locked:${CURRENT_BIN}`, exists: unreadable }), CURRENT_LINK);
});

test('a dangling current entry on PATH gives the version-folder line', () =>
{
    assert.match(warned({ pathEnv: `${CURRENT_BIN}:/usr/bin`, exists: () => false }), ONE_FOLDER);
});

test('a current entry with a trailing slash is still read as the current link', () =>
{
    assert.match(warned({ pathEnv: `${CURRENT_BIN}/:/usr/bin`, exists: (p) => p === `${CURRENT_BIN}/node` }), CURRENT_LINK);
});

// A fake nvm folder: the alias files by name, and the installed version folders.
const nvmDisk = (aliases: Record<string, string>, installed: string[]): NvmPathInput => ({
    read: (file) =>
    {
        const name = file.slice(`${HOME}/.nvm/alias/`.length);
        const body = Object.hasOwn(aliases, name) ? aliases[name] : undefined;
        if (body === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return body;
    },
    list: (dir) => dir === `${HOME}/.nvm/versions/node` ? installed : [],
});
const RUNNING = `${HOME}/.nvm/versions/node/v26.13.1/bin/node`;
const onDefault = (aliases: Record<string, string>, installed: string[] = ['v26.13.1']): string | null => call({ execPath: RUNNING, ...nvmDisk(aliases, installed) });

test('a default alias that starts the running version gives no line', () =>
{
    const rows: Array<[Record<string, string>, string[]]> = [
        [{ default: '26.13.1\n' }, ['v26.13.1']],
        [{ default: 'v26.13.1\n' }, ['v26.13.1']],
        [{ default: '26' }, ['v24.11.0', 'v26.13.1']],
        [{ default: 'node' }, ['v24.11.0', 'v26.13.1']],
        [{ default: 'stable\n' }, ['v24.11.0', 'v26.13.1']],
        [{ default: 'lts/*', 'lts/*': 'lts/krypton', 'lts/krypton': 'v26.13.1' }, ['v26.13.1']],
    ];
    for (const [aliases, installed] of rows) assert.equal(onDefault(aliases, installed), null, JSON.stringify(aliases));
});

test('a default alias that starts another version, or none it can name, keeps the line', () =>
{
    const rows: Array<[Record<string, string>, string[]]> = [
        [{ default: '26' }, ['v26.13.1', 'v26.14.0']],
        [{ default: '24' }, ['v24.11.0', 'v26.13.1']],
        [{ default: '2' }, ['v26.13.1']],
        [{}, ['v26.13.1']],
        [{ default: '' }, ['v26.13.1']],
        [{ default: 'system' }, ['v26.13.1']],
        [{ default: 'a', a: 'b', b: 'a' }, ['v26.13.1']],
        [{ default: 'a', a: 'default' }, ['v26.13.1']],
        [{ default: '26.13.1' }, []],
    ];
    for (const [aliases, installed] of rows) assert.match(onDefault(aliases, installed) ?? '', ONE_FOLDER, JSON.stringify([aliases, installed]));
});

test('a read or a list that throws keeps the line', () =>
{
    const denied = () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); };
    assert.match(warned({ execPath: RUNNING, ...nvmDisk({ default: '26' }, ['v26.13.1']), read: denied }), ONE_FOLDER);
    assert.match(warned({ execPath: RUNNING, ...nvmDisk({ default: '26' }, ['v26.13.1']), list: denied }), ONE_FOLDER);
    const half = nvmDisk({ default: 'a' }, ['v26.13.1']);
    const read = (file: string): unknown => file.endsWith('/default') ? half.read?.(file) : denied();
    assert.match(warned({ execPath: RUNNING, ...half, read }), ONE_FOLDER, 'a second read that fails is no final value');
});

test('the current link on PATH is warned even where the default is the running version', () =>
{
    const line = warned({ execPath: RUNNING, pathEnv: `${CURRENT_BIN}:/usr/bin`, exists: (p) => p === `${CURRENT_BIN}/node`, ...nvmDisk({ default: '26.13.1' }, ['v26.13.1']) });
    assert.match(line, CURRENT_LINK);
});

test('a node outside the nvm versions folder gives no line', () =>
{
    assert.equal(call({ execPath: '/opt/homebrew/bin/node' }), null);
    assert.equal(call({ execPath: `${HOME}/.nvm/current/bin/node` }), null);
    assert.equal(call({ execPath: `${HOME}/.nvm/versions/node/node` }), null, 'no version folder between');
    assert.equal(call({ execPath: `/Users/y/.nvm/versions/node/v24.11.0/bin/node` }), null, 'another home');
});

test('win32 gives no line, whatever the path holds', () =>
{
    assert.equal(call({ platform: 'win32' }), null);
});

test('missing or empty inputs give no line and never throw', () =>
{
    assert.equal(call({ execPath: undefined }), null);
    assert.equal(call({ home: '' }), null);
    assert.equal(call({ home: undefined }), null);
    assert.match(warned({ pathEnv: undefined }), /one nvm version folder/);
    assert.match(warned({ exists: undefined }), /one nvm version folder/);
    assert.match(warned({ exists: () => { throw new Error('boom'); }, pathEnv: `${CURRENT_BIN}` }), /one nvm version folder/);
});

const OPT_NVM = '/opt/nvm';
const OPT_EXEC = `${OPT_NVM}/versions/node/v20.11.0/bin/node`;

test('L1-21: a custom NVM_DIR holding the node gets the warning, named with that folder', () =>
{
    const line = warned({ execPath: OPT_EXEC, nvmDir: OPT_NVM, pathEnv: `${OPT_NVM}/versions/node/v20.11.0/bin:/usr/bin` });
    assert.match(line, /one nvm version folder \(\/opt\/nvm\/versions\/node\/v20\.11\.0\)/);
    assert.match(line, /nvm alias default 26'/);
});

test('L1-21: a custom NVM_DIR whose current link holds a node on PATH is warned with that folder', () =>
{
    const bin = `${OPT_NVM}/current/bin`;
    const line = warned({ execPath: OPT_EXEC, nvmDir: OPT_NVM, pathEnv: `${bin}:/usr/bin`, exists: (p) => p === `${bin}/node` });
    assert.match(line, /nvm's current link \(\/opt\/nvm\/current\/bin\)/);
});

test('L1-21: a node outside both the default and the custom nvm folder gives no line', () =>
{
    assert.equal(call({ execPath: '/opt/other/versions/node/v24.11.0/bin/node', nvmDir: OPT_NVM }), null);
});

test('L1-21: a symlinked HOME warns when the node path is the real one', () =>
{
    const realOf = (p: string): string => p.replace(/^\/home\/x/, '/data/x');
    const line = warned({ home: '/home/x', execPath: '/data/x/.nvm/versions/node/v24.11.0/bin/node', pathEnv: '/home/x/.nvm/versions/node/v24.11.0/bin:/usr/bin', realpath: realOf });
    assert.match(line, /one nvm version folder \(~\/\.nvm\/versions\/node\/v24\.11\.0\)/);
});

test('L1-21: a symlinked HOME with the current link on PATH, spelled either way, is read as the link', () =>
{
    const realOf = (p: string): string => p.replace(/^\/home\/x/, '/data/x');
    const execPath = '/data/x/.nvm/versions/node/v24.11.0/bin/node';
    assert.match(warned({ home: '/home/x', execPath, pathEnv: '/home/x/.nvm/current/bin:/usr/bin', realpath: realOf, exists: (p) => p === '/home/x/.nvm/current/bin/node' }), CURRENT_LINK);
    assert.match(warned({ home: '/home/x', execPath, pathEnv: '/data/x/.nvm/current/bin:/usr/bin', realpath: realOf, exists: (p) => p === '/data/x/.nvm/current/bin/node' }), CURRENT_LINK);
});

test('L1-21: a realpath that throws leaves the plain comparison', () =>
{
    const throws = () => { throw new Error('ENOENT'); };
    assert.match(warned({ realpath: throws }), /one nvm version folder/);
    assert.equal(call({ realpath: throws, execPath: '/opt/homebrew/bin/node' }), null);
});

test('linux reads the same rule as macOS', () =>
{
    assert.match(warned({ platform: 'linux', home: '/home/x', execPath: '/home/x/.nvm/versions/node/v22.1.0/bin/node' }), /v22\.1\.0/);
});

// The installer's init and update runs carry the same line. A preload puts node's execPath under the run's throwaway HOME.
const PRELOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'node-path-preload-'));
test.after(() => fs.rmSync(PRELOAD_DIR, { recursive: true, force: true }));
const PRELOAD = path.join(PRELOAD_DIR, 'exec-path.js');
fs.writeFileSync(PRELOAD, "Object.defineProperty(process, 'execPath', { value: `${process.env.HOME}/.nvm/versions/node/v24.11.0/bin/node` });\n");
const NVM_LINE = /node comes from one nvm version folder \(~\/\.nvm\/versions\/node\/v24\.11\.0\)/;

for (const action of ['install', 'update'])
{
    test(`${action} prints the nvm line when node rests on one nvm version folder`, POSIX_ONLY, () =>
    {
        // The runner's NVM_DIR stays out: its current link on PATH holds a node, which silences the line.
        const r = seedRun(action, 'rule markdown-docs\n', { env: { NODE_OPTIONS: `--require=${PRELOAD}`, NVM_DIR: undefined } });
        assert.match(r.out, NVM_LINE);
        const said = r.out.match(/one nvm version folder/g);
        assert.ok(said !== null, 'the line is there');
        assert.equal(said.length, 1, 'said once');
    });
}

test('install prints no nvm line for a node outside the nvm versions folder', POSIX_ONLY, () =>
{
    // NVM_DIR is read since L1-21, so a machine that runs nvm must not hand the run its own folder.
    const r = seedRun('install', 'rule markdown-docs\n', { env: { NVM_DIR: undefined } });
    assert.doesNotMatch(r.out, /nvm version folder/);
});
