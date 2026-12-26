// tests/docs-engine-faults.test.mts - the docs engine on the input and the failures its main suite does not reach: a
// command name the dispatch table inherits, a merged overlay whose folder no longer matches its branch, a merge whose
// temp files cannot be written, a time budget that runs out, and what a Windows checkout, a package of a monorepo or a
// name with a space, an accent or a slash hands it.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { repo, section, HOOKS } from './docs-fixture.mts';
// No inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();
type Engine = typeof import('../stack/hooks/docs-command.mts');

const PATTERNS = section('orders', 'src/Api/Orders/**', 'Refunds are ledgered before the payment call.');
const ORDERS = (body: string): string => `## orders\n<!-- id: orders -->\n<!-- covers: src/Api/Orders/** -->\n${body}\n`;

test('a command name Object.prototype holds prints the usage and exits 1, as any unknown command does', () => {
  const r = repo({ docs: { 'references/patterns.md': PATTERNS } });
  try {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const out = r.cli([name]);
      assert.strictEqual(out.status, 1, `${name}: ${out.stdout}${out.stderr}`);
      assert.match(out.stdout, /^usage: docs\.js where <path\.\.\.>/, name);
      assert.strictEqual(out.stderr, '', name);
    }
  } finally { r.rm(); }
});

test('promote --merged passes over a merged overlay kept under a folder its recorded branch no longer names', () => {
  const r = repo({ files: { 'src/Api/Orders/Refund.cs': 'class Refund {}\n' }, docs: { 'references/patterns.md': PATTERNS } });
  try {
    r.git('switch', '-qc', 'feat/moved');
    r.write('src/Api/Orders/Refund.cs', 'class Refund { /* moved */ }\n');
    r.git('add', '-A'); r.git('commit', '-qm', 'work on feat/moved');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.git('switch', '-q', 'develop');
    r.git('merge', '-q', '--no-ff', '-m', 'merge', 'feat/moved');
    fs.renameSync(path.join(r.root, '.claude/docs/.branches/feat-moved'), path.join(r.root, '.claude/docs/.branches/moved'));
    const out = r.cli(['promote', '--merged']);
    assert.strictEqual(out.status, 0, out.stderr);
    assert.match(out.stdout, /^nothing merged$/m);
    assert.doesNotMatch(r.read('.claude/docs/architecture/references/patterns.md'), /capped/, 'nothing was folded');
    assert.ok(r.exists('.claude/docs/.branches/moved/BASE.json'), 'the overlay stays for promote <branch> or prune');
  } finally { r.rm(); }
});

test('a merge whose temp files cannot be written leaves no docs-merge folder behind', async (t) => {
  const r = repo({ files: { 'src/Api/Orders/Refund.cs': 'class Refund {}\n' }, docs: { 'references/patterns.md': PATTERNS } });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-faults-tmp-'));
  const saved = Object.fromEntries(['TMPDIR', 'TEMP', 'TMP', 'CLAUDE_PROJECT_DIR', 'ALFRED_CODE_DOCS_PATH'].map((k) => [k, process.env[k]]));
  try {
    // A branch version whose base mainline has since moved: reading the section merges the two through temp files.
    r.git('switch', '-qc', 'feat/x');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.write('.claude/docs/architecture/references/patterns.md', section('orders', 'src/Api/Orders/**', 'Refunds are ledgered after the payment call.'));
    for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = tmp;
    process.env.CLAUDE_PROJECT_DIR = r.root;
    process.env.ALFRED_CODE_DOCS_PATH = '.claude/docs';
    const engine: Engine = await import(`${pathToFileURL(path.join(HOOKS, 'docs-command.mts')).href}?faults=${Date.now()}`);
    const writeFileSync = fs.writeFileSync;
    t.mock.method(fs, 'writeFileSync', (file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      if (String(file).startsWith(path.join(tmp, 'docs-merge-'))) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      writeFileSync(file, data, options);
    });
    assert.throws(() => engine.sections(path.join(r.root, '.claude/docs/architecture/references/patterns.md')), /ENOSPC/);
    assert.deepStrictEqual(fs.readdirSync(tmp).filter((n) => n.startsWith('docs-merge-')), []);
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(tmp, { recursive: true, force: true });
    r.rm();
  }
});

