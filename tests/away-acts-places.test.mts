// The places of the away judge (away-acts-places.mts): a credential place, what a walk of a folder would open, and the session's
// scratchpad. Files are made in a fake home and never read; made-up shapes only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import type { AwayTools, WalkFilter } from '../stack/hooks/away-acts-types.mts';

isolateHookSuite({ ownTmp: true });
const require = createRequire(import.meta.url);
const places = require('../stack/hooks/away-acts-places.mts') as typeof import('../stack/hooks/away-acts-places.mts');

const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'away-places-')));
test.after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });
const HOME = path.join(TMP, 'home');
const at = (rel: string): string => path.join(HOME, ...rel.split('/'));
const put = (rel: string): string => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), 'x\n'); return at(rel); };
const NEVER = (): boolean => false;
const POSIX = process.platform !== 'win32';
let seq = 0;
const linkTo = (target: string): string =>
{
    const file = path.join(TMP, `harmless-${++seq}`);
    fs.symlinkSync(target, file, fs.existsSync(target) && fs.statSync(target).isDirectory() ? 'junction' : 'file');
    return file;
};

const PLACES = ['.ssh/id_ed25519', '.gnupg/x', '.aws/credentials', '.azure/x', '.kube/config', '.docker/config.json', '.config/gh/hosts.yml', '.config/gcloud/x',
    'p/.env', 'p/.env.local', '.netrc', '.npmrc', '.pypirc', '.git-credentials', '.mcps-secrets', 'p/.secrets', 'p/secrets.json', '.claude/.credentials.json', '.claude.json',
    '.pgpass', '.my.cnf', '.zsh_history', '.python_history', 'k.pem', 'k.pfx', 'k.p12', 'k.key', 'k.jks', 'k.kdbx', 'Library/Keychains/login.keychain-db',
    'Library/Application Support/Google/Chrome/Default/Cookies', '.mozilla/firefox/x', '.password-store/x', 'Library/Mail/x', 'Library/Messages/chat.db', 'p/src/credentials.ts',
    'p/.envrc', 'p/prod.env', '.local/share/fish/fish_history', '.zsh_sessions/a.session', 'p/secrets.yml', 'p/secrets.yaml', '.config/rclone/rclone.conf', '.local/share/keyrings/login',
    'Library/Application Support/Arc/User Data/Default/x', 'AppData/Local/Arc/User Data/x', 'Library/Application Support/Vivaldi/Default/x', '.config/vivaldi/Default/x',
    'AppData/Local/Vivaldi/User Data/x', 'Library/Containers/com.apple.Safari/Data/x', 'Library/Containers/com.apple.mail/Data/x',
    'AppData/Local/BraveSoftware/x', 'AppData/Roaming/Bitwarden/data.json'];
for (const rel of PLACES)
{
    test(`credential place: ~/${rel}, as typed and through a link`, (t) =>
    {
        const file = put(rel);
        assert.strictEqual(places.credentialPlace(file, NEVER), true, 'as typed');
        if (!POSIX) return t.skip('links need a right on Windows');
        assert.strictEqual(places.credentialPlace(linkTo(file), NEVER), true, 'through a link with a harmless name');
    });
}

test('an example, sample or template env file is no credential place; a named env file is', () =>
{
    for (const rel of ['p/example.env', 'p/sample.env', 'p/Template.env']) assert.strictEqual(places.credentialPlace(put(rel), NEVER), false, rel);
    assert.strictEqual(places.credentialPlace(put('p/prod.example.env'), NEVER), true);
    assert.deepStrictEqual(look(tree(['a/example.env'])), CLEAN);
});

test('system places are credential places', { skip: !POSIX }, () =>
{
    for (const file of ['/etc/shadow', '/proc/1/environ', '/dev/disk0']) assert.strictEqual(places.credentialPlace(file, NEVER), true, file);
});

test('no credential place: an example dotenv, a doc about keys, /dev/null, a plain config', () =>
{
    for (const file of [put('p/.env.example'), put('p/docs/keys.md'), put('.config/other/x'), ...(POSIX ? ['/dev/null'] : [])])
        assert.strictEqual(places.credentialPlace(file, NEVER), false, file);
});

