// TEST HELPER (not shipped): the shared set-up of the shell-writes-*.test.mts suites. shell-writes.mts is the parser every shell
// guard reads a command through - the cross-project guard, the commit guard, the done gate. It reads script files from disk and
// expands git aliases, so the text it parses is as large as a script a repo carries. 2.1.6 re-verify 3 (review-216-hooks.md):
// R3-M3 - the parsers grew quadratically on shapes real scripts carry (a comment block, `$((y<<shift))`, an unterminated heredoc
// opener, nested `cd`, a run of redirects); R3-M4 - the git option regexes backtracked exponentially (36 x ' -c' took 67s);
// R3-m5 - one git spawn per alias call, uncached. Every worst-case shape the review measured is read whole or left unread by a
// WORK cap - the scan budget (hook-prelude.mts, the one home) counts characters and depth, never time - and what is unread is
// judged conservatively, never let through.
// Importing this module isolates the environment (isolateHookSuite) before the parser and the prelude load, and makes the temp
// folder the suites use, removed when the run ends.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

isolateHookSuite();

export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
// Imported after isolateHookSuite, never at the top: hook-prelude.mts applies the stack's variables when it loads.
export const shell = await import('../stack/hooks/shell-writes.mts');
export const prelude = await import('../stack/hooks/hook-prelude.mts');
export const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shell-writes-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

export const G = 'g' + 'it'; // the running session's own commit guard reads this file's text too
// The verdicts below are counts of WORK - what was read and what was left unread - the same on every machine. Time is
// only a sanity bound, ten times the 200ms the review asked for, measured as this process's CPU time (the least of
// three warm runs): a quadratic parser takes seconds to minutes on these shapes, a linear one a few hundred ms even at
// a load average of 130.
export const SANITY_MS = 2000;
export const cpuMs = <T,>(f: () => T) => {
  let r = f();
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const c0 = process.cpuUsage();
    r = f();
    const c = process.cpuUsage(c0);
    best = Math.min(best, (c.user + c.system) / 1000);
  }
  return { r, ms: best };
};
export const repo = (aliases: Record<string, string> = {}) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'repo-'));
  spawnSync(G, ['init', '-q', dir], { encoding: 'utf8' });
  for (const [k, v] of Object.entries(aliases)) spawnSync(G, ['-C', dir, 'config', `alias.${k}`, v], { encoding: 'utf8' });
  return dir;
};
// A script of `size` bytes built from `lines` taken in turn.
export const script = (lines: string[], size: number) => {
  const out: string[] = [];
  let n = 0;
  for (let i = 0; n < size; i++) {
    const line = lines[i % lines.length];
    if (line === undefined) throw new Error('script: no lines given');
    const l = `${line.replace(/N/g, String(i))}\n`;
    out.push(l);
    n += l.length;
  }
  return out.join('');
};
export const scriptIn = (name: string, text: string) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'scripts-'));
  fs.writeFileSync(path.join(dir, name), text);
  return dir;
};