let loads = 0;
// The engine loaded in this process for one project. It reads both keys while it loads, so they are put back at once.
async function engineAt(root: string): Promise<Engine> {
  const saved = Object.fromEntries(['CLAUDE_PROJECT_DIR', 'ALFRED_CODE_DOCS_PATH'].map((k) => [k, process.env[k]]));
  process.env.CLAUDE_PROJECT_DIR = root;
  process.env.ALFRED_CODE_DOCS_PATH = '.claude/docs';
  try { return await import(`${pathToFileURL(path.join(HOOKS, 'docs-command.mts')).href}?at=${++loads}`); }
  finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
// Every spawnSync of a git subcommand answers as one its timeout killed, until the returned call puts it back.
function cutGit(subcommand: string): () => void {
  const real = childProcess.spawnSync;
  const cut = { pid: 0, status: null, signal: 'SIGTERM', stdout: '', stderr: '', output: [], error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
  Object.assign(childProcess, { spawnSync: (command: string, args: string[], options: object) => (args.includes(subcommand) ? cut : real(command, args, options)) });
  syncBuiltinESMExports();
  return () => { Object.assign(childProcess, { spawnSync: real }); syncBuiltinESMExports(); };
}
const MAP = '.claude/docs/architecture/references/patterns.md';
const SNAPSHOT = '.claude/docs/.branches/feat-x/BASE.json';
const crlf = (text: string): string => text.replace(/\n/g, '\r\n');
const unstamped = (text: string): string => text.replace(/<!-- captured: [^\n]*\n/g, '');

test('a CRLF doc keeps its line ends, its fences and its blank lines through set, seed-ids and promote', () => {
  const fenced = 'Text.\n\n```bash\n## not a heading\n```\n';
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': crlf(`# Map\n\n## one\n<!-- id: one -->\n${fenced}\n## two\nMore.\n`) } });
  try {
    assert.doesNotMatch(r.cli(['toc', 'patterns']).stdout, /not a heading/, 'a line inside a fence is no section');
    assert.strictEqual(r.cli(['set', 'patterns#one'], '## one\nNew text.\n').status, 0);
    assert.strictEqual(unstamped(r.read(MAP)), crlf('# Map\n\n## one\n<!-- id: one -->\nNew text.\n\n## two\nMore.\n'));
    assert.match(r.cli(['seed-ids']).stdout, /^1 ids added$/m);
    assert.strictEqual(unstamped(r.read(MAP)), crlf('# Map\n\n## one\n<!-- id: one -->\nNew text.\n\n## two\n<!-- id: two -->\nMore.\n'));
    r.git('switch', '-qc', 'feat/x');
    r.write('src/a.cs', 'two\n');
    r.git('commit', '-qam', 'work');
    assert.strictEqual(r.cli(['set', 'patterns#one'], '## one\nBranch text.\n').status, 0);
    assert.strictEqual(r.cli(['set', 'patterns#three'], '## three\nAdded.\n').status, 0);
    r.git('switch', '-q', 'develop');
    r.git('merge', '-q', '--no-ff', '-m', 'merge', 'feat/x');
    assert.match(r.cli(['promote', '--merged']).stdout, /patterns#one: merged/);
    assert.strictEqual(unstamped(r.read(MAP)), crlf('# Map\n\n## one\n<!-- id: one -->\nBranch text.\n\n## two\n<!-- id: two -->\nMore.\n\n## three\n<!-- id: three -->\nAdded.\n'));
  } finally { r.rm(); }
});

test('a snapshot the time budget cut leaves the recorded one as it was', async () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  let restore = (): void => {};
  try {
    r.git('switch', '-qc', 'feat/x');
    r.write('src/a.cs', 'two\n');
    r.git('commit', '-qam', 'work');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.write('src/a.cs', 'three\n');
    r.git('commit', '-qam', 'more work');
    const recorded = r.read(SNAPSHOT);
    const spent = await engineAt(r.root);
    spent.status(); // the branch and the mode are known before the budget ends
    spent.setDeadline(Date.now());
    spent.refreshBaseMeta();
    assert.strictEqual(r.read(SNAPSHOT), recorded, 'a budget already spent');
    const cut = await engineAt(r.root);
    cut.setDeadline(Date.now() + 60000);
    restore = cutGit('--is-ancestor');
    cut.refreshBaseMeta();
    restore();
    assert.strictEqual(cut.outOfTime(), true, 'a cut ancestry check is out of time');
    assert.strictEqual(r.read(SNAPSHOT), recorded, 'one git call cut short');
    const inTime = await engineAt(r.root);
    inTime.setDeadline(Date.now() + 60000);
    inTime.refreshBaseMeta();
    assert.strictEqual(JSON.parse(r.read(SNAPSHOT)).head, r.git('rev-parse', 'HEAD'), 'the next start takes it');
  } finally { restore(); r.rm(); }
});

test('a promote the time budget cut folds nothing, flags no conflict and is taken up again', async () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  let restore = (): void => {};
  try {
    r.git('switch', '-qc', 'feat/x');
    r.write('src/a.cs', 'two\n');
    r.git('commit', '-qam', 'work');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.git('switch', '-q', 'develop');
    r.git('merge', '-q', '--no-ff', '-m', 'merge', 'feat/x');
    const mainline = r.read(MAP);
    const cut = await engineAt(r.root);
    cut.setDeadline(Date.now() + 60000);
    restore = cutGit('merge-file');
    cut.autoPromote();
    restore();
    assert.strictEqual(r.read(MAP), mainline);
    assert.ok(!r.exists('.claude/docs/.branches/feat-x/.conflict'), 'no conflict nobody made');
    assert.match(r.cli(['promote', '--merged']).stdout, /patterns#orders: merged/);
    assert.match(r.read(MAP), /Refunds are capped/);
  } finally { restore(); r.rm(); }
});

test('a spent time budget reads no unmerged branch as landed', async () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  try {
    r.git('switch', '-qc', 'feat/x');
    r.git('rm', '-q', 'src/a.cs');
    r.git('commit', '-qm', 'drop a file');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.git('switch', '-q', 'develop');
    const docs = await engineAt(r.root);
    assert.deepStrictEqual(docs.status().deletedUnmerged, []);
    docs.setDeadline(Date.now());
    assert.deepStrictEqual(docs.autoPromote(), []);
    assert.ok(!r.exists('.claude/docs/.branches/feat-x/.conflict'));
    assert.ok(r.exists('.claude/docs/.branches/feat-x/architecture/references/patterns/orders.md'), 'the branch keeps its version');
  } finally { r.rm(); }
});

test('one git call cut, with no budget set, folds in no unmerged branch', async () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  const real = childProcess.execFileSync;
  try {
    r.git('switch', '-qc', 'feat/x');
    r.git('rm', '-q', 'src/a.cs');
    r.git('commit', '-qm', 'drop a file');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.git('switch', '-q', 'develop');
    const docs = await engineAt(r.root);
    Object.assign(childProcess, { execFileSync: (command: string, args: string[], options: object) => {
      if (args.includes('cat-file')) throw Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT', status: null, signal: 'SIGTERM' });
      return real(command, args, options);
    } });
    syncBuiltinESMExports();
    assert.deepStrictEqual(docs.autoPromote(), []);
    assert.ok(r.exists('.claude/docs/.branches/feat-x/architecture/references/patterns/orders.md'), 'the branch keeps its version');
  } finally { Object.assign(childProcess, { execFileSync: real }); syncBuiltinESMExports(); r.rm(); }
});

