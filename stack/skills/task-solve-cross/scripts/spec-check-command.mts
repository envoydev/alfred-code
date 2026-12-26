#!/usr/bin/env node
// spec-check-command.mts - the full-spec check, run through spec-check.js, that the single-chat solve flow runs before it merges design and plan audit into one step
// (task-solve, and task-solve-cross on its single-chat path). Pilot 3: the gate changed the plan in 1 of
// 4 feature cells, and the steps before the build cost $0.95-1.65 a cell. A FULL spec names three things - the
// surface (an endpoint, a component, a table or a file), the observable behaviour, and how it is verified (the tests
// or acceptance criteria). A request that misses one, spans more than one stack, or touches an auth, secret or payment
// path keeps every gate. The words are read, never understood: a false 'gated' costs one stop, a false 'merged' costs
// the gate, so any security signal and any doubt mean gated, and the model may raise the verdict to gated but never
// lower it.
//
//   node spec-check.js [<request file>]      (the request text on stdin when no file is named)
//   node spec-check.js --touched <size>      (the size re-check before a trivial or small close, run in the project)
//
// Built-ins only. Prints one line per item, `bug: yes|no`, the `size floor:` the request proves, then `spec:`, `path: merged|gated`
// and the `stop after design:` line that path means;
// `--touched` prints one `size check:` line.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classify, report } from './spec-check-classify.mts';
import { sizeCheck } from './spec-check-size.mts';
import { print, requestText, touchedFiles } from './spec-check-effects.mts';

export { classify };

const ENTRY_FILE = fileURLToPath(new URL('./spec-check.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function main([first, size]: string[]): void
{
    if (first === '--touched') print(sizeCheck(String(size || '').toLowerCase(), touchedFiles()));
    else print(report(classify(requestText(first))));
}

if (IS_MAIN) main(process.argv.slice(2));