test('a place nothing can judge is one: a path that cannot be read, a relative one, a shared test that throws', () =>
{
    const plain = put('p/plain.txt');
    assert.strictEqual(places.credentialPlace(plain, NEVER), false);
    assert.strictEqual(places.credentialPlace(at('p/not-there'), NEVER), true, 'no real path');
    assert.strictEqual(places.credentialPlace('p/plain.txt', NEVER), true, 'relative');
    assert.strictEqual(places.credentialPlace('', NEVER), true);
    assert.strictEqual(places.credentialPlace(plain, () => { throw new Error('x'); }), true);
    assert.strictEqual(places.credentialPlace(plain, (file) => file === plain), true, 'the shared test says so');
});

test('a step back up after a link is read where the link leads', { skip: !POSIX }, () =>
{
    put('.ssh/inner/x');
    const dir = linkTo(at('.ssh/inner'));
    fs.writeFileSync(path.join(path.dirname(dir), 'id_plain'), 'x\n');
    put('.ssh/id_plain');
    assert.strictEqual(places.credentialPlace(`${dir}/../id_plain`, NEVER), true);
});

// ---- the walk ---------------------------------------------------------------------------------------------------------------------
const tools = (ms = 5000): AwayTools => ({ left: () => ms, git: () => { throw new Error('no git in a walk'); } });
const filter = (more: Partial<WalkFilter> = {}): WalkFilter => ({ include: [], exclude: [], excludeDir: [], follow: false, ...more });
function tree(files: string[]): string
{
    const dir = fs.mkdtempSync(path.join(TMP, 'tree-'));
    for (const rel of files)
    {
        const file = path.join(dir, ...rel.split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'x\n');
    }
    return dir;
}
const look = (dir: string, more: Partial<WalkFilter> = {}) => places.lookThrough(dir, filter(more), tools());
const found = (name: string) => ({ found: name });
const CLEAN = { clean: true };

test('a walk finds a dotenv three levels down, and leaves out what the filters leave out', () =>
{
    const dir = tree(['a/b/c/.env', 'a/b/x.txt']);
    assert.deepStrictEqual(look(dir), found('.env'));
    assert.deepStrictEqual(look(dir, { exclude: ['.env'] }), CLEAN);
    assert.deepStrictEqual(look(dir, { exclude: ['.e*'] }), CLEAN);
    assert.deepStrictEqual(look(dir, { excludeDir: ['b'] }), CLEAN);
    assert.deepStrictEqual(look(dir, { include: ['*.txt'] }), CLEAN);
});

test('an include that takes source alone needs no look', () =>
{
    const missing = path.join(TMP, 'no-such-folder');
    assert.deepStrictEqual(look(missing, { include: ['*.ts'] }), CLEAN, 'no folder is listed');
    assert.deepStrictEqual(look(missing, { include: ['**/*.md', '*.cs'] }), CLEAN);
    assert.ok('unread' in look(missing), 'the control');
});

test('a filter the walk cannot read leaves nothing out', () =>
{
    const dir = tree(['a/.env']);
    for (const include of [['!*.ts'], ['*.{ts,env}'], ['a/*.ts'], ['*.env *.ts'], ['*.ts', '*.[e]nv']])
        assert.deepStrictEqual(look(dir, { include }), found('.env'), `include ${include}`);
    for (const exclude of [['.[x]nv'], ['{.env}'], ['a/.env'], ['!.env'], ['\\.env']])
        assert.deepStrictEqual(look(dir, { exclude }), found('.env'), `exclude ${exclude}`);
    assert.deepStrictEqual(look(dir, { exclude: ['.env'], include: ['*.env', '.env'] }), found('.env'), 'a name both take is looked at');
});

test('an include finds a file inside a credential folder', () =>
{
    assert.deepStrictEqual(look(tree(['.aws/x.json']), { include: ['*.json'] }), found('x.json'));
    assert.deepStrictEqual(look(path.join(tree(['.config/gh/hosts.yml']), '.config')), found('hosts.yml'), 'a run of folders');
});

