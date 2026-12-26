// shell-guards-zsh.mts - what the Bash tool's zsh would expand and abort on, and the command with it quoted.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import path from 'node:path';
import { BASH_TOOL_SHELLS, EQUALS_WORD_RE, FIND_GLOB_RE, OPTION_GLOB_RE, TEST_CLOSERS } from './shell-guards-constants.mts';
import type { ReadCommand, TextEdit } from './shell-guards-types.mts';

// The shell the Bash tool runs a command in (code.claude.com/docs/en/env-vars, CLAUDE_CODE_SHELL): that variable where it
// names a bash or a zsh, else $SHELL where it does. Where neither does, Claude Code takes the first zsh, then bash, it finds,
// which this hook does not look for: '' leaves the command as written.
export function bashToolShell(env: NodeJS.ProcessEnv): string
{
    for (const value of [env.CLAUDE_CODE_SHELL, env.SHELL])
    {
        const name = path.basename(String(value || ''));
        if (BASH_TOOL_SHELLS.has(name)) return name;
    }
    return '';
}

const holds = (spans: ReadonlyArray<[number, number]>, i: number): boolean => spans.some(([a, b]) => i >= a && i < b);
// The spans of `[[ ... ]]` and `(( ... ))`: each opener to the first closer after it. An opener with no closer left in the text is
// skipped at once, where a lazy match from every opener to the end was quadratic (audit 2026-10-21 H5: 12.8 s at 320,000 openers).
function testSpans(masked: string, quoted: ReadonlyArray<[number, number]>): Array<[number, number]>
{
    const out: Array<[number, number]> = [];
    const lastClose: Record<string, number> = Object.fromEntries(Object.values(TEST_CLOSERS).map((close) => [close, masked.lastIndexOf(close)]));
    for (let i = 0; i < masked.length - 1; i++)
    {
        const close = TEST_CLOSERS[masked.slice(i, i + 2)];
        if (!close || (lastClose[close] ?? -1) < i + 2) continue;
        const end = masked.indexOf(close, i + 2) + 2;
        if (!holds(quoted, i)) out.push([i, end]);
        i = end - 1;
    }
    return out;
}
// A brace list as the shell would have expanded it, one word an alternative.
function braces(word: string): string[]
{
    const group = /\{([^{}]*,[^{}]*)\}/.exec(word);
    if (!group) return [word];
    return (group[1] ?? '').split(',').flatMap((alt) => braces(word.slice(0, group.index) + alt + word.slice(group.index + group[0].length)));
}

// The words zsh would expand and abort on, each with its quoted form.
export function zshEdits({ masked, spans }: ReadCommand): TextEdit[]
{
    const edits: TextEdit[] = [];
    const tests = testSpans(masked, spans);
    const isKept = (at: number): boolean => holds(spans, at) || holds(tests, at);
    for (const m of masked.matchAll(OPTION_GLOB_RE))
    {
        const [, lead = '', option = '', glob = ''] = m;
        const at = m.index + lead.length;
        if (!isKept(at)) edits.push([at, at + option.length + glob.length, braces(glob).map((v) => `${option}'${v}'`).join(' ')]);
    }
    for (const m of masked.matchAll(FIND_GLOB_RE))
    {
        const [, lead = '', option = '', space = '', glob = ''] = m;
        const at = m.index + lead.length + option.length + space.length;
        if (!isKept(at) && !glob.includes('{')) edits.push([at, at + glob.length, `'${glob}'`]);
    }
    for (const m of masked.matchAll(EQUALS_WORD_RE))
    {
        const [, lead = '', word = ''] = m;
        const at = m.index + lead.length;
        // `=ls` is the path of ls; only a word no command name follows (`=====`, `==x`) aborts the line
        if (word.length >= 2 && !/^=[\p{L}\p{N}_/.]/u.test(word) && !isKept(at)) edits.push([at, at + word.length, `'${word}'`]);
    }
    return edits;
}
export const edited = (command: string, edits: readonly TextEdit[]): string =>
    [...edits].sort((x, y) => y[0] - x[0]).reduce((text, [from, to, next]) => text.slice(0, from) + next + text.slice(to), command);
