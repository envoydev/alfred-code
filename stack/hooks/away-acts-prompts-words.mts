// away-acts-prompts-words.mts - whether a command word of a shell command deletes or fetches, for a command the judge cannot
// read in full. The guards' own reader cuts it, so a word in quotes, a comment or a heredoc body is none. The answer only picks
// between a refusal that says how to send the act apart and a park: nothing passes by it.
// A flat hook module by contract (HOOK_MODULES).

import { APART_NAMES } from './away-acts-prompts-constants.mts';
import { blankComments, blankHeredocs, commandIndex, dequote, heredocsOf, parseShell } from './shell-writes.mts';
import { joinContinuations } from './shell-writes-quote.mts';
import { normCmd } from './shell-writes-tok.mts';

export function deletesOrFetches(command: string): boolean
{
    const text = joinContinuations(blankComments(blankHeredocs(command, heredocsOf(command))));
    return parseShell(text).cmds.some((cmd) =>
    {
        const words = cmd.words.map((word) => word.raw);
        const word = words[commandIndex(words)];
        return word !== undefined && APART_NAMES.includes(normCmd(dequote(word)));
    });
}
