// The printed report of the library check: a result in, the lines and the count of findings out.
import path from 'node:path';
import { MODE_ON, MOVED_IN, NOTE_ROWS, STATE, STATE_WHY } from './constants.mts';
import type { CheckResult } from './types.mts';

const badRows = (res: CheckResult): CheckResult['rows'] => res.rows.filter((r) => r.state !== STATE.ok);
const shadowedRows = (res: CheckResult): CheckResult['rows'] => res.rows.filter((r) => r.shadowedByAccount);
const noteCount = (res: CheckResult): number => res.layout.filter((r) => NOTE_ROWS.has(r.row)).length;

export const findingsIn = (res: CheckResult): number => badRows(res).length + (res.stale ? 1 : 0) + shadowedRows(res).length + res.invalid + res.blocked.length
    + res.unrecorded.length + res.layout.length - noteCount(res);

export function reportLines(res: CheckResult, configDir: string | null | undefined): string[]
{
    const lines: string[] = [];
    if (res.stale) lines.push(`stale stamp: the project copies are from ${res.version}, the stack is ${res.sourceVersion} - run /alfred-code:update${res.moved
        ? ` (${MOVED_IN} moved every skill into the project, and every seat is now a library copy linked per pick, the core carries none - until the update runs here, the house skills are not copied and no seat is linked)` : ''}`);
    for (const r of badRows(res)) lines.push(`${r.state}: ${r.kind} ${r.name} - ${STATE_WHY[r.state]}`);
    for (const name of res.unrecorded) lines.push(`unrecorded: skill ${name} - an older stack copy the stamp does not record; /alfred-code:update takes it over`);
    if (res.invalid) lines.push(`invalid: ${res.invalid} stamp name(s) are not valid item names - skipped, never read`);
    for (const r of res.rows.filter((row) => row.mode && row.mode !== MODE_ON)) lines.push(`switched: skill ${r.name} is '${r.mode}' in skillOverrides`);
    for (const b of res.blocked)
        lines.push(`blocked: skill ${b.skill} is '${b.mode}' in skillOverrides, but ${b.rules.map((r) => `${r}.md`).join(', ')} sends the model to it - `
            + `that Skill call fails; set it to 'name-only' (hides the description, keeps the call) or 'on', or drop the rule`);
    for (const r of shadowedRows(res))
    {
        const copy = path.join(configDir ?? '', 'skills', r.name);
        lines.push(`shadowed: skill ${r.name} - an account copy at ${copy} overrides this project's own `
            + `(Claude Code runs a personal skill over a project one of the same name) - once every project has updated, `
            + `remove it: rm -rf '${copy}'`);
    }
    for (const r of res.layout) lines.push(`${r.row}: ${r.path} - ${r.why}`);
    const findings = findingsIn(res);
    const notes = noteCount(res);
    lines.push(`${findings ? `library: ${findings} finding(s) over ${res.rows.length} copies` : `library: clean (${res.rows.length} copies)`}${notes ? `, ${notes} note(s) that fail nothing` : ''}`);
    return lines;
}
