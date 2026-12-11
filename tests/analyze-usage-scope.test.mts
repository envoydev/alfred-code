// analyze-usage-scope.test.mts - the usage scope: the start folder of a transcript, the sessions of a member and the
// --scope lines.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import type { TreeSpec } from './usage-fixture.mts';
import { sessionsOf, startFolderOf } from '../scripts/analyze-usage-command.mts';
import * as usageFx from './usage-fixture.mts';
import { usageScope } from '../scripts/usage-scope.mts';
import { defined, line, rollupCli, scopeTree, tmp, usageCli } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

// --- W2 Task 2: the analyzer reads the usage scope (scripts/usage-scope.mts) ---

const SCOPE_HEAD = 1048576;

test('startFolderOf: the first cwd row, head lines without one skipped', () => {
  const t = usageFx.tree({ api: { stamp: true } });
  assert.strictEqual(startFolderOf(usageFx.session(t, t('api'), 's1')), t('api'));
});

test('startFolderOf: an empty file, a missing file, one torn line and no cwd row are null, no throw', () => {
  const dir = tmp();
  const put = (name: string, text: string) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
  assert.strictEqual(startFolderOf(put('empty.jsonl', '')), null);
  assert.strictEqual(startFolderOf(path.join(dir, 'missing.jsonl')), null);
  assert.strictEqual(startFolderOf(put('torn.jsonl', '{"type":"user","cwd":"/x')), null);
  assert.strictEqual(startFolderOf(put('none.jsonl', line({ type: 'mode' }) + line({ type: 'user', message: {} }))), null);
  assert.strictEqual(startFolderOf(put('dir.jsonl.d', '')) , null);
});

test('startFolderOf: a first cwd row ending at the head bound, one byte under and one over: found, found, null', () => {
  const dir = tmp();
  const rowOf = (len: number) => {
    const bare = JSON.stringify({ type: 'user', cwd: '/w/été', pad: '' });
    const row = JSON.stringify({ type: 'user', cwd: '/w/été', pad: 'a'.repeat(len - Buffer.byteLength(bare)) });
    assert.strictEqual(Buffer.byteLength(row), len);
    return row;
  };
  const at = (len: number) => { const f = path.join(dir, `b${len}.jsonl`); fs.writeFileSync(f, rowOf(len) + '\n' + line({ type: 'mode' })); return startFolderOf(f); };
  assert.deepStrictEqual([at(SCOPE_HEAD), at(SCOPE_HEAD - 1), at(SCOPE_HEAD + 1)], ['/w/été', '/w/été', null]);
  // 3.12 #9: a row ending at one read step, one byte under and one over - and a file with no newline at all
  assert.deepStrictEqual([at(65536), at(65535), at(65537)], ['/w/été', '/w/été', '/w/été']);
  const bare = path.join(dir, 'bare.jsonl');
  fs.writeFileSync(bare, rowOf(70000));
  assert.strictEqual(startFolderOf(bare), '/w/été');
});

test('startFolderOf: a first cwd row in the first 64 KB costs no larger read, whatever follows it (3.12 #9)', (t) => {
  const dir = tmp();
  const f = path.join(dir, 'big.jsonl');
  fs.writeFileSync(f, line({ type: 'mode' }) + line({ type: 'user', cwd: '/w/a' }) + 'x'.repeat(3 * SCOPE_HEAD) + '\n');
  const real = fs.readSync;
  const asked: number[] = [];
  const spy = t.mock.method(fs, 'readSync', (fd: number, buf: NodeJS.ArrayBufferView, off: number, len: number, pos: fs.ReadPosition | null): number => { asked.push(len); return real(fd, buf, off, len, pos); });
  try { assert.strictEqual(startFolderOf(f), '/w/a'); } finally { spy.mock.restore(); }
  assert.ok(asked.length && asked.reduce((a, b) => a + b, 0) <= 65536, asked.join(','));
});

test('sessionsOf: two members sharing one folder each keep their own', () => {
  const t = usageFx.tree({
    w: { stamp: true, git: true, record: { role: 'root', children: ['web-admin', 'web/admin'] } },
    'w/web-admin': { stamp: true, git: true, record: { parent: '..' } },
    'w/web/admin': { stamp: true, git: true, record: { parent: '../..' } },
  });
  const a = usageFx.session(t, t('w/web-admin'), 's-dash');
  const b = usageFx.session(t, t('w/web/admin'), 's-slash');
  assert.strictEqual(path.dirname(a), path.dirname(b), 'one folder');
  const got = sessionsOf(usageScope(t('w'), { env: t.env }));
  const files = (rel: string) => defined(got.members.find((m) => m.rel === rel)).files;
  assert.deepStrictEqual([files('web-admin'), files('web/admin'), got.other], [[a], [b], 0]);
});