test('prune deletes no overlay where git gives no list of branches, and says so', { skip: process.platform === 'win32' && 'the stand-in for git is a shell script' }, () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-git-'));
  try {
    r.git('switch', '-qc', 'feat/x');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    const updated = new Date(Date.now() - 31 * 86400000).toISOString();
    r.write(SNAPSHOT, JSON.stringify({ ...JSON.parse(r.read(SNAPSHOT)), updated }));
    r.git('switch', '-q', 'develop');
    for (const act of ['exit 1', 'exec sleep 20']) {
      fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" for-each-ref "*) ${act};; esac\nPATH="\${PATH#*:}" exec git "$@"\n`, { mode: 0o755 });
      const out = r.cli(['prune'], undefined, { PATH: `${bin}:${process.env.PATH}` });
      assert.deepStrictEqual([out.status, out.stdout.trim()], [1, 'git gave no answer on the branches, so nothing was pruned - run it again'], act);
      assert.ok(r.exists('.claude/docs/.branches/feat-x/architecture/references/patterns/orders.md'), act);
    }
    assert.strictEqual(r.cli(['prune']).stdout.trim(), 'nothing to prune', 'a live branch');
    r.git('branch', '-qD', 'feat/x');
    assert.strictEqual(r.cli(['prune']).stdout.trim(), 'pruned: feat-x', 'a branch gone for 31 days');
  } finally { fs.rmSync(bin, { recursive: true, force: true }); r.rm(); }
});

test('a promote one git call of which runs out of time says so and exits 1, and the branch keeps its version', { skip: process.platform === 'win32' && 'the stand-in for git is a shell script' }, () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-git-'));
  try {
    r.git('switch', '-qc', 'feat/x');
    r.write('src/a.cs', 'two\n');
    r.git('commit', '-qam', 'work');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.git('switch', '-q', 'develop');
    r.git('merge', '-q', '--no-ff', '-m', 'merge', 'feat/x');
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\ncase " $* " in *" merge-file "*) exec sleep 20;; esac\nPATH="${PATH#*:}" exec git "$@"\n', { mode: 0o755 });
    for (const which of ['feat/x', '--merged']) {
      const out = r.cli(['promote', which], undefined, { PATH: `${bin}:${process.env.PATH}` });
      assert.deepStrictEqual([out.status, out.stdout.trim()], [1, 'a git call ran out of time, so some sections were left as they were - run it again'], which);
      assert.ok(r.exists('.claude/docs/.branches/feat-x/architecture/references/patterns/orders.md'), which);
    }
    assert.match(r.cli(['promote', '--merged']).stdout, /patterns#orders: merged/);
  } finally { fs.rmSync(bin, { recursive: true, force: true }); r.rm(); }
});

test('status names a section the mainline could not fold in from its own older version, until it is settled', () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  try {
    r.git('branch', '-m', 'release/next');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    r.git('update-ref', 'refs/remotes/origin/release/next', 'HEAD');
    r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release/next');
    r.write(MAP, r.read(MAP).replace('ledgered before', 'ledgered after'));
    assert.match(r.cli(['promote', '--merged']).stdout, /patterns#orders: conflict/);
    assert.match(r.cli(['status']).stdout, /^conflicts of this branch's own older version: patterns#orders - 'show <file>#<id> --conflict release\/next' /m);
    assert.match(r.cli(['show', 'patterns#orders', '--conflict', 'release/next']).stdout, /Refunds are capped/);
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Settled.')).status, 0);
    assert.doesNotMatch(r.cli(['status']).stdout, /own older version/);
  } finally { r.rm(); }
});

test('prune and promote take no dots for a branch name', () => {
  const r = repo({ docs: { 'references/patterns.md': PATTERNS } });
  try {
    r.write('.claude/docs/.branches/feat-x/BASE.json', '{}');
    for (const name of ['..', '.', '../']) {
      assert.strictEqual(r.cli(['prune', name]).stdout.trim(), 'nothing to prune', name);
      assert.match(r.cli(['promote', name]).stdout, /^no doc overrides for /, name);
    }
    assert.ok(r.exists(MAP) && r.exists('.claude/docs/.branches/feat-x/BASE.json'), 'the docs and the overlay stand');
    assert.strictEqual(r.cli(['prune', 'feat/x']).stdout.trim(), 'pruned: feat-x');
  } finally { r.rm(); }
});

test('a byte order mark a Windows tool wrote hides no heading and no watch entry', () => {
  const entry = { kind: 'orders', globs: ['src/Api/Orders/**'], sections: ['patterns#orders'] };
  const r = repo({ docs: { 'references/patterns.md': PATTERNS, 'references/marked.md': '\uFEFF## top\n<!-- id: top -->\nText.\n', 'watch.json': `\uFEFF${JSON.stringify({ watch: [entry] })}` } });
  try {
    assert.strictEqual(r.cli(['set', 'patterns#orders'], `\uFEFF${ORDERS('Refunds are capped.')}`).status, 0);
    assert.strictEqual(r.read(MAP).match(/^\uFEFF?## orders/gm)?.length, 1, r.read(MAP));
    assert.match(r.cli(['toc', 'marked']).stdout, /^marked#top /);
    assert.match(r.cli(['watch', 'src/Api/Orders/Refund.cs']).stdout, /^orders: /);
    const merged = r.cli(['watch-merge', 'architecture', '--kind', 'orders'], `\uFEFF${JSON.stringify([entry])}`);
    assert.match(merged.stdout, /^watch-merge architecture: kept 0, replaced 1 with 1$/m);
  } finally { r.rm(); }
});

test('a byte order mark in a JSON file the orientation block counts leaves it countable', () => {
  const r = repo({
    files: { 'src/codes.json': `\uFEFF${JSON.stringify([{ code: 'a' }, { code: 'b' }])}` },
    docs: { 'references/patterns.md': PATTERNS, 'ORIENTATION.md': 'There are 2 codes in `src/codes.json`.\n' },
  });
  try {
    assert.doesNotMatch(r.cli(['lint', 'architecture']).stdout, /src\/codes\.json/);
    r.write('.claude/docs/architecture/ORIENTATION.md', 'There are 3 codes in `src/codes.json`.\n');
    assert.match(r.cli(['lint', 'architecture']).stdout, /claims 3 entries in src\/codes\.json, which holds 2/);
  } finally { r.rm(); }
});

test("a byte order mark in watch.json leaves a wrong 'architecture: ' entry on the map's side of lint", () => {
  const r = repo({ docs: { 'references/patterns.md': PATTERNS, 'watch.json': `\uFEFF${JSON.stringify({ watch: [{ kind: 'architecture: api', globs: 'src/**', sections: ['patterns#orders'] }] })}` } });
  try {
    assert.match(r.cli(['lint', 'architecture', '--map']).stdout, /PROBLEM .*watch\[0\]/);
    assert.doesNotMatch(r.cli(['lint', 'architecture', '--no-map']).stdout, /watch\[0\]/);
  } finally { r.rm(); }
});

test('a section written where core.abbrev is short carries a stamp every reader takes, and only the newest one', () => {
  const r = repo({ files: { 'src/Api/Orders/Refund.cs': 'class Refund {}\n' }, docs: { 'references/patterns.md': PATTERNS } });
  try {
    r.git('config', 'core.abbrev', '4');
    for (const body of ['Refunds are capped.', 'Refunds are capped at 30 days.']) assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS(body)).status, 0);
    assert.strictEqual(r.read(MAP).match(/<!-- captured: /g)?.length, 1, r.read(MAP));
    assert.match(r.read(MAP), /<!-- captured: [0-9a-f]{7,64}\b/);
    r.write('src/Api/Orders/Refund.cs', 'class Refund { /* moved */ }\n');
    r.git('commit', '-qam', 'the covered file moves on');
    assert.match(r.cli(['stale']).stdout, /^patterns#orders /m);
  } finally { r.rm(); }
});

test('ceilings reads an escaped pipe as text of its cell, so a row lifted with one is listed', () => {
  const table = '| Ceiling | Where | Revisit |\n| --- | --- | --- |\n| `one queue` | src/a.ts | lifted - use a \\| b |\n| `two queues` | src/a.ts | when it fills |';
  const r = repo({ files: { 'src/a.ts': 'x\n' }, docs: { 'ARCHITECTURE.md': section('known-ceilings', 'src/**', table), 'references/patterns.md': PATTERNS } });
  try {
    const out = r.cli(['ceilings']).stdout;
    assert.match(out, /one queue/);
    assert.doesNotMatch(out, /two queues/);
  } finally { r.rm(); }
});

test('where and watch take a path however it is typed', () => {
  const watch = JSON.stringify({ watch: [{ kind: 'orders', globs: ['src/Api/Orders/**'], sections: ['patterns#orders'] }] });
  const r = repo({ files: { 'src/Api/Orders/Refund.cs': 'class Refund {}\n' }, docs: { 'references/patterns.md': PATTERNS, 'watch.json': watch } });
  try {
    for (const typed of ['src/Api/Orders/Refund.cs', './src/Api/Orders/Refund.cs', path.join(r.root, 'src', 'Api', 'Orders', 'Refund.cs')]) {
      assert.match(r.cli(['where', typed]).stdout, /^patterns#orders - /, typed);
      assert.match(r.cli(['watch', typed]).stdout, /^orders: src\/Api\/Orders\/Refund\.cs -> patterns#orders$/m, typed);
    }
    assert.match(r.cli(['where', path.join(r.root, '..', 'elsewhere.cs')]).stdout, /^no section matches/);
  } finally { r.rm(); }
});

test('the orientation check takes C# for a language and reads a name with an accent or a space whole', () => {
  const block = 'C#14 and C#-first code, F#9 scripts.\nThe bank is `src/Zürich/a.cs`, the app `src/My App/b.cs`.\n';
  const r = repo({ files: { 'src/Zürich/a.cs': 'a\n', 'src/My App/b.cs': 'b\n' }, docs: { 'references/patterns.md': PATTERNS, 'ORIENTATION.md': block } });
  try {
    assert.doesNotMatch(r.cli(['lint', 'architecture']).stdout, /PROBLEM ORIENTATION\.md/);
    r.write('.claude/docs/architecture/ORIENTATION.md', `${block}Read patterns#gone, \`src/Zürich/gone.cs\` and \`src/My App/gone.cs\`.\n`);
    const out = r.cli(['lint', 'architecture']).stdout;
    assert.match(out, /a section that does not exist: patterns#gone/);
    assert.match(out, /a path that does not exist: src\/Zürich\/gone\.cs/);
    assert.match(out, /a path that does not exist: src\/My$/m);
  } finally { r.rm(); }
});

