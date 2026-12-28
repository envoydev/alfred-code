// The patterns the shell guards run on a command's text, each against text built to make it backtrack: a pattern that never
// ends is a guard that gives no answer. Each case runs in a child process, so one that hangs fails instead of the suite.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const of = (file: string) => JSON.stringify(pathToFileURL(path.join(HOOKS, file)).href);
// One part of a hostile text: what starts it, what repeats and what ends it.
type Shape = [head: string, unit: string, tail: string];
const SHAPES: Shape[] = [
  ['(x)', '>>', ' y'], ['(x)', '>1', ' y'], ['(x)', ' 2>&1', ' y'], ['(x) ', '> ', 'y'], ['', ' ', '"x" &'], ['', ' ', '&'], ['', '1', ' &'],
  ['', '"\\', ''], ['', '\\"', ''], ['', 'cd x; ', ''], ['cd x && ', ' ', 'y'], ['cd x && ', '; ', ''], ['cd x && ', 'for ', ''], ['cd x && ', '(', ''],
  ['cd x && ', 'if x; ', 'fi'], ['', 'mkdir ', 'cd x; '], ['cd x && ', '| \n', ''], ['', '/', 'x'], ['', '*a', 'b'], ['packages: [', ',', ''],
  ['', '/pull', ''], ['x', '/', 'y'], ['', 'set -', ''], ['set -', 'e', '!'], ['', '!', ''], ['', 'if ', ';'], ['', ';', ' '], ['mkdir', ' y', ' z'], ['', '; mkdir ', ''],['', ' cd ', ''], ['', 'cd "', ''], ['', "cd '", ''], ['', 'done & ', ''], ['', ') & ', ''],
];
// Each exported pattern of the files the batch touched, run over the whole text the way its reader runs it.
const FILES = ['shell-guards-wait-constants.mts', 'guard-catastrophic-rm-constants.mts', 'guard-config-protection-constants.mts', 'shell-writes-scripts-constants.mts', 'forge-constants.mts'];
const PATTERNS = `
  const found = [];
  for (const file of [${FILES.map(of).join(', ')}]) for (const [name, value] of Object.entries(await import(file))) {
    for (const [key, re] of value instanceof RegExp ? [[name, value]] : Object.entries(value || {}).filter(([, v]) => v instanceof RegExp)) found.push([key, re]);
    if (name === 'MADE_FOLDER') found.push([name, new RegExp(value.replaceAll('%', 'x'))]);
  }`;

function child(script: string): string {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.signal, null, 'no answer in 60s');
  assert.equal(run.status, 0, run.stderr.slice(0, 600));
  return run.stdout.trim();
}

test('no pattern of a shell guard takes long on a hostile text, short or long', () => {
  const slow = child(`${PATTERNS}
    const slow = [];
    for (const [head, unit, tail] of ${JSON.stringify(SHAPES)}) for (const times of [20, 40, Math.ceil(60000 / unit.length)]) {
      const text = head + unit.repeat(times) + tail;
      for (const [name, re] of found) {
        const from = process.hrtime.bigint();
        if (re.global || re.sticky) { re.lastIndex = 0; for (let m = re.exec(text); m; m = re.exec(text)) if (!m[0]) re.lastIndex++; } else re.test(text);
        const ms = Number(process.hrtime.bigint() - from) / 1e6;
        if (ms > 1000) { slow.push(name + ' ' + JSON.stringify(unit) + ' x' + times + ': ' + Math.round(ms) + 'ms'); break; }
      }
      if (slow.length > 4) break;
    }
    console.log(slow.join('; '));`);
  assert.equal(slow, '');
});

test('the readers built on them answer a hostile text in time', () => {
  const slow = child(`
    const { backgroundJobs } = await import(${of('shell-guards-wait.mts')});
    const { findGlob, findTakes } = await import(${of('guard-config-protection-helpers.mts')});
    const slow = [];
    if (!findGlob('*a?c*[!x]', 'za-ab.abcde') || findGlob('*a?c', 'abcd') || findGlob('a*a', 'a') || !findGlob('./x/*', './X/y/z') || !findGlob('[', 'q')) slow.push('findGlob answers');
    const took = (name, run) => { const from = process.hrtime.bigint(); run(); const ms = Number(process.hrtime.bigint() - from) / 1e6; if (ms > 2000) slow.push(name + ': ' + Math.round(ms) + 'ms'); };
    for (const times of [20, 40, 30000]) for (const unit of ['>>', '>1']) { const text = 'rm -rf ~/x; (x)' + unit.repeat(times) + ' y &'; took('jobs ' + unit + times, () => backgroundJobs(text, text)); }
    for (const times of [20, 40, 30000]) took('glob ' + times, () => findGlob('*a*a*a*a*a*a*a*a*a*a*a*a*b', 'a'.repeat(times)));
    took('pruned', () => findTakes([{ glob: './x/*', isOut: true, isPruned: true }], 'a/'.repeat(30000)));
    console.log(slow.join('; '));`);
  assert.equal(slow, '');
});
