// What a task's commands and a runner's output say. Pure.
import { ANSI, FAIL, PASS } from './constants.mts';
import type { CheckLine, RunResult, Task } from './types.mts';

// A task's command line as argv steps, never a shell string.
export const steps = (line?: string | null): string[][] => String(line || '').split('&&').map((s) => s.trim()).filter(Boolean).map((s) => s.split(/\s+/));

const highest = (text: string, pattern: RegExp): number => Math.max(0, ...[...text.matchAll(pattern)].map((m) => Number(m[1])));

// How many tests a runner reports passed: Vitest's `Tests  <n> passed` (with or without a failed count before it), or
// dotnet's `Passed: <n>`. No line -> 0, so a filter that matched nothing never reads as a pass.
export function passedCount(output: string): number
{
    const text = String(output || '').replace(ANSI, '');
    return Math.max(highest(text, /^\s*Tests\s+(?:.*?\|\s*)?(\d+) passed/gm), highest(text, /Passed:\s*(\d+)/g));
}
// How many tests a runner reports failed - the proof a red acceptance ran and failed on its assertions, not on a
// compile error.
export function failedCount(output: string): number
{
    const text = String(output || '').replace(ANSI, '');
    return Math.max(highest(text, /^\s*Tests\s+(\d+) failed/gm), highest(text, /Failed:\s*(\d+)/g));
}
export const acceptanceResult = (exit: number, output: string, task: Pick<Task, 'acceptanceCount'>): boolean => exit === 0 && passedCount(output) >= Math.max(1, task.acceptanceCount || 0);

const colour = (run: RunResult): string => (run.status === 0 ? 'green' : 'RED');

// The base with a task's acceptance test: that test red on its assertions, the rest green.
export function redBase(rest: RunResult, acceptance: RunResult, task: Task): CheckLine
{
    const failed = failedCount(acceptance.output);
    const red = !acceptanceResult(acceptance.status, acceptance.output, task) && failed > 0;
    const state = red ? 'red' : (failed ? 'GREEN' : 'NOT RUN (no failed test reported - a compile error?)');
    return { ok: rest.status === 0 && red, name: 'base', detail: `acceptance ${state}, rest ${colour(rest)} (${failed} acceptance test(s) failed)` };
}

// A run of the whole suite where the task has no acceptance test.
export const suiteLine = (name: string, suite: RunResult): CheckLine => ({ ok: suite.status === 0, name, detail: `suite and build ${colour(suite)}` });

export function greenReference(suite: RunResult, acceptance: RunResult, task: Task): CheckLine
{
    const ok = acceptanceResult(acceptance.status, acceptance.output, task);
    return { ok: suite.status === 0 && ok, name: 'reference', detail: `suite ${colour(suite)} and acceptance ${ok ? 'green' : 'RED'} (${passedCount(acceptance.output)} of ${task.acceptanceCount} passed)` };
}

// Whether the reference's diff is as wide, and holds the text, that the task's size trigger needs.
export function triggerLine({ trigger }: Task, files: number, diff: string): CheckLine
{
    const fileOk = !trigger.files || files >= trigger.files;
    const grepOk = !trigger.grep || new RegExp(trigger.grep).test(diff);
    return { ok: fileOk && grepOk, name: 'trigger', detail: `${trigger.text} (the reference diff touches ${files} file(s)${trigger.grep ? `, /${trigger.grep}/ ${grepOk ? 'found' : 'MISSING'}` : ''})` };
}

export const checkText = ({ ok, name, detail }: CheckLine): string => `${ok ? PASS : FAIL} ${name}: ${detail}`;
