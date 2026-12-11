// tests/docs-engine-faults.test.mts - the docs engine on the input and the failures its main suite does not reach: a
// command name the dispatch table inherits, a merged overlay whose folder no longer matches its branch, and a merge whose
// temp files cannot be written.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
