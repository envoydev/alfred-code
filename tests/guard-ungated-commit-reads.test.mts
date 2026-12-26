// The commit gate's readers of raw text: a numstat listing, a refspec, and a transcript that is read in chunks.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REVIEW_ROW, isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { numstatRows, splitRefspec } from '../stack/hooks/guard-ungated-commit-git-text.mts';
import { transcriptScan } from '../stack/hooks/guard-ungated-commit-scan.mts';
import type { UngatedCommitContext } from '../stack/hooks/guard-ungated-commit-context.mts';

isolateHookSuite();

const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-reads-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// The scan reads the file in chunks of this many bytes.
const CHUNK = 4 * 1024 * 1024;
const MARK = '\u2019';
const typed = (text: string, second: number): string => JSON.stringify({ type: 'user', timestamp: `2026-11-27T10:00:0${second}Z`, message: { role: 'user', content: text } });
// A row that says nothing, `bytes` long with its line break.
const filler = (bytes: number): string => {
  const empty = JSON.stringify({ type: 'system', content: '' });
  return `${JSON.stringify({ type: 'system', content: 'x'.repeat(bytes - empty.length - 1) })}\n`;
};
const scanOf = (name: string, text: string) => {
  const file = path.join(TMP, name);
  fs.writeFileSync(file, text);
  return { payload: { transcript_path: file, session_id: 's1' }, root: TMP, projectDir: TMP, REVIEW_PROOF: {} } as unknown as UngatedCommitContext;
};

test('a numstat listing gives each file its churn, a binary file none, and a rename its new path', () => {
  assert.deepStrictEqual(numstatRows('3\t1\tsrc/a.ts\0-\t-\tlogo.png\x002\t0\t\0old name.ts\0new name.ts\0'), [
    { path: 'src/a.ts', churn: 4, binary: false }, { path: 'logo.png', churn: 0, binary: true }, { path: 'new name.ts', churn: 2, binary: false },
  ]);
  assert.deepStrictEqual(numstatRows('1\t1\ta\tb\nc.ts\0'), [{ path: 'a\tb\nc.ts', churn: 2, binary: false }], 'a tab and a line break stay in the path');
  assert.deepStrictEqual(numstatRows(''), []);
  assert.deepStrictEqual(numstatRows('1\t0\t\0old.ts'), [], 'a rename cut before its new path names no file');
});

test('a refspec splits into its sides, its force mark dropped', () => {
  assert.deepStrictEqual(splitRefspec('main'), { src: 'main', dst: null });
  assert.deepStrictEqual(splitRefspec('+HEAD:refs/heads/main'), { src: 'HEAD', dst: 'refs/heads/main' });
  assert.deepStrictEqual(splitRefspec(':gone'), { src: '', dst: 'gone' });
  assert.deepStrictEqual(splitRefspec('topic:'), { src: 'topic', dst: '' });
});

// A transcript that opens with `head`, then the user's refusal with its mark's first byte `cut` bytes before the chunk edge.
const refusalAt = (head: string, cut: number): string => {
  const later = typed(`don${MARK}t commit it`, 5);
  const beforeMark = Buffer.byteLength(later.slice(0, later.indexOf(MARK)));
  const text = `${head}${filler(CHUNK - cut - beforeMark - Buffer.byteLength(head))}${later}\n`;
  assert.strictEqual(Buffer.from(text).indexOf(MARK), CHUNK - cut, 'the mark stands where the case puts it');
  return text;
};

test('a character that two chunks of the transcript share is read whole', () => {
  for (const cut of [1, 2]) {
    const ctx = scanOf(`cut-${cut}.jsonl`, refusalAt(`${typed('commit it', 1)}\n`, cut));
    assert.deepStrictEqual(transcriptScan(ctx).typedRaw.map((turn) => turn.text), ['commit it', `don${MARK}t commit it`]);
  }
});

test('a refusal whose apostrophe crosses the chunk edge takes back the commit the user had asked for', () => {
  const dir = path.join(TMP, 'repo');
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const git = (...args: string[]) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  spawnSync('git', ['init', '-q', dir]);
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  fs.writeFileSync(path.join(dir, 'b.txt'), Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'));
  git('add', 'b.txt');
  const asked = `${REVIEW_ROW}\n${typed('commit it', 1)}\n`;
  const decide = (name: string, transcript: string): number | null => {
    const file = path.join(TMP, name);
    fs.writeFileSync(file, transcript);
    // the receipt comes after the transcript began: an older one is another session's
    const receipt = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'the parser change', '--authorized', 'commit it', '--probe', 'npm test 12/12', '--format', 'npx prettier --check', '--findings', 'none'], { cwd: dir, encoding: 'utf8', env });
    assert.strictEqual(receipt.status, 0, receipt.stderr);
    const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'reads-test', tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: dir, transcript_path: file });
    return legacyBlock(spawnSync(process.execPath, [GUARD], { input, cwd: dir, encoding: 'utf8', env })).status;
  };
  assert.strictEqual(decide('asked.jsonl', asked), 0, 'the commit the user asked for passes');
  assert.strictEqual(decide('refused.jsonl', refusalAt(asked, 900)), 2, 'a refusal inside one chunk holds it');
  for (const cut of [1, 2]) assert.strictEqual(decide(`edge-${cut}.jsonl`, refusalAt(asked, cut)), 2, `a refusal cut ${cut} byte(s) into its mark holds it`);
});

test('a transcript with no last line break and one that does not exist are both read', () => {
  assert.deepStrictEqual(transcriptScan(scanOf('open.jsonl', typed('commit it', 1))).typedRaw.map((turn) => turn.text), ['commit it']);
  assert.deepStrictEqual(transcriptScan({ payload: { transcript_path: path.join(TMP, 'none.jsonl') }, root: TMP, projectDir: TMP, REVIEW_PROOF: {} } as unknown as UngatedCommitContext).typedRaw, []);
});
