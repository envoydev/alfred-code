// The build, test and lint commands a project's run book names, for the permission-park allow list. Pure: the run book's
// text comes in. A command is kept whole, as one program and its words, and only where nothing in the line redirects,
// pipes, substitutes, chains or reaches outward.
import { EVAL_FLAG, EVAL_WORD, FIND_BAD_FLAGS, GIT_READS, INTERPRETER_NAME, OUTWARD_RE, PREFIX_ASSIGN, PROMPT_PREFIX, RUN_BOOK_BAD_CHARS, RUN_BOOK_BAD_NAMES, RUN_BOOK_BAD_VERBS, RUN_BOOK_HEADING } from './permission-park-constants.mts';
import { badGitFlag } from './permission-park-git.mts';
import { commandWords } from './shell-writes.mts';

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

// Whether a program with these words runs text it is handed, deletes, or does more than read: an interpreter with an eval
// flag, `find` with an action, and a git verb that is no read.
function risky(name: string, argv: string[]): boolean
{
    if (name === 'git') return !GIT_READS.includes(argv[0] ?? '') || argv.slice(1).some(badGitFlag);
    if (name === 'find') return argv.some((a) => FIND_BAD_FLAGS.test(a));
    if (INTERPRETER_NAME.test(name)) return argv.some((a) => EVAL_FLAG.test(a)) || EVAL_WORD.test(argv[0] ?? '');
    return false;
}

// One line of a code block as an entry `[first word as written, ...words]`, or null where it is not kept.
function entryOf(line: string): string[] | null
{
    const text = line.trim().replace(PROMPT_PREFIX, '').trim();
    if (!text || text.startsWith('#') || RUN_BOOK_BAD_CHARS.test(text) || OUTWARD_RE.test(text) || PREFIX_ASSIGN.test(text)) return null;
    const words = commandWords(text);
    const w = words.length === 1 ? words[0] : undefined;
    if (!w || w.via !== null || w.cand.at !== 0 || RUN_BOOK_BAD_NAMES.has(w.name) || (Object.hasOwn(RUN_BOOK_BAD_VERBS, w.name) && (RUN_BOOK_BAD_VERBS[w.name] ?? []).includes(w.argv[0] ?? '')) || risky(w.name, w.argv)) return null;
    const first = w.cmd.words[0];
    if (!first) return null;
    return [text.slice(first.s, first.e), ...w.argv];
}

export function runBookCommands(markdown: string): string[][]
{
    const out: string[][] = [];
    try
    {
        let active = 0;       // the level of the heading that opened the section, 0 where none is open
        let fence = '';       // the marker of the open code block
        for (const line of String(markdown).split(/\r?\n/))
        {
            const mark = line.match(FENCE)?.[1];
            if (fence)
            {
                if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()) fence = '';
                else if (active)
                {
                    const entry = entryOf(line);
                    if (entry) out.push(entry);
                }
                continue;
            }
            if (mark) { fence = mark; continue; }
            const head = line.match(HEADING);
            if (!head) continue;
            const level = (head[1] as string).length;
            const names = RUN_BOOK_HEADING.test(head[2] as string);
            // A section ends at a heading of its level or higher, and at a deeper one that names no build, test or lint.
            if (active && (level <= active || !names)) active = 0;
            if (!active && names) active = level;
        }
    }
    catch { /* a run book that cannot be read names no command */ }
    return out;
}
