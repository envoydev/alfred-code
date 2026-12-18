// shell-writes-budget.test.mts - the worst-case script and command shapes, the git option walk, the alias table, the scan budget,
// linear parsers and the single charge of a script to the budget.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { G, HOOKS, SANITY_MS, TMP, cpuMs, prelude, repo, script, scriptIn, shell } from './shell-writes-fixture.mts';

test('R3-M3: every worst-case script shape the review measured is read whole, or unread by a work cap - never slow', () => {
  const shapes: Record<string, [string, RegExp | null]> = {
    // the five line kinds of the review's table, a comment with an apostrophe among them - 0.5MB timed out through the hook
    'comment-heavy, 1MB': [script(["# the model's note N", 'echo x >> log', 'cd pkgN && npm run build', 'cd ..', 'cp a bN'], 1024 * 1024), null],
    // `<<shift` inside arithmetic read as a heredoc opener - 0.5MB timed out
    'arithmetic shifts, 0.99MB': [script(['x=$((y<<shift))'], 0.99 * 1024 * 1024), null],
    // a heredoc opener with no terminator rescanned to the end - 0.99MB timed out
    'unterminated heredoc openers, 0.99MB': [script(['cat <<EOF'], 0.99 * 1024 * 1024), null],
    // nested cds resolved per write - 0.99MB timed out; past 4096 characters a directory is no place a write can land
    'nested cd, 0.99MB': [script(['cd sub && touch f'], 0.99 * 1024 * 1024), /a directory past 4096 characters/],
  };
  const wrong = [];
  for (const [name, [text, unread]] of Object.entries(shapes)) {
    const dir = scriptIn('big.sh', text);
    const { r, ms: took } = cpuMs(() => shell.scanShell('bash big.sh', { cwd: dir, aliases: true }));
    const why = r.unread.map((u: { why: string }) => u.why).join('; ');
    if (unread ? !unread.test(why) : why) wrong.push(`${name}: unread '${why}'`);
    if (took >= SANITY_MS) wrong.push(`${name}: ${took.toFixed(0)}ms`);
  }
  assert.deepStrictEqual(wrong, []);
});

test('R3-M3: every worst-case command shape the review measured is read whole, or unread by a work cap - never slow', () => {
  const shapes = {
    'a run of redirects on one line, 64KB': `echo x${' > f'.repeat(64 * 1024 / 4)}`,
    'comment lines in a command, 112KB': script(["# the model's note N", 'echo N'], 112 * 1024),
    'unterminated heredoc openers in a command, 156KB': script(['cat <<EOF'], 156 * 1024),
    'nested cd in a command, 64KB': script(['cd sub && touch f'], 64 * 1024),
  };
  const wrong = [];
  for (const [name, text] of Object.entries(shapes)) {
    const { r, ms: took } = cpuMs(() => shell.scanShell(text, { cwd: TMP, aliases: true }));
    const why = r.unread.map((u: { why: string }) => u.why).join('; ');
    if (/nested cd/.test(name) ? !/a directory past 4096 characters/.test(why) : why) wrong.push(`${name}: unread '${why}'`);
    if (took >= SANITY_MS) wrong.push(`${name}: ${took.toFixed(0)}ms`);
  }
  assert.deepStrictEqual(wrong, []);
});

test('R3-M4: a run of git options is walked, not matched - the push after 40 x -c and 40 x --git-dir is a git call', () => {
  const dir = repo();
  const wrong = [];
  for (const opt of [' -c', ' --git-dir']) {
    const text = `${G}${opt.repeat(40)}; ${G} pu${'sh'}`;
    const { r, ms: took } = cpuMs(() => shell.expandGitAliases(text, { cwd: dir }));
    if (took >= SANITY_MS) wrong.push(`${opt}: ${took.toFixed(0)}ms`);
    if (!shell.gitCalls(r.text).some((c) => c.sub === 'push')) wrong.push(`${opt.trim()} x 40: no push call`);
  }
  assert.deepStrictEqual(wrong, []);
});

