// The workspace CLI's own command line, and the errors that end a verb with an exit code.
import { ERROR_PREFIX, EXIT, WRITE_WHY } from '../workspace-include/constants.mts';

export const exitFor = (why: string | undefined): number => (why === WRITE_WHY.locked ? EXIT.locked : EXIT.failed);

// This CLI's own flags stop at `--`; what follows is `answer`'s installer arguments.
const at = process.argv.indexOf('--');
const own = at < 0 ? process.argv : process.argv.slice(0, at);
/** The words after `--`. */
export const answerWords: string[] = at < 0 ? [] : process.argv.slice(at + 1);

export function arg(name: string, fallback: string): string;
export function arg(name: string): string | undefined;
export function arg(name: string, fallback?: string): string | undefined
{
    const i = own.indexOf(name);
    return i >= 0 ? own[i + 1] : fallback;
}
/** Every value of a flag given more than once. */
export const args = (name: string) => own.flatMap((a, i) =>
{
    const next = own[i + 1];
    return a === name && next !== undefined ? [next] : [];
});
export const has = (name: string) => own.includes(name);

/** Ends the run with `code`, its line printed last where it has one. */
export class Exit extends Error
{
    code: number;
    constructor(code: number, line?: string | undefined) { super(line); this.code = code; }
}
/** A call the user or the walk has to write differently. */
export const bad = (line: string): Exit => new Exit(EXIT.usage, `${ERROR_PREFIX}${line}`);

/** A folder name or rel in a tab-separated line: a TAB or line break inside it would split the field or the line. */
export const field = (text: unknown): string => String(text).replace(/[\t\r\n]/g, ' ');
