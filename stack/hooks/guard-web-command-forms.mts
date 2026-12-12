// The POSIX forms of a critical command: a pipeline, a group piped on, and a substitution, redirect or here-string that
// hands text to an interpreter. Pure - the words come from shell-writes.mts `commandWords`, the redirects from each
// command's `cmd.redirs`.
import { commandWords } from './shell-writes.mts';
import type { CommandWord } from './shell-writes.mts';
import type { CriticalKind } from './guard-web-command-types.mts';
import {
    APPLESCRIPT_MODE, BASE64_DECODE_FLAG, CLIPBOARD_FLAGGED, CLIPBOARD_READERS, CRITICAL_KIND, CMD, CMD_RUN_FLAG, DECODER_BASE64, DECODER_OPENSSL, DOWNLOADERS, END_OF_FLAGS,
    GROUP_PIPE_GAP, GROUP_PIPE_GAP_MAX, HERE_STRING, INTERPRETER_PREFIXES, INTERPRETERS, MCP_BASH_BASE, MCP_POWERSHELL_BASE, MCP_SHELL_TOOL, MODULE_FLAG, PROCESS_FRAME, PYTHON_PREFIX,
    NO_FLAGS, POWERSHELL, PS_FLAG_VALUES, PYTHON_VALUE_FLAGS, REDIRECT_IN, RUN_FLAG, SHELL_RUN_FLAG, SHELLS, SOURCERS, STDIN_FLAG, STDIN_OPERANDS, STDIN_PATH, STDIN_SOURCERS,
    SUBSTITUTION_FRAMES, SYNTAX_ONLY_FLAG, VALUE_FLAGS,
} from './guard-web-command-constants.mts';

// The sets below hold lower-case names. The reader keeps a name's case where the disk keeps it (Linux), while a PowerShell cmdlet,
// alias or program name is case-insensitive everywhere, so a name is folded before each lookup. A POSIX name in another case
// (`Curl`) then reads as the program: the guard asks more often there, never less.
const fold = (name: string): string => name.toLowerCase();
// The shell call an MCP shell tool makes: the base tool whose rules read its command, the command, and whether it is AppleScript
// (macos-mcp's `Shell` in `osascript` mode). Null unless the tool is one of the three and its `command` is a string.
export function mcpShellCall(toolName: string, input: unknown): { tool: string; command: string; appleScript: boolean } | null
{
    if (!MCP_SHELL_TOOL.test(String(toolName ?? '')) || typeof input !== 'object' || input === null) return null;
    const fields = input as Record<string, unknown>;
    if (typeof fields.command !== 'string') return null;
    return { tool: toolName.endsWith(`__${MCP_POWERSHELL_BASE}`) ? MCP_POWERSHELL_BASE : MCP_BASH_BASE, command: fields.command, appleScript: fields.mode === APPLESCRIPT_MODE };
}

export const isInterpreter = (name: string): boolean => INTERPRETERS.has(fold(name)) || INTERPRETER_PREFIXES.some((prefix) => fold(name).startsWith(prefix));

// The kind of critical command a word starts when an interpreter runs its output, or null.
export function sourceKind(word: CommandWord): CriticalKind | null
{
    const { argv } = word;
    const name = fold(word.name);
    if (DOWNLOADERS.has(name))
    {
        return CRITICAL_KIND.download;
    }
    if (CLIPBOARD_READERS.has(name))
    {
        const flag = CLIPBOARD_FLAGGED.get(name);
        return !flag || argv.some((arg) => flag.test(arg)) ? CRITICAL_KIND.clipboard : null;
    }
    if (name === DECODER_BASE64 && argv.some((arg) => BASE64_DECODE_FLAG.test(arg)))
    {
        return CRITICAL_KIND.encoded;
    }
    if (name === DECODER_OPENSSL && argv.includes('-d') && (argv.includes('base64') || argv.includes('-base64')))
    {
        return CRITICAL_KIND.encoded;
    }
    return null;
}

