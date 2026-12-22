// The PowerShell forms of a critical command. PowerShell's `( ... )` is no POSIX frame, so the text is read as lower-case
// tokens, one statement at a time, with every quoted string blanked first: a quoted `iex` is an example or an argument,
// and a script handed to `powershell -Command` is read on its own through `powerShellScripts`.
import { parseShell } from './shell-writes.mts';
import type { CommandWord } from './shell-writes.mts';
import type { CriticalKind, NoteCheck, NoteHeredoc, Statement } from './guard-web-command-types.mts';
import {
    CRITICAL_KIND, NOTE_CAT, NOTE_ENDING, NOTE_GIT, NOTE_GIT_VERB, NOTE_HEREDOC_OPS, NOTE_MKDIR, NOTE_MKDIR_FLAG, NOTE_REFUSED_NAME, NOTE_SHEBANG,
    NOTE_STRIP_OP, NOTE_TAG, NOTE_TOKEN, NOTE_WRITE_OPS, POWERSHELL, PS_CLIPBOARD_WORDS, PS_COMMAND_BEFORE, PS_COMMAND_FLAG, PS_DECODE_WORDS, PS_DOWNLOAD_WORDS,
    PS_ENCODED_FLAG, PS_ENCODED_SHORT, PS_FLAG_SPAN, PS_FLAG_VALUES, PS_RUNNERS, PS_SCRIPT_FILE_TOKEN, PS_SCRIPT_FLAGS, PS_SCRIPTBLOCK, PS_SCRIPTBLOCK_CREATE,
    PS_STATEMENT_BREAK, PS_TOKEN, RUNNER_COMMANDS,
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

const unquoted = (word: string): string => word.replace(/^(['"])([^]*)\1$/, '$2');

// A name as a reader that folds case takes it: a long s is an s, a Kelvin sign a k.
export const foldName = (name: string): string => name.normalize('NFKC').toUpperCase().toLowerCase();

// The note one `cat` statement writes and the heredoc it opens, or null where the statement is not that.
function catNote({ words, redirects }: Statement): { target: string, heredoc: NoteHeredoc } | null
{
    const output = redirects.find((redirect) => NOTE_WRITE_OPS.has(redirect.op));
    const input = redirects.find((redirect) => NOTE_HEREDOC_OPS.has(redirect.op));
    const tag = input ? NOTE_TAG.exec(input.word)?.[2] : undefined;
    if (words.length !== 1 || words[0] !== NOTE_CAT || redirects.length !== 2 || !output || !input || tag === undefined)
    {
        return null;
    }
    const target = unquoted(output.word);
    // `~` and `=` at the start expand, to a path this reader cannot resolve
    if (!NOTE_ENDING.test(target) || NOTE_REFUSED_NAME.test(foldName(target)) || /^[~=]/.test(target))
    {
        return null;
    }
    return { target, heredoc: { tag, strip: input.op === NOTE_STRIP_OP } };
}

// `mkdir -p <names>` or `git add <names>`, with no redirect and no other flag.
function besideNote({ words, redirects }: Statement): boolean
{
    const [program, first, ...names] = words;
    const head = (program === NOTE_MKDIR && first === NOTE_MKDIR_FLAG) || (program === NOTE_GIT && first === NOTE_GIT_VERB);
    return head && redirects.length === 0 && names.length > 0 && names.every((name) => !unquoted(name).startsWith('-'));
}

// Past the body and terminator line of the heredoc that starts at `from`, or -1: unterminated, or a body that is a script.
function bodyEnd(command: string, from: number, { tag, strip }: NoteHeredoc): number
{
    for (let at = from; at < command.length;)
    {
        const next = command.indexOf('\n', at);
        const end = next < 0 ? command.length : next;
        const line = command.slice(at, end);
        const read = strip ? line.replace(/^\t+/, '') : line;
        if (read === tag)
        {
            return next < 0 ? end : end + 1;
        }
        if (at === from && read.startsWith(NOTE_SHEBANG))
        {
            return -1;
        }
        at = end + 1;
    }
    return -1;
}

// A command that holds nothing but note writes and what may stand beside them: the text with each heredoc body blanked, and
// the written paths. Null for anything else.
function noteCommand(command: string): { blanked: string, targets: string[] } | null
{
    const targets: string[] = [];
    let blanked = command;
    let pending: NoteHeredoc[] = [];
    let statement: Statement = { words: [], redirects: [] };
    let operator = '';
    let wordEnd = -1;
    const close = (): boolean =>
    {
        const { words, redirects } = statement;
        const written = catNote(statement);
        if (written)
        {
            targets.push(written.target);
            pending.push(written.heredoc);
        }
        statement = { words: [], redirects: [] };
        return operator === '' && (written !== null || (words.length === 0 && redirects.length === 0) || besideNote({ words, redirects }));
    };
    let at = 0;
    while (at < command.length)
    {
        NOTE_TOKEN.lastIndex = at;
        const token = NOTE_TOKEN.exec(command);
        if (!token)
        {
            return null;
        }
        at = NOTE_TOKEN.lastIndex;
        const [, , joiner, redirect, word] = token;
        if (word !== undefined)
        {
            // a quote inside a word reads as two words with nothing between them
            if (token.index === wordEnd)
            {
                return null;
            }
            wordEnd = at;
            if (operator)
            {
                statement.redirects.push({ op: operator, word });
                operator = '';
            }
            else
            {
                statement.words.push(word);
            }
        }
        else if (redirect !== undefined)
        {
            if (operator)
            {
                return null;
            }
            operator = redirect;
        }
        else if (joiner !== undefined)
        {
            if ((joiner === '&&' && statement.words.length === 0) || !close())
            {
                return null;
            }
            // the bodies of a line's heredocs follow it, in the order they were opened
            for (const heredoc of joiner === '\n' ? pending.splice(0) : [])
            {
                const end = bodyEnd(command, at, heredoc);
                if (end < 0)
                {
                    return null;
                }
                blanked = blanked.slice(0, at) + blanked.slice(at, end).replace(/[^\n]/g, ' ') + blanked.slice(end);
                at = end;
            }
        }
    }
    return close() && pending.length === 0 && targets.length > 0 ? { blanked, targets } : null;
}

// The command with its heredoc bodies blanked where it only writes them to inert notes, else the command as written, so the
// PowerShell reader judges the bodies. An allowlist: any doubt, a throw included, is no note.
export function withoutUnreadNotes(command: string, inert: NoteCheck): string
{
    try
    {
        const note = noteCommand(command);
        return note && note.targets.every((target) => inert(target)) ? note.blanked : command;
    }
    catch
    {
        return command;
    }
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