test('a source file named after a credential is code; a dotenv or a key with a source ending is none', () =>
{
    assert.deepStrictEqual(look(tree(['src/credentials.ts', 'src/credentials/index.ts'])), CLEAN);
    assert.deepStrictEqual(look(tree(['src/.env.sh'])), found('.env.sh'));
    assert.deepStrictEqual(look(tree(['src/credentials.json'])), found('credentials.json'));
    assert.deepStrictEqual(look(tree(['.ssh/notes.md'])), found('notes.md'));
});

test('a link is followed only by a walk that follows links', { skip: !POSIX }, () =>
{
    put('.ssh/id_ed25519');
    const dir = tree(['a.txt']);
    fs.symlinkSync(at('.ssh'), path.join(dir, 'docs'));
    assert.deepStrictEqual(look(dir), CLEAN);
    assert.deepStrictEqual(look(dir, { follow: true }), found('id_ed25519'));
    assert.deepStrictEqual(look(dir, { follow: true, excludeDir: ['docs'] }), CLEAN);
    const file = tree(['a.txt']);
    fs.symlinkSync(at('.ssh/id_ed25519'), path.join(file, 'note.txt'));
    assert.deepStrictEqual(look(file, { follow: true }), found('note.txt'), 'the target says what it is');
    const dangling = tree(['a.txt']);
    fs.symlinkSync(path.join(TMP, 'gone'), path.join(dangling, 'z'));
    assert.ok('unread' in look(dangling, { follow: true }));
    const loop = tree(['a.txt']);
    fs.symlinkSync(loop, path.join(loop, 'again'));
    assert.deepStrictEqual(look(loop, { follow: true }), CLEAN, 'a cycle ends');
});

test('a walk that is not finished is unread: the cap, the clock, a folder it cannot list', (t) =>
{
    const six = tree(['1', '2', '3', '4', '5', '6']);
    assert.ok('unread' in look(six, { cap: 5 }));
    assert.deepStrictEqual(look(six, { cap: 6 }), CLEAN);
    assert.ok('unread' in places.lookThrough(six, filter(), tools(0)), 'no time left');
    const real = performance.now.bind(performance);
    let calls = 0;
    t.mock.method(performance, 'now', () => real() + (calls++ ? 2000 : 0));
    assert.ok('unread' in look(six), 'past one second');
    t.mock.restoreAll();
    if (!process.getuid || process.getuid() === 0) return;
    const locked = tree(['in/x']);
    fs.chmodSync(path.join(locked, 'in'), 0o000);
    t.after(() => fs.chmodSync(path.join(locked, 'in'), 0o700));
    assert.ok('unread' in look(locked));
});

test('the walk reads its second at every entry, not once for a folder', (t) =>
{
    const many = tree(Array.from({ length: 30 }, (_v, i) => `f${i}`));
    const real = performance.now.bind(performance);
    let calls = 0;
    // 100 ms for each reading of the clock: one folder, so only a reading inside the entry loop can pass the second.
    t.mock.method(performance, 'now', () => real() + 100 * calls++);
    assert.ok('unread' in look(many));
});

test('a walk that follows links looks behind a link with a source name, whatever the include', { skip: !POSIX }, () =>
{
    const dir = tree(['a.txt']);
    fs.symlinkSync(put('p/.env'), path.join(dir, 'l.ts'));
    assert.deepStrictEqual(look(dir, { follow: true, include: ['*.ts'] }), found('l.ts'));
    assert.deepStrictEqual(look(dir, { include: ['*.ts'] }), CLEAN, 'a walk that follows none opens none');
});

test('a walk asks the shared credential test by name', () =>
{
    assert.deepStrictEqual(look(tree(['web/htpasswd'])), found('htpasswd'));
});

test('a real path under /private/etc names the same place as /etc', (t) =>
{
    const plain = put('p/plain-etc.txt');
    assert.strictEqual(places.credentialPlace(plain, NEVER), false);
    t.mock.method(fs.realpathSync, 'native', () => '/private/etc/shadow');
    assert.strictEqual(places.credentialPlace(plain, NEVER), true);
});