// Is the argument a flag that hands the interpreter its script text?
// PowerShell's script flags are the prefixes of `-Command`, `-File` and `-EncodedCommand`; `-NoProfile`, `-NonInteractive` and the like
// end in one of RUN_FLAG's letters and are no script flag there.
const PS_SCRIPT_FLAGS_FULL: readonly string[] = ['command', 'file', 'encodedcommand'];
const isPowerShellScriptFlag = (arg: string): boolean => arg.length >= 2 && arg.startsWith('-') && PS_SCRIPT_FLAGS_FULL.some((full) => full.startsWith(arg.slice(1).toLowerCase()));
// The flags of PowerShell that take a value, by full name; a flag is read as a prefix of one (`-wd` and `-w` are the short forms of two).
const PS_VALUE_FLAGS_FULL: readonly string[] = ['version', 'workingdirectory', 'configurationname', 'settingsfile', 'executionpolicy', 'windowstyle', 'inputformat', 'outputformat'];
const PS_VALUE_FLAGS_SHORT: ReadonlySet<string> = new Set(['wd', 'ep', 'w', 'v', 'o', 'in']);
const isPowerShellValueFlag = (arg: string): boolean =>
{
    if (!arg.startsWith('-') || arg.length < 2 || isPowerShellScriptFlag(arg))
    {
        return false;
    }
    const folded = arg.slice(1).toLowerCase();
    return PS_VALUE_FLAGS_SHORT.has(folded) || (folded.length >= 2 && PS_VALUE_FLAGS_FULL.some((full) => full.startsWith(folded)));
};
// cmd runs a command of its own only after /c or /r with a word following it; its other switches (/q, /d, /e:on) and /k, which
// keeps reading stdin after its command, leave the pipe as the script.
const CMD_RUN_SWITCH = /^\/[cr]$/i;
const CMD_KEEP_SWITCH = /^\/k$/i;
const CMD_SWITCH = /^\/[a-z?]/i;
const isScriptFlag = (name: string, arg: string): boolean =>
    (POWERSHELL.has(fold(name)) ? isPowerShellScriptFlag(arg) : (SHELLS.has(fold(name)) ? SHELL_RUN_FLAG : RUN_FLAG).test(arg));
const hasScriptFlag = (word: CommandWord): boolean => word.argv.some((arg) => isScriptFlag(word.name, arg));

const valueFlagsOf = (name: string): ReadonlySet<string> => (fold(name).startsWith(PYTHON_PREFIX) ? PYTHON_VALUE_FLAGS : VALUE_FLAGS.get(fold(name)) ?? NO_FLAGS);

// Do the flags before a stdin marker give the interpreter a script of its own: a script flag (`-c`, `-e`), `-m mod`, a
// syntax check (`-n`) or a script file? A flag's value (`-o pipefail`) is no file.
function hasOwnScript(written: string, head: readonly string[], stdinValue: boolean): boolean
{
    const name = fold(written);
    const valued = valueFlagsOf(name);
    for (let i = 0; i < head.length; i++)
    {
        const arg = head[i] ?? '';
        if (valued.has(arg) || (POWERSHELL.has(name) && isPowerShellValueFlag(arg)))
        {
            i++;
        }
        else if (name === CMD && CMD_RUN_SWITCH.test(arg))
        {
            if (i + 1 < head.length)
            {
                return true;
            }
        }
        else if (name === CMD && CMD_KEEP_SWITCH.test(arg))
        {
            return false; // /k runs its words, then reads the pipe
        }
        else if (name === CMD && CMD_SWITCH.test(arg))
        {
            // a switch that names no command
        }
        else if (POWERSHELL.has(name) && (PS_FLAG_VALUES.has(arg.toLowerCase()) || (stdinValue && i === head.length - 1 && isScriptFlag(name, arg))))
        {
            // a flag's value (`-ExecutionPolicy Bypass`), or a script flag whose value is the stdin marker (`-Command -`): no script of its own
        }
        else if (isScriptFlag(name, arg) || arg === MODULE_FLAG || arg === SYNTAX_ONLY_FLAG || !arg.startsWith('-'))
        {
            return true;
        }
    }
    return false;
}

// Does the interpreter run the text on its standard input? Yes with `-s`, `-` or `/dev/stdin`, whatever flags follow them,
// and with no script; not with a script of its own, or a script file after `--`.
function readsStdinAsCode(word: CommandWord): boolean
{
    const { argv } = word;
    const stop = argv.findIndex((arg) => STDIN_OPERANDS.has(arg) || arg === STDIN_FLAG || arg === END_OF_FLAGS);
    const head = stop < 0 ? argv : argv.slice(0, stop);
    if (hasOwnScript(word.name, head, stop >= 0 && argv[stop] === '-'))
    {
        return false;
    }
    if (argv[stop] !== END_OF_FLAGS)
    {
        return true;
    }
    // After `--` the next word is the script: standard input only as `/dev/stdin`, or `-` for python.
    const operand = argv[stop + 1];
    return operand === undefined || operand === STDIN_PATH || (operand === '-' && fold(word.name).startsWith(PYTHON_PREFIX));
}