test('R3-m5: alias lookups are one table per place git runs, and a fan-out past the expansion cap is unread', () => {
  const dir = repo({ st: 'status', l1: `!${G} l2; ${G} l2; ${G} l2; ${G} l2; ${G} l2; ${G} l2; ${G} l2; ${G} l2`,
    l2: `!${G} l3; ${G} l3; ${G} l3; ${G} l3; ${G} l3; ${G} l3; ${G} l3; ${G} l3`, l3: `!${G} l4; ${G} l4; ${G} l4; ${G} l4; ${G} l4; ${G} l4; ${G} l4; ${G} l4`,
    l4: `!${G} l5; ${G} l5; ${G} l5; ${G} l5; ${G} l5; ${G} l5; ${G} l5; ${G} l5`, l5: `!${G} l6; ${G} l6; ${G} l6; ${G} l6; ${G} l6; ${G} l6; ${G} l6; ${G} l6`,
    l6: 'status' });
  const wrong = [];
  const run = shell.newRun();
  const st = shell.expandGitAliases(`${G} st; `.repeat(800), { cwd: dir, run });
  assert.strictEqual(st.unreadAt, -1, 'a plain alias read 800 times is read');
  if (run.spawns !== 1) wrong.push(`st x 800: ${run.spawns} git spawns, not 1`);
  const zz = cpuMs(() => shell.expandGitAliases(`${G} zz; `.repeat(800), { cwd: dir }));
  if (zz.ms >= SANITY_MS) wrong.push(`zz x 800: ${zz.ms.toFixed(0)}ms`);
  const fan = shell.expandGitAliases(`${G} l1`, { cwd: dir });
  assert.ok(fan.unreadAt >= 0, 'a fan-out past the expansion cap is unread - the caller judges it conservatively');
  assert.deepStrictEqual(wrong, []);
});

test('the scan budget lives in hook-prelude.mts: characters scanned and depth, never time, and past either the rest is unread', () => {
  assert.strictEqual(typeof prelude.scanBudget, 'function');
  assert.deepStrictEqual(Object.keys(prelude.SCAN_LIMITS).sort(), ['bytes', 'depth', 'gitJudged'], 'no time limit - a verdict never depends on the load');
  const b = prelude.scanBudget({ bytes: 10, depth: 3 });
  assert.strictEqual(b.take(10), true, 'at the byte limit');
  assert.strictEqual(b.take(1), false, 'one byte past it');
  assert.strictEqual(b.over(), true);
  assert.match(b.why, /10-byte scan budget/);
  assert.strictEqual(b.deep(2), false);
  assert.strictEqual(b.deep(3), true);
  // a script past the byte budget is not read and is named unread, with its path
  const dir = scriptIn('big.sh', script(['echo N'], prelude.SCAN_LIMITS.bytes + 1024));
  const r = shell.scanShell('bash big.sh', { cwd: dir });
  assert.ok(r.unread.some((u: { path: string | null }) => u.path === path.join(dir, 'big.sh')), 'the script past the budget is unread');
});

