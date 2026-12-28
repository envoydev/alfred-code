// quality-run-output.mts - what quality-run.js says: its refusal, and the texts and commands it prints. It reads nothing.
import { fileURLToPath } from 'node:url';
import { SHORT } from './quality-args.mts';
import { VERDICTS } from './quality-run-constants.mts';
import type { Run, Unit } from './quality-run-types.mts';

export const ENTRY_FILE = fileURLToPath(new URL('./quality-run.js', import.meta.url));
// A refusal: one line, exit 2.
export class Refusal extends Error {}
export const refuse = (line: string): never => { throw new Refusal(line); };
export const say = (line: string): void => console.log(line);
// A written free text: one line, no control character.
export const tidy = (text: string): string => text.replace(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g, '').replace(/\s+/g, ' ').trim();

// ---- commands that run as printed ---------------------------------------------------------------------------------
const quoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;
// A call to run from the folder that holds its run: every word, quoted for the shell. One with a control character cannot stand on a line.
export function callFrom(at: string, words: readonly string[]): string
{
    if (words.some((word) => /[\x00-\x1f\x7f]/.test(word))) return `make the same call again from ${at}`;
    const args = words.map((word) => (/^[\w.:=-]+$/.test(word) ? word : quoted(word))).join(' ');
    return `call it from there - cd ${quoted(at)} && node ${quoted(ENTRY_FILE)} ${args}`;
}
// A `set` on a unit as one command that runs as printed from any folder.
export const setCall = (run: Run, n: number): string => `cd ${quoted(run.root)} && node ${quoted(ENTRY_FILE)} set ${run.id} ${n}`;
export const VERDICT_WORDS = VERDICTS.join(', ').replace(/, (?=[^,]+$)/, ' or ');
// The word the report gives goes behind it: no placeholder, which a shell reads as a redirect.
export const verdictAsk = (run: Run, n: number): string => `${setCall(run, n)} --verdict followed by the word its report gives: ${VERDICT_WORDS}`;
// The command alone, since a skill puts this line in its fenced block as it stands. The last typed instruction goes along, but not a yes
// that a later 'leave it uncommitted' answered.
export function handOffLine(run: Run): string
{
    const words = run.commitFrom === 'asked' && run.commit === 'no' ? '' : run.typedCommit;
    return `/${run.skill}-quality resume${words && ` ${words}`}`;
}

// ---- texts --------------------------------------------------------------------------------------------------------
// Without its file a run goes on from the list in the chat: no later call can know what this one could not store.
export const fileNote = (why: string): string => `note: the run file ${why}: go on from the list in this chat, call no next, set, resume or release for this run, and end it at a compaction`;
export const notWritten = (why: string): string => fileNote(`was not written (${why})`);
export const nameOf = (u: Unit): string => `${u.project || '.'} ${SHORT[u.part]}`;
export function openOf(run: Run): string
{
    const open = run.units.filter((u) => u.state === 'open').map(nameOf);
    return open.length ? `${open.join(', ')} ${open.length > 1 ? 'are' : 'is'} open` : 'no unit is open';
}
export const brokenIn = (broken: readonly string[]): string => (broken.length ? ` (${broken.join(', ')} cannot be read)` : '');