test('sessionsOf: an outsider\'s transcript in a member\'s folder counts once as other', () => {
  const t = usageFx.tree({
    w: { stamp: true, git: true, record: { role: 'root', children: ['app/old'] } },
    'w/app/old': { stamp: true, git: true, record: { parent: '../..' } },
  });
  const own = usageFx.session(t, t('w/app/old'), 's-own');
  usageFx.session(t, path.join(t('w'), 'app-old'), 's-out');
  const got = sessionsOf(usageScope(t('w'), { env: t.env }));
  assert.deepStrictEqual([defined(got.members.find((m) => m.rel === 'app/old')).files, got.other], [[own], 1]);
});

test('sessionsOf: a transcript with no cwd row is the first member\'s by rel whose folder holds it', () => {
  const t = usageFx.tree({
    w: { stamp: true, git: true, record: { role: 'root', children: ['web/admin', 'web-admin'] } },
    'w/web-admin': { stamp: true, git: true, record: { parent: '..' } },
    'w/web/admin': { stamp: true, git: true, record: { parent: '../..' } },
  });
  usageFx.session(t, t('w/web/admin'), 's-slash');
  const bare = usageFx.session(t, t('w/web-admin'), 's-none', { rows: [{ type: 'user', message: { content: 'x' } }] });
  const got = sessionsOf(usageScope(t('w'), { env: t.env }));
  assert.ok(defined(got.members.find((m) => m.rel === 'web-admin')).files.includes(bare));
  assert.ok(!defined(got.members.find((m) => m.rel === 'web/admin')).files.includes(bare));
});

test('sessionsOf: a cwd in another letter case, and one through a symlinked folder, is still the member\'s', () => {
  const t = scopeTree();
  const files = [];
  if (process.platform === 'darwin' || process.platform === 'win32') files.push(usageFx.session(t, t('ws/api'), 's-case', { cwd: t('ws/api').toUpperCase() }));
  if (process.platform !== 'win32') {
    const link = path.join(t.top, 'api-link');
    fs.symlinkSync(t('ws/api'), link);
    files.push(usageFx.session(t, t('ws/api'), 's-link', { cwd: link }));
  }
  const got = sessionsOf(usageScope(t('ws'), { env: t.env }));
  for (const f of files) assert.ok(defined(got.members.find((m) => m.rel === 'api')).files.includes(f), f);
  assert.strictEqual(got.other, 0);
});

test('--scope: the lines of a root with two children, one gone child and one outsider', () => {
  const t = scopeTree({ ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web', 'old'] } } });
  const f0 = usageFx.session(t, t('ws'), 's0');
  const f1 = usageFx.session(t, t('ws/api'), 's1');
  const f2 = usageFx.session(t, t('ws/web'), 's2');
  usageFx.session(t, t('ws'), 's-out', { cwd: path.join(t('ws'), 'elsewhere') });
  const r = usageCli(t, t('ws'), ['--scope']);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.out, [
    'scope: 3 projects',
    `project: .\t${t('ws')}\t1`, `project: api\t${t('ws/api')}\t1`, `project: web\t${t('ws/web')}\t1`,
    'left-out: old\tgone',
    `session: s0\t.\t${f0}`, `session: s1\tapi\t${f1}`, `session: s2\tweb\t${f2}`,
    'other-start-folder: 1', '',
  ].join('\n'));
  const child = usageCli(t, t('ws/api'), ['--scope']);
  assert.strictEqual(child.out.split('\n')[0], 'scope: 1 projects');
  assert.strictEqual(child.out.split('\n').filter((l) => l.startsWith('project: ')).length, 1);
  assert.ok(!/^left-out: /m.test(child.out));
});

test('--scope at a root whose one child is left out: ignored, gone, naming another parent', () => {
  const cases: [TreeSpec, string][] = [
    [{ one: { stamp: true, git: true, record: { role: 'root', ignoredChildren: ['legacy'] } }, 'one/legacy': { stamp: true, git: true } }, 'left-out: legacy\tignored'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['old'] } } }, 'left-out: old\tgone'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['x'] } }, 'one/x': { stamp: true, git: true } }, 'left-out: x\tnames another parent'],
  ];
  for (const [spec, want] of cases) {
    const t = usageFx.tree(spec);
    const r = usageCli(t, t('one'), ['--scope']);
    const lines = r.out.split('\n');
    assert.deepStrictEqual([lines[0], lines.filter((l) => l.startsWith('project: ')).length, lines.filter((l) => l.startsWith('left-out: '))], ['scope: 1 projects', 1, [want]], want);
  }
});

