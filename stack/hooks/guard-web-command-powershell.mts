// The PowerShell forms of a critical command. PowerShell's `( ... )` is no POSIX frame, so the text is read as lower-case
// tokens, one statement at a time, with every quoted string blanked first: a quoted `iex` is an example or an argument,
// and a script handed to `powershell -Command` is read on its own through `powerShellScripts`.
import { parseShell } from './shell-writes.mts';
import type { CommandWord } from './shell-writes.mts';
import type { CriticalKind } from './guard-web-command-types.mts';
import {
    CRITICAL_KIND, POWERSHELL, PS_CLIPBOARD_WORDS, PS_COMMAND_BEFORE, PS_COMMAND_FLAG, PS_DECODE_WORDS, PS_DOWNLOAD_WORDS, PS_ENCODED_FLAG,
    PS_ENCODED_SHORT, PS_FLAG_SPAN, PS_FLAG_VALUES, PS_RUNNERS, PS_SCRIPT_FILE_TOKEN, PS_SCRIPT_FLAGS, PS_SCRIPTBLOCK, PS_SCRIPTBLOCK_CREATE, PS_STATEMENT_BREAK,
    PS_TOKEN, RUNNER_COMMANDS,
} from './guard-web-command-constants.mts';

interface Token { text: string, at: number }

// The command with each quoted string replaced by spaces, so offsets stay.
function blankQuoted(command: string): string
{
    let out = '';
    let from = 0;
    for (const [start, end] of parseShell(command).spans)
    {
        out += command.slice(from, start) + ' '.repeat(Math.max(0, end - start));
        from = Math.max(from, end);
    }
    return out + command.slice(from);
}

const tokensOf = (statement: string): Token[] => [...statement.matchAll(PS_TOKEN)].map((match) => ({ text: match[0], at: match.index }));

// A flag that is a prefix of `-Command`, `-EncodedCommand`: the shortest is one letter.
const flagPrefix = (token: string, full: string): boolean => token.length >= 2 && token.startsWith('-') && full.startsWith(token.slice(1).toLowerCase());

// The text a runner command hands on: each of its arguments (a quoted script, a remote command), and for powershell the
// arguments after `-Command` as one script. The caller judges each again.
export function runnerScripts(words: readonly CommandWord[]): string[]
{
    const scripts: string[] = [];
    for (const word of words)
    {
        // PowerShell's names fold case, and the parser keeps a name's case where the disk keeps it (Linux)
        const name = word.name.toLowerCase();
        if (!RUNNER_COMMANDS.has(name))
        {
            continue;
        }
        // a loop, not a spread: a call of about 125,000 arguments throws RangeError
        for (const arg of word.argv)
        {
            scripts.push(arg);
        }
        const at = POWERSHELL.has(name) ? word.argv.findIndex((arg) => flagPrefix(arg, PS_COMMAND_FLAG)) : -1;
        if (at >= 0)
        {
            scripts.push(word.argv.slice(at + 1).join(' '));
        }
    }
    return scripts;
}

// A runner at a command position: the first word of the statement, or after `|`, `(`, `{` or `&`. A word inside a URL
// or after prose is no command.
function atCommandPosition(statement: string, at: number): boolean
{
    let before = at - 1;
    while (before >= 0 && /\s/.test(statement[before] ?? ''))
    {
        before--;
    }
    return before < 0 || PS_COMMAND_BEFORE.test(statement[before] ?? '');
}

// A command position in `cmd`'s own syntax: the text right after `cmd /c` (or /k, /r, with any other `/x` switch before it) starts a command.
const AFTER_CMD_RUN = /(?:^|[\s|({&;])cmd(?:\.exe)?(?:\s+\/[a-z])*\s+\/[ckr]\s+$/;

// Right after a `powershell` or `pwsh` at a command position, its flags and their bare values: the first operand is its
// script text (`which powershell iex` names programs, it runs none).
function followsPowerShell(statement: string, tokens: readonly Token[], at: number): boolean
{
    for (let i = at - 1; i >= 0 && i >= at - PS_FLAG_SPAN; i--)
    {
        const token = tokens[i]?.text ?? '';
        if (POWERSHELL.has(token))
        {
            const where = tokens[i]?.at ?? 0;
            return atCommandPosition(statement, where) || AFTER_CMD_RUN.test(statement.slice(0, where));
        }
        if (!token.startsWith('-') && !PS_FLAG_VALUES.has(token))
        {
            return false;
        }
    }
    return false;
}

// `iex` or `Invoke-Expression` at a command position, or `[scriptblock]::Create`.
function runsText(statement: string, tokens: readonly Token[]): boolean
{
    return tokens.some((token, i) => (PS_RUNNERS.has(token.text) && (atCommandPosition(statement, token.at) || followsPowerShell(statement, tokens, i)))
        || (token.text === PS_SCRIPTBLOCK && tokens[i + 1]?.text === PS_SCRIPTBLOCK_CREATE));
}

// After `powershell` or `pwsh`, an encoded-command flag before a flag that hands over script text or a script file.
function encodedFlagFollows(tokens: readonly Token[], from: number): boolean
{
    for (let i = from + 1; i < tokens.length && i <= from + PS_FLAG_SPAN; i++)
    {
        const token = tokens[i]?.text ?? '';
        if (token === PS_SCRIPT_FILE_TOKEN)
        {
            return false;
        }
        if (flagPrefix(token, PS_ENCODED_FLAG) || token === PS_ENCODED_SHORT)
        {
            return true;
        }
        if (PS_SCRIPT_FLAGS.some((flag) => flagPrefix(token, flag)) || token === '-c')
        {
            return false;
        }
    }
    return false;
}

export function powerShellKind(command: string): CriticalKind | null
{
    for (const statement of blankQuoted(command).toLowerCase().split(PS_STATEMENT_BREAK))
    {
        const tokens = tokensOf(statement);
        const words = (set: ReadonlySet<string>): boolean => tokens.some((token) => set.has(token.text));
        if (runsText(statement, tokens))
        {
            if (words(PS_DOWNLOAD_WORDS))
            {
                return CRITICAL_KIND.download;
            }
            if (words(PS_CLIPBOARD_WORDS))
            {
                return CRITICAL_KIND.clipboard;
            }
            if (words(PS_DECODE_WORDS))
            {
                return CRITICAL_KIND.encoded;
            }
        }
        if (tokens.some((token, i) => POWERSHELL.has(token.text) && encodedFlagFollows(tokens, i)))
        {
            return CRITICAL_KIND.encoded;
        }
    }
    return null;
}