test('the parsers are linear: no nested quantifier left in a regex shell-writes.mts owns', () => {
  // star height over each regex LITERAL: a quantified group holding an unbounded quantifier is the shape that
  // backtracks (GIT_OPTS, CMD_POS). The literals come from a small tokenizer that skips comments and strings, so a slash
  // in prose or in '/' is never read as one; character classes and escapes are skipped inside each.
  // the module and every part of it: the regexes moved with the code that uses them
  const src = [...fs.readdirSync(HOOKS).filter((f) => f === 'shell-writes.mts' || /^shell-writes-.+\.mts$/.test(f))].sort().map((f) => fs.readFileSync(path.join(HOOKS, f), 'utf8')).join('\n');
  const literals = regexLiterals(src);
  assert.ok(literals.length > 40, `the tokenizer found the file's regexes (${literals.length})`);
  const nested = literals.filter((re) => starHeight(re) > 1).map((re) => re.slice(0, 80));
  assert.deepStrictEqual(nested, []);
});
function regexLiterals(src: string) {
  const out: string[] = [];
  let prev = ''; // the last significant character outside strings and comments
  let word = ''; // the last identifier, for `return /x/`
  for (let i = 0; i < src.length; i++) {
    const c = src.charAt(i);
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      prev = 'a'; word = '';
      continue;
    }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || /^(?:return|typeof|case|of|in)$/.test(word))) {
      let j = i + 1;
      let inClass = false;
      for (; j < src.length && src[j] !== '\n'; j++) {
        if (src[j] === '\\') { j++; continue; }
        if (src[j] === '[') inClass = true; else if (src[j] === ']') inClass = false; else if (src[j] === '/' && !inClass) break;
      }
      out.push(src.slice(i + 1, j));
      i = j;
      prev = 'a'; word = '';
      continue;
    }
    if (/\s/.test(c)) continue;
    if (/[\w$]/.test(c)) { word = /[\w$]/.test(prev) ? word + c : c; } else word = '';
    prev = c;
  }
  return out;
}
function starHeight(re: string): number {
  const stack = [{ inner: 0 }];
  const top = () => {
    const frame = stack[stack.length - 1];
    if (frame === undefined) throw new Error('the group stack is empty');
    return frame;
  };
  let height = 0;
  for (let i = 0; i < re.length; i++) {
    const c = re[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') { while (i < re.length && re[i] !== ']') { if (re[i] === '\\') i++; i++; } continue; }
    if (c === '(') { stack.push({ inner: 0 }); continue; }
    if (c === ')') {
      if (stack.length < 2) return Infinity; // unbalanced: not a regex this check can read - named, never skipped
      const g = stack.pop();
      if (g === undefined) return Infinity;
      const q = re[i + 1];
      const unbounded = q === '*' || q === '+' || (q === '{' && /^\{\d+,\}/.test(re.slice(i + 1)));
      const h = g.inner + (unbounded ? 1 : 0);
      top().inner = Math.max(top().inner, h);
      height = Math.max(height, h);
      continue;
    }
    if ((c === '*' || c === '+') && re[i - 1] !== ')') top().inner = Math.max(top().inner, 1);
  }
  return Math.max(height, top().inner);
}

// 2.1.6 re-verify 4 R4-m2: a script was charged to the scan budget by readScript (its size) and again by scanShell (its
// text), so one of about 4MB was over the 8MB cap - a 5MB installer and a 7MB text script were unread, and the cross guard
// asked. A self-extracting installer (a shell head, then a binary payload) is read only up to its first NUL byte and
// charged for what was read. Every byte is charged once, where it comes from.
test('R4-m2: a script is charged to the scan budget once', () => {
  const size = 2 * 1024 * 1024;
  const dir = scriptIn('two.sh', script(['echo N'], size));
  const run = shell.newRun();
  const r = shell.scanShell('bash two.sh', { cwd: dir, run });
  assert.deepStrictEqual(r.unread, []);
  assert.ok(run.budget.bytes < size * 1.05, `${run.budget.bytes} bytes charged for a ${size}-byte script`);
});
test('R4-m2: a 5MB script and a 7MB script are read, not unread', () => {
  const wrong = [];
  for (const mb of [5, 7]) {
    const dir = scriptIn('big.sh', script(['echo N'], mb * 1024 * 1024));
    const r = shell.scanShell('bash big.sh', { cwd: dir });
    if (r.unread.length) wrong.push(`${mb}MB: unread '${r.unread[0]?.why}'`);
  }
  assert.deepStrictEqual(wrong, []);
});
test('R4-m2: a self-extracting installer is read up to its first NUL byte and charged for that', () => {
  const head = `#!/bin/sh\ntouch ${path.join(TMP, 'elsewhere.txt')}\nexit 0\n`;
  const payload = Buffer.alloc(6 * 1024 * 1024, 1);
  payload[0] = 0;
  const dir = fs.mkdtempSync(path.join(TMP, 'installer-'));
  fs.writeFileSync(path.join(dir, 'setup.run'), Buffer.concat([Buffer.from(head), payload]));
  const run = shell.newRun();
  const r = shell.scanShell('sh setup.run', { cwd: dir, run });
  assert.deepStrictEqual(r.unread, [], 'the payload is no script text and costs no budget');
  assert.ok(run.budget.bytes < 64 * 1024, `${run.budget.bytes} bytes charged for a ${head.length}-byte head`);
  assert.ok(r.targets.some((t: { raw: string }) => /elsewhere\.txt$/.test(t.raw)), 'the head is read: its write is seen');
});