test('--scope leaves the live session and each --exclude-session out of the counts and the session lines, naming each once (3.12 #6)', () => {
  const t = scopeTree();
  const f0 = usageFx.session(t, t('ws'), 's0');
  usageFx.session(t, t('ws'), 's-live');
  usageFx.session(t, t('ws/api'), 's-skip');
  const f1 = usageFx.session(t, t('ws/api'), 's1');
  const r = usageCli(t, t('ws'), ['--scope', '--exclude-session', 's-skip'], { CLAUDE_CODE_SESSION_ID: 's-live' });
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.out, [
    'scope: 3 projects',
    `project: .\t${t('ws')}\t1`, `project: api\t${t('ws/api')}\t1`, `project: web\t${t('ws/web')}\t0`,
    `session: s0\t.\t${f0}`, `session: s1\tapi\t${f1}`,
    'excluded: s-live\t.\tCLAUDE_CODE_SESSION_ID', 'excluded: s-skip\tapi\t--exclude-session', '',
  ].join('\n'));
  // the rollup's own count per project agrees
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json', '--exclude-session', 's-skip'], { CLAUDE_CODE_SESSION_ID: 's-live' }));
  assert.deepStrictEqual(json.projects.map((p: { sessions: number }) => p.sessions), [1, 1, 0]);
});

test('--scope with a folder named: exit 1 with the usage lines, nothing on stdout', () => {
  const t = scopeTree();
  const r = usageCli(t, t('ws'), [t.config, '--scope']);
  assert.deepStrictEqual([r.code, r.out], [1, '']);
  assert.match(r.err, /^usage: analyze-usage\.js/m);
  assert.match(r.err, /--scope/);
});

test('--scope prints no row text and reads heads only', () => {
  const t = scopeTree();
  const scopeSessions: [string, string][] = [['ws', 's0'], ['ws/api', 's1']];
  for (const [rel, sid] of scopeSessions) {
    const f = usageFx.session(t, t(rel), sid, { rows: [{ type: 'user', cwd: t(rel), message: { role: 'user', content: 'W2-TEXT-MARK prompt' } }] });
    fs.appendFileSync(f, 'x'.repeat(2 * 1048576));
  }
  const r = usageCli(t, t('ws'), ['--scope']);
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(!r.out.includes('W2-TEXT-MARK'));
  assert.ok(r.out.endsWith('\n') && r.out.split('\n').filter(Boolean).every((l) => /^(scope|project|left-out|session|excluded|other-start-folder|note): /.test(l)), r.out);
});

test('no path named, one project: the rollup, --json and --inventory equal the named folder\'s (a guard)', () => {
  const t = usageFx.tree({ solo: { stamp: true, git: true } });
  usageFx.session(t, t('solo'), 's1', { at: Date.parse('2026-11-01T10:00:00.000Z') });
  usageFx.session(t, t('solo'), 's2', { at: Date.parse('2026-11-01T11:00:00.000Z') });
  const folder = path.join(t.config, 'projects', usageFx.encode(t('solo')));
  for (const extra of [[], ['--json'], ['--inventory', path.join(t('solo'), '.claude')]]) {
    const bare = usageCli(t, t('solo'), extra);
    const named = usageCli(t, t('solo'), [folder, ...extra]);
    assert.strictEqual(bare.code, 0, bare.err);
    assert.strictEqual(bare.out, named.out, extra.join(' '));
  }
});

test('started in a sub-folder, the project\'s sessions are read and the note is printed', () => {
  const t = scopeTree();
  fs.mkdirSync(path.join(t('ws/api'), 'src'), { recursive: true });
  usageFx.session(t, t('ws/api'), 's-api');
  const r = usageCli(t, path.join(t('ws/api'), 'src'), []);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /s-api/);
  assert.match(r.out, /scope: started in src - the sessions read are those started at the project root/);
});

test('a named folder is read whole, whatever each transcript\'s cwd', () => {
  const t = scopeTree();
  usageFx.session(t, t('ws'), 's-own');
  usageFx.session(t, t('ws'), 's-other', { cwd: path.join(t('ws'), 'elsewhere') });
  const r = usageCli(t, t('ws'), [path.join(t.config, 'projects', usageFx.encode(t('ws')))]);
  assert.match(r.out, /s-own/);
  assert.match(r.out, /s-other/);
});

test('no transcript folder at all: exit 1 and the message of today (a guard)', () => {
  const t = usageFx.tree({ solo: { stamp: true, git: true } });
  const r = usageCli(t, t('solo'), []);
  assert.strictEqual(r.code, 1);
  assert.match(r.err, /ENOENT/);
});