test('a call with no project takes no scratchpad', (t) =>
{
    const scratch = fs.mkdtempSync(path.join(TMP, 'scratch-'));
    const before = process.env.CLAUDE_PROJECT_DIR;
    delete process.env.CLAUDE_PROJECT_DIR;
    t.after(() => { if (before !== undefined) process.env.CLAUDE_PROJECT_DIR = before; });
    assert.strictEqual(places.scratchRoot({ scratchpad_dir: scratch }), '');
});

// ---- the scratchpad ---------------------------------------------------------------------------------------------------------------
test('inScratch: strictly inside, by the real path of the nearest folder that is there', () =>
{
    const project = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const scratch = fs.mkdtempSync(path.join(TMP, 'scratch-'));
    const payload = { cwd: project, scratchpad_dir: scratch };
    const inside = (file: string): boolean => places.inScratch(payload, file);
    assert.strictEqual(places.scratchRoot(payload), scratch);
    fs.writeFileSync(path.join(scratch, 'a'), '');
    assert.strictEqual(inside(path.join(scratch, 'a')), true);
    assert.strictEqual(inside(path.join(scratch, 'new', 'deeper')), true, 'not there yet');
    assert.strictEqual(inside(scratch), false, 'the scratchpad itself');
    assert.strictEqual(inside(`${scratch}/`), false);
    assert.strictEqual(inside(`${scratch}-other/a`), false);
    assert.strictEqual(inside(`${scratch}/x/../../proj`), false, 'a step back');
    assert.strictEqual(inside(`${scratch}/x/../a`), false, 'any step back');
    assert.strictEqual(inside('a'), false, 'relative');
    assert.strictEqual(inside(path.join(scratch, 'a', 'b')), false, 'under a file');
    if (!POSIX) return;
    fs.symlinkSync(project, path.join(scratch, 'out'));
    fs.symlinkSync(path.join(scratch, 'a'), path.join(scratch, 'in'));
    fs.symlinkSync(path.join(TMP, 'gone'), path.join(scratch, 'dangling'));
    assert.strictEqual(inside(path.join(scratch, 'out')), false, 'a link out');
    assert.strictEqual(inside(path.join(scratch, 'out', 'f')), false, 'below a link out');
    assert.strictEqual(inside(path.join(scratch, 'in')), true, 'a link that stays');
    assert.strictEqual(inside(path.join(scratch, 'dangling')), false);
    assert.strictEqual(inside(path.join(scratch, 'dangling', 'f')), false);
});

// Windows answers ENOENT for a path below a file, where macOS and Linux answer ENOTDIR.
test('inScratch: a path below a file is outside where the system calls it merely not there', (t) =>
{
    const project = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const scratch = fs.mkdtempSync(path.join(TMP, 'scratch-'));
    const payload = { cwd: project, scratchpad_dir: scratch };
    fs.writeFileSync(path.join(scratch, 'a'), '');
    const lstat = fs.lstatSync;
    t.mock.method(fs, 'lstatSync', (file: fs.PathLike) =>
    {
        try { return lstat(file); }
        catch (error) { throw (error as NodeJS.ErrnoException).code === 'ENOTDIR' ? Object.assign(new Error('not there'), { code: 'ENOENT' }) : error; }
    });
    assert.strictEqual(places.inScratch(payload, path.join(scratch, 'a', 'b')), false, 'right below the file');
    assert.strictEqual(places.inScratch(payload, path.join(scratch, 'a', 'b', 'c')), false, 'further below');
    assert.strictEqual(places.inScratch(payload, path.join(scratch, 'new', 'deeper')), true, 'the control: a path that is not there yet');
});

test('a scratchpad that is no scratchpad holds nothing', () =>
{
    const project = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const file = path.join(project, 'f');
    for (const scratchpad of [undefined, '', 'rel/path', 7, path.join(TMP, 'not-there'), path.parse(TMP).root, TMP, project, os.homedir()])
    {
        const payload = { cwd: project, scratchpad_dir: scratchpad };
        assert.strictEqual(places.scratchRoot(payload), '', String(scratchpad));
        assert.strictEqual(places.inScratch(payload, file), false, String(scratchpad));
    }
    assert.strictEqual(places.scratchRoot(null as never), '');
});