test('a default branch with a slash in its name is the mainline, and its last part alone is not', () => {
  const r = repo({ files: { 'src/a.cs': 'one\n' }, docs: { 'references/patterns.md': PATTERNS } });
  try {
    r.git('branch', '-m', 'release/next');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.')).status, 0);
    assert.ok(r.exists('.claude/docs/.branches/release-next/BASE.json'), 'with no default branch known, a branch like any other');
    r.git('update-ref', 'refs/remotes/origin/release/next', 'HEAD');
    r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release/next');
    assert.match(r.cli(['status']).stdout, /^branch: release\/next \(mainline\)$/m);
    assert.match(r.cli(['promote', '--merged']).stdout, /^release\/next \(mainline\) patterns#orders: merged$/m, 'the overlay an older release left there');
    assert.match(r.read(MAP), /Refunds are capped/);
    r.git('switch', '-qc', 'next');
    assert.match(r.cli(['status']).stdout, /^branch: next$/m);
  } finally { r.rm(); }
});

test('a project below the top of its repository sees its own changes under its own paths', async () => {
  const r = repo({ files: { 'pkg/src/Api/Orders/Refund.cs': 'one\n', 'pkg/src/Api/Orders/Old.cs': 'one\n', 'other/b.cs': 'b\n' } });
  try {
    const pkg = path.join(r.root, 'pkg');
    const here = { CLAUDE_PROJECT_DIR: pkg };
    r.write(`pkg/${MAP}`, PATTERNS);
    r.git('add', '-A');
    r.git('commit', '-qm', 'docs');
    assert.strictEqual(r.cli(['set', 'patterns#orders'], ORDERS('Refunds are capped.'), here).status, 0);
    const docs = await engineAt(pkg);
    const snap = docs.snapshot();
    assert.ok(snap);
    r.write('pkg/src/Api/Orders/Refund.cs', 'two\n');
    r.write('other/b.cs', 'c\n');
    assert.deepStrictEqual(docs.changedSince(snap).files, ['src/Api/Orders/Refund.cs'], 'a change in the tree');
    const older = { ...snap, dirty: Object.fromEntries([...Object.keys(snap.dirty), 'src/Api/Orders/Refund.cs'].map((f) => [`pkg/${f}`, '-'])) };
    assert.deepStrictEqual(docs.changedSince(older).files, [], 'a snapshot 3.28.0 took names it from the top: it was dirty before the session');
    r.write('pkg/src/Api/Orders/Old.cs', 'two\n');
    r.git('commit', '-qam', 'work');
    assert.deepStrictEqual(docs.changedSince(snap).files.sort(), ['src/Api/Orders/Old.cs', 'src/Api/Orders/Refund.cs'], 'a change the session committed');
    assert.match(r.cli(['stale'], undefined, here).stdout, /^patterns#orders - 2 covered file\(s\) changed since /m);
  } finally { r.rm(); }
});

test('a nested repository in the tree leaves the dirty files in one batched hash', async () => {
  const r = repo({ files: { 'src/a.cs': 'a\n', 'src/b.cs': 'b\n' } });
  const real = childProcess.execFileSync;
  try {
    r.git('init', '-q', 'vendor/lib');
    r.write('vendor/lib/x.txt', 'x\n');
    r.write('src/a.cs', 'a2\n');
    r.write('src/b.cs', 'b2\n');
    const docs = await engineAt(r.root);
    let hashes = 0;
    Object.assign(childProcess, { execFileSync: (command: string, args: string[], options: object) => { if (args.includes('hash-object')) hashes++; return real(command, args, options); } });
    syncBuiltinESMExports();
    const snap = docs.snapshot();
    assert.ok(snap);
    assert.strictEqual(hashes, 1);
    assert.match(String(snap.dirty['src/a.cs']), /^[0-9a-f]{12}$/);
    assert.strictEqual(snap.dirty['vendor/lib/'], '', 'a folder has no blob');
  } finally { Object.assign(childProcess, { execFileSync: real }); syncBuiltinESMExports(); r.rm(); }
});

test('the decision index drops the quotes of a front matter status, a byte order mark and the number adr-tools puts in a title', () => {
  const r = repo();
  try {
    r.write('.claude/docs/decisions/0001-use-x.md', '\uFEFF---\nstatus: "accepted"\n---\n# Use X\n');
    r.write('.claude/docs/decisions/0002-use-y.md', '# 2. Use Y\n\n## Status\nAccepted\n');
    r.write('.claude/docs/decisions/0003-2fa.md', '# 2-factor login\n\n## Status\nAccepted\n');
    assert.strictEqual(r.cli(['adr', 'index']).status, 0);
    assert.match(r.read('.claude/docs/decisions/DECISIONS.md'), /^\| \[0001\]\(0001-use-x\.md\) \| Use X \| accepted \|$/m);
    assert.match(r.read('.claude/docs/decisions/DECISIONS.md'), /^\| \[0002\]\(0002-use-y\.md\) \| Use Y \| Accepted \|$/m);
    assert.match(r.read('.claude/docs/decisions/DECISIONS.md'), /^\| \[0003\]\(0003-2fa\.md\) \| 2-factor login \| Accepted \|$/m);
  } finally { r.rm(); }
});

test('a covers glob takes a folder name with a space, and a list parted by spaces still splits', () => {
  const docs = { 'references/patterns.md': `${section('app', 'src/My App/**, src/Lib/**', 'The app.')}\n${section('web', 'src/Web/** src/Site/index.ts src/Api/**', 'The web.')}\n${section('ops', 'Makefile Dockerfile scripts/**, src/A B C/**', 'The scripts.')}\n${section('bin', 'bin/run bin/build, docker/Dockerfile deploy/**', 'The tools.')}` };
  const r = repo({ files: { 'src/My App/a.cs': 'a\n' }, docs });
  try {
    for (const p of ['src/My App/a.cs', 'src/Lib/a.cs']) assert.match(r.cli(['where', p]).stdout, /^patterns#app - /, p);
    for (const p of ['Makefile', 'Dockerfile', 'scripts/x.sh', 'src/A B C/d.ts']) assert.match(r.cli(['where', p]).stdout, /^patterns#ops - /, p);
    for (const p of ['bin/run', 'bin/build', 'docker/Dockerfile', 'deploy/a.yml']) assert.match(r.cli(['where', p]).stdout, /^patterns#bin - /, p);
    for (const p of ['src/Web/a.ts', 'src/Site/index.ts', 'src/Api/a.cs']) assert.match(r.cli(['where', p]).stdout, /^patterns#web - /, p);
    for (const text of ['One.', 'Two.']) assert.strictEqual(r.cli(['set', 'patterns#app'], `## app\n${text}\n`).status, 0);
    assert.match(r.read(MAP), /^<!-- covers: src\/My App\/\*\*, src\/Lib\/\*\* -->\n(?:<!-- captured[^\n]*\n)?Two\.$/m, 'a write with no covers line keeps the old one as it was');
  } finally { r.rm(); }
});

test('files and toc count characters, not bytes', () => {
  const text = 'Ærø, no heading.\n';
  const r = repo({ docs: { 'references/notes.md': text } });
  try {
    assert.match(r.cli(['files']).stdout, new RegExp(`notes\\.md \\(${text.length} chars,`));
    assert.match(r.cli(['toc', 'notes']).stdout, new RegExp(`\\(${text.length} chars\\)$`, 'm'));
  } finally { r.rm(); }
});
