#!/usr/bin/env node
// Behavior tests for two shapes guard-read-whole-file.js refused though nothing large reaches the context: a loop that cats
// named small files through `$f`, and a git object piped into a format check. Each pass stands beside its neighbours that
// still stop.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';

isolateHookSuite({ ownTmp: true });

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-read-whole-file.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-read-shapes-')));
const ROOT = fs.mkdtempSync(path.join(TMP, 'root-'));
process.env.CLAUDE_PROJECT_DIR = ROOT;
process.env.ALFRED_CODE_DOCS_PATH = path.join(TMP, 'ledger');

const linesOf = (n: number) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
const put = (rel: string, lineCount: number): string => {
  const file = path.join(ROOT, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, linesOf(lineCount));
  return file;
};
const git = (...args: string[]) => assert.equal(spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: ROOT, encoding: 'utf8' }).status, 0, args.join(' '));
for (const name of ['general', 'csharp']) put(`docs/preferences/${name}-PREFERENCES.md`, 20);
put('docs/preferences/huge-PREFERENCES.md', 500);
put('src/general.ts', 500);
for (let i = 0; i < 10; i++) put(`skills/s${i}/SKILL.md`, 100);
const big = put('src/big.ts', 1000);
git('init', '-q');
git('add', 'src');
git('commit', '-q', '-m', 'seed');

const run = (payload: Record<string, unknown>) => legacyBlock(spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), encoding: 'utf8', cwd: ROOT, env: process.env }));
const sid = () => `rs-${Math.random().toString(36).slice(2)}`;
const shell = (command: string) => run({ tool_name: 'Bash', tool_input: { command }, session_id: sid(), cwd: ROOT });
const passes = (command: string) => { const r = shell(command); assert.equal(r.status, 0, `${command}: ${r.stderr}`); };
const stops = (command: string) => assert.equal(shell(command).status, 2, command);

const prefs = (list: string, body = 'cat "docs/preferences/$f-PREFERENCES.md"') => `for f in ${list}; do ${body}; done`;

test('a loop that cats named small files through its variable is no sweep', () => {
  passes(prefs('general csharp'));
  passes(prefs('general csharp', 'echo "== $f"; cat docs/preferences/${f}-PREFERENCES.md'));
  passes(`${prefs('general csharp')} && git status`);
  passes('for f in s0 s1 s2; do cat skills/$f/SKILL.md; done');
});

test('the same loop stays a sweep past the size limit, or where the guard cannot name every file it prints', () => {
  stops(prefs('general huge'));
  stops('for f in s0 s1 s2 s3 s4 s5 s6 s7 s8 s9; do cat skills/$f/SKILL.md; done');
  stops('for f in s0 s1 s2; do cat skills/$f/SKILL.md; cat skills/$f/SKILL.md; done');
  stops(prefs('general nowhere'));
  stops(prefs('general $OTHER'));
  stops(prefs('$(ls docs/preferences)'));
  stops(prefs('general', 'cat docs/preferences/$f*.md'));
  stops(prefs('general', 'cat "docs/preferences/$f-PREFERENCES.md" src/$f.ts'));
  stops(prefs('general', 'cat "docs/preferences/$f-PREFERENCES.md"; cat src/$f.ts'));
  stops(prefs('general', 'cat $d/$f.ts'));
  stops('for d in skills; do cat ${d}/s0/SKILL.md; done');
  stops('for f in s0; do cat $f/SKILL.md; done');
  stops(prefs('general', 'f=big; cat src/$f.ts'));
  stops(prefs('general', 'read f; cat docs/preferences/$f-PREFERENCES.md'));
  stops(prefs('general', 'cd src; cat $f.ts'));
  stops(`cd docs && ${prefs('general', 'cat preferences/$f-PREFERENCES.md')}; cd ../src && for f in general; do cat ./$f.ts; done`);
});

const check = (tail: string, source = 'git show :src/big.ts') => `${source} | ${tail}`;

test('a git object piped straight into a format check prints nothing of the file', () => {
  passes(check('npx prettier --check --stdin-filepath src/big.ts'));
  passes(check('npx --no-install prettier -c --stdin-filepath=src/big.ts 2>&1', 'git show HEAD:src/big.ts'));
  passes(check('pnpm exec prettier --list-different --stdin-filepath src/big.ts', `cat ${big}`));
});

test('a pipe that is no check, or that prints on the way, still stops', () => {
  stops(check('npx prettier --stdin-filepath src/big.ts'));
  stops(check('npx prettier --check --write --stdin-filepath src/big.ts'));
  stops(check('npx prettier --check --stdin-filepath node_modules/x/big.ts'));
  stops(check('tee /dev/stderr | npx prettier --check --stdin-filepath src/big.ts'));
  stops(check('npx prettier --check --stdin-filepath src/big.ts', 'git show :src/big.ts >&2'));
  stops(check('npx prettier --check --stdin-filepath src/big.ts | cat', 'git show :src/big.ts'));
  stops(check('npx -c cat prettier --check --stdin-filepath src/big.ts'));
  stops(check('./prettier-print --check --stdin-filepath src/big.ts'));
});
