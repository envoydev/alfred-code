// quality-run-lines.mts - the lines of a run and of its units. It asks the two state scripts for a state and writes nothing to disk.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SHORT, quoteWord } from './quality-args.mts';
import { ARCHITECTURE_PART, STATE_TIMEOUT_MS, TESTS_PART } from './quality-run-constants.mts';
import { say } from './quality-run-output.mts';
import type { Line, LineRun, Run } from './quality-run-types.mts';

// One line per part from a skill's state script, by its place beside this file; 'unknown' where the script or its answer is missing.
function statesOf(script: string, args: readonly string[], cwd: string): (part: string) => string
{
    const file = path.join(import.meta.dirname, '..', 'skills', ...script.split('/'));
    const out = fs.existsSync(file) ? spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', timeout: STATE_TIMEOUT_MS, windowsHide: true }).stdout ?? '' : '';
    return (part) => out.split('\n').find((l) => l.startsWith(`${part}: `))?.slice(part.length + 2).trim() ?? 'unknown';
}
// A seat is `<name>.md`, or the folder an install lays, `<name>/<name>.md`, links followed.
function seatsAt(dir: string): string[]
{
    const agents = path.join(dir, '.claude', 'agents');
    let entries: string[] = [];
    try { entries = fs.readdirSync(agents); } catch { return []; }
    return [...new Set(entries.flatMap((n) => (fs.existsSync(path.join(agents, n.endsWith('.md') ? n : `${n}/${n}.md`)) ? [n.replace(/\.md$/, '')] : [])))];
}
export function unitLine(unit: Line, run: LineRun): string
{
    const out = unit.leave ?? [];
    const state = statesOf('capture-quality/scripts/quality-state.js', ['--root', unit.root, ...out.flatMap((p) => ['--without', p])], unit.root)(unit.part);
    // The map is due before the first part that still reads it; a unit that was skipped or blocked drew none. The loop's architecture part
    // draws the map itself, as its first step.
    const [first] = run.units.filter((u) => u.root === unit.root && u.part !== TESTS_PART && u.state !== 'skipped' && u.state !== 'blocked');
    const draws = run.skill === 'loop' && unit.part === ARCHITECTURE_PART;
    const map = first === unit && !draws ? statesOf('capture-awareness/scripts/awareness-state.js', ['--state', '--project', unit.root], unit.root)('architecture') : 'current';
    const missing = unit.project ? seatsAt(unit.root).filter((name) => !seatsAt(run.root).includes(name)) : [];
    return [`unit: ${unit.n ?? '-'}`, unit.project || '.', unit.root, SHORT[unit.part], state, `id ${unit.id}`,
        out.length > 0 && `leave out ${out.map(quoteWord).join(', ')}`, run.target && `target ${run.target}`, run.staged && 'staged', unit.answers?.length && `answers ${unit.answers.join(', ')}`, unit.baseline && `baseline ${unit.baseline}`, unit.round && `round ${unit.round}`, unit.first && 'runner first',
        !map.startsWith('current') && `map due (${map})`, missing.length > 0 && `seats: inline (${missing.join(', ')} not at the root)`,
        unit.verdict && `verdict ${unit.verdict}`, unit.note && `note ${unit.note}`].filter(Boolean).join(' | ');
}

// The mode and the commit answer as the run holds them, each only where there is something to say. A capture commits nothing.
export function sayAnswers(run: Run): void
{
    if (run.mode) say(`mode: ${run.mode} - "${run.modeSaid}"`);
    if (run.skill === 'loop') say(`commit: ${run.commit ? `${run.commitFrom} ${run.commit}` : run.typedCommit || run.units.length > 1 ? 'ask' : 'none'}`);
}
export function sayRun(run: Run, notes: readonly string[]): void
{
    say(`run: ${run.id}`);
    for (const note of notes) say(note);
    sayAnswers(run);
    say(`opening: ${run.opened ? 'done' : 'due'}`);
}
export function sayState(run: Run, every: boolean, ended = false): void
{
    const open = run.units.filter((u) => u.state === 'open').sort((a, b) => Number(b.first ?? false) - Number(a.first ?? false));
    for (const unit of every ? open : open.slice(0, 1)) say(unitLine(unit, run));
    if (!open.length) say('done');
    say(`left: ${open.length}`);
    // The units an earlier session ended have no report in this one, so the last call hands their notes to the close.
    for (const u of ended || !open.length ? run.units : []) if (u.state === 'done' || u.state === 'skipped') say(`ended: ${u.n} | ${u.project || '.'} | ${SHORT[u.part]} | ${u.state} | ${u.note}`);
    for (const u of run.units) if (u.state === 'blocked') say(`blocked: ${u.n} | ${u.project || '.'} | ${SHORT[u.part]} | ${u.note}`);
}