// A word that runs text fed to its standard input: an interpreter, or `source` / `.` named on `/dev/stdin`.
const runsStdinDirect = (word: CommandWord): boolean => (isInterpreter(word.name) && readsStdinAsCode(word))
    || (STDIN_SOURCERS.has(word.name) && word.argv.includes(STDIN_PATH));

// A shell that runs one command of its own which reads the pipe: `sh -c sh`, `bash -c 'bash -s'`, `cmd /c cmd`, `cmd /c powershell -`.
// One level: the inner command is judged by `runsStdinDirect`, never by this function again.
export function innerRunsStdin(word: CommandWord): boolean
{
    const name = fold(word.name);
    const isShell = SHELLS.has(name);
    if (!isShell && name !== CMD) return false;
    const at = word.argv.findIndex((arg) => (isShell ? SHELL_RUN_FLAG : CMD_RUN_FLAG).test(arg));
    if (at < 0) return false;
    const inner = isShell ? [word.argv[at + 1] ?? ''] : word.argv.slice(at + 1);
    const words = commandWords(inner.join(' '));
    return words.length === 1 && words[0] !== undefined && runsStdinDirect(words[0]);
}

const runsStdin = (word: CommandWord): boolean => runsStdinDirect(word) || innerRunsStdin(word);

// A source stage before a stdin-running stage of one pipeline (the commands that share an `elem`, ordered by stage), or
// before one that a `|` follows a group: `(curl ...) | sh`, `{ curl ...; } | sh`.
export function pipelineKind(words: readonly CommandWord[], command: string): CriticalKind | null
{
    const groups = new Map<unknown, CommandWord[]>();
    for (const word of words)
    {
        if (word.cmd.elem)
        {
            const group = groups.get(word.cmd.elem) ?? [];
            group.push(word);
            groups.set(word.cmd.elem, group);
        }
    }
    for (const source of words)
    {
        const kind = sourceKind(source);
        const end = source.cmd.elem?.to;
        if (!kind || end === undefined)
        {
            continue;
        }
        if ((groups.get(source.cmd.elem) ?? []).some((later) => later.cmd.stage > source.cmd.stage && runsStdin(later)))
        {
            return kind;
        }
        if (words.some((later) => later.cmd.elem !== source.cmd.elem && pipedFromGroup(command, end, later)))
        {
            return kind;
        }
    }
    return null;
}

// The word starts a command that a `|` follows closely after the group that ends at `end`.
function pipedFromGroup(command: string, end: number, word: CommandWord): boolean
{
    const start = word.cmd.words[0]?.s;
    if (start === undefined || start < end || start - end > GROUP_PIPE_GAP_MAX)
    {
        return false;
    }
    return GROUP_PIPE_GAP.test(command.slice(end, start)) && runsStdin(word);
}

// Does the word run the text of the substitution `frameKind` opens, given as an argument? `bash <(...)` and `source
// <(...)` run it as a file; `sh -c "$(...)"` and `eval "$(...)"` run it as a script.
function runsSubstitution(word: CommandWord, frameKind: string): boolean
{
    if (SOURCERS.has(word.name))
    {
        return true;
    }
    return isInterpreter(word.name) && (frameKind === PROCESS_FRAME || hasScriptFlag(word));
}

// Does the word take the substitution at `open` through a redirect - `bash < <(...)`, `sh <<< "$(...)"` - and run it?
function runsRedirect(word: CommandWord, frameKind: string, open: number): boolean
{
    return runsStdin(word) && word.cmd.redirs.some((redir) => redir.target !== null && redir.target.s <= open && open < redir.target.e
        && (redir.op === HERE_STRING || (redir.op === REDIRECT_IN && frameKind === PROCESS_FRAME)));
}

// A source inside `$(...)`, backticks or `<(...)` whose enclosing command runs the result.
export function substitutionKind(words: readonly CommandWord[]): CriticalKind | null
{
    for (const word of words)
    {
        const kind = sourceKind(word);
        if (!kind)
        {
            continue;
        }
        for (let frame = word.cmd.frame; frame; frame = frame.parent)
        {
            if (!SUBSTITUTION_FRAMES.has(frame.kind))
            {
                continue;
            }
            const open = frame.open;
            const outer = words.find((other) => other.cmd !== word.cmd
                && ((runsSubstitution(other, frame.kind) && other.cmd.words.some((token) => token.s <= open && open < token.e))
                    || runsRedirect(other, frame.kind, open)));
            if (outer)
            {
                return kind;
            }
        }
    }
    return null;
}
