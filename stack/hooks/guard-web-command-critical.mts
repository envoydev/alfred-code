// The web-command guard's reader: is a command critical (it runs a download, the clipboard or encoded text as code), and
// is a line a persistence step. Pure - text in, a kind out. POSIX forms go through shell-writes.mts (parseShell,
// commandWords, carriedScripts) in the forms file; PowerShell forms are read as tokens in the powershell file, since
// PowerShell's `( ... )` is no POSIX frame. `criticalKind` throws where the reader does, so a caller on a protective path asks and
// never reads a throw as 'nothing found'; the lighter readers below read a throw as a miss, and the caller decides what a miss means.
import { carriedScripts, commandWords, parseShell } from './shell-writes.mts';
import type { CommandWord } from './shell-writes.mts';
import type { CriticalKind, NoteCheck, RiskKind } from './guard-web-command-types.mts';
import { isInterpreter, pipelineKind, substitutionKind } from './guard-web-command-forms.mts';
import { powerShellKind, runnerScripts, withoutUnreadNotes } from './guard-web-command-powershell.mts';
import {
    APPLESCRIPT_ESCAPE, APPLESCRIPT_RUN, BRACE_SEPARATOR, BRACE_WORD, CARRY_DEPTH, CERTUTIL_FETCH, CHMOD_FLAG, CHMOD_OCTAL, CHMOD_SYMBOLIC_EXEC, CRITICAL_KIND, CRON_READ_FLAGS, CRONTAB_USER_FLAG, HAS_URL, LAUNCHCTL_VERBS,
    LINE_BREAK, ODD_DIGIT, OSASCRIPT_DANGER, OSASCRIPT_SCRIPT_FLAG, OSASCRIPT_VALUE_FLAGS, PERSISTENCE_CMDLETS, QUOTES, REG_PROGRAMS, REGISTRY_WRITERS, REGSVR_REMOTE, REGSVR_SCRIPTLET,
    RISK_PERSISTENCE, RUN_KEY, RUNDLL_URL_HANDLER, SCHTASKS_CREATE, SCHTASKS_PROGRAMS, URL_ARG, WORD_BREAK,
    CLIPBOARD_READERS, DECODER_WORDS, DOWNLOADERS, PROGRAMS, PS_CLIPBOARD_WORDS, WORD_TOKEN,
} from './guard-web-command-constants.mts';
import { JAVASCRIPT_URL } from './guard-web-command-form-constants.mts';

// An AppleScript text that drives a shell or the keyboard: encoded, since the script itself is code the guard cannot read to the end.
function appleScriptKind(text: string): CriticalKind | null
{
    return OSASCRIPT_DANGER.test(text) ? CRITICAL_KIND.encoded : null;
}

// The body of each AppleScript string that runs as a shell command or is typed (`do shell script "..."`, Terminal's `do script
// "..."`, System Events' `keystroke "..."`), with the string's two escapes undone. A body built at run time is not read.
export function appleScriptBodies(text: string): string[]
{
    return [...String(text ?? '').matchAll(APPLESCRIPT_RUN)].map((found) => (found[1] ?? '').replace(APPLESCRIPT_ESCAPE, '$1'));
}

// Each match of a brace list written as its words with spaces, as bash expands it; the rest of the command is unchanged.
function expandBraces(command: string): string
{
    return command.replace(BRACE_WORD, (_whole: string, before: string, list: string) => `${before}${list.split(BRACE_SEPARATOR).join(' ')}`);
}

// An `osascript` with no `-e` operand and no script file reads its script from standard input, so the whole command text holds it.
function stdinAppleScriptKind(words: readonly CommandWord[], command: string): CriticalKind | null
{
    const reads = words.some((word) =>
    {
        if (word.name !== PROGRAMS.osascript || word.argv.includes(OSASCRIPT_SCRIPT_FLAG)) return false;
        const operands = word.argv.filter((arg, i) => arg === '-' || !(arg.startsWith('-') || OSASCRIPT_VALUE_FLAGS.has(word.argv[i - 1] ?? '')));
        return operands.every((arg) => arg === '-');
    });
    return reads ? appleScriptKind(command) : null;
}

// A command that is critical by its own arguments, whatever feeds it.
function standaloneKind(word: CommandWord): CriticalKind | null
{
    const { name, argv } = word;
    const encoded = CRITICAL_KIND.encoded;
    switch (name)
    {
        case PROGRAMS.mshta:
            return argv.some((arg) => URL_ARG.test(arg)) ? encoded : null;
        case PROGRAMS.regsvr32:
            return argv.some((arg) => REGSVR_REMOTE.test(arg)) && argv.some((arg) => HAS_URL.test(arg) || REGSVR_SCRIPTLET.test(arg)) ? encoded : null;
        case PROGRAMS.rundll32:
            return argv.some((arg) => RUNDLL_URL_HANDLER.test(arg) || HAS_URL.test(arg) || JAVASCRIPT_URL.test(arg)) ? encoded : null;
        case PROGRAMS.osascript:
            return appleScriptKind(argv.join(' '));
        case PROGRAMS.certutil:
            return argv.some((arg) => CERTUTIL_FETCH.test(arg)) && argv.some((arg) => HAS_URL.test(arg)) ? CRITICAL_KIND.download : null;
        default:
            return null;
    }
}

// The scripts a command hands to a shell or to `powershell -Command`, judged again.
function carriedKind(command: string, words: readonly CommandWord[], depth: number): CriticalKind | null
{
    if (depth >= CARRY_DEPTH)
    {
        return null;
    }
    const texts = [...carriedScripts(command).map((carried) => carried.text), ...runnerScripts(words)];
    for (const text of texts)
    {
        if (text && text !== command)
        {
            const kind = kindAt(text, depth + 1);
            if (kind)
            {
                return kind;
            }
        }
    }
    return null;
}

// `inert` is set only for a command read as written, at depth 0: a carried script gets no note exemption.
function kindAt(command: string, depth: number, inert?: NoteCheck): CriticalKind | null
{
    const words = commandWords(command);
    return pipelineKind(words, command)
        ?? substitutionKind(words)
        ?? carriedKind(command, words, depth)
        ?? words.map(standaloneKind).find((kind) => kind !== null)
        ?? stdinAppleScriptKind(words, command)
        ?? powerShellKind(inert ? withoutUnreadNotes(command, inert) : command);
}

// The critical kind of a command, or null. A throw of the reader reaches the caller: a throw is no 'nothing found', and the shell
// and screen rows ask on it (the shell row's catch asks on a risk word, the screen row's on a typing tool). `inert` is the Bash
// shell row's alone: with it a command that only writes a note is read without the note's body.
export function criticalKind(command: string, inert?: NoteCheck): CriticalKind | null
{
    const text = String(command ?? '');
    const found = kindAt(text, 0, inert);
    const expanded = expandBraces(text);
    if (found || expanded === text)
    {
        return found;
    }
    // braces that expand inside a note's body keep its exemption; any other expanded text gets none
    return kindAt(expanded, 0, inert && withoutUnreadNotes(text, inert) !== text ? inert : undefined);
}

// ---- a command the reader could not finish -----------------------------------------------------------------------

// Whether the raw text names a downloader, a clipboard reader or a decoder, the words of the three critical kinds.
export function holdsRiskWord(text: string): boolean
{
    return (String(text ?? '').toLowerCase().match(WORD_TOKEN) ?? []).some((word) => DOWNLOADERS.has(word) || CLIPBOARD_READERS.has(word) || DECODER_WORDS.has(word));
}

// A command the reader gave up on (a script it could not read, a nesting too deep, a throw) that also holds one of those
// words. A fail-open path otherwise: the reader says 'nothing found' about text it did not finish. A throw reads as unread.
export function unreadRisk(command: string): boolean
{
    try
    {
        const text = String(command ?? '');
        const unread = (carriedScripts(text).unread?.length ?? 0) > 0 || parseShell(text).tooDeep;
        return unread && holdsRiskWord(text);
    }
    catch
    {
        return holdsRiskWord(String(command ?? ''));
    }
}

// Does the command run a clipboard reader (`pbpaste`, `Get-Clipboard`)? By its command words, and by the tokens of PowerShell's own readers (`$x = Get-Clipboard`).
export function readsClipboard(command: string): boolean
{
    try
    {
        const text = String(command ?? '');
        return commandWords(text).some((word) => CLIPBOARD_READERS.has(word.name.toLowerCase())) || (text.toLowerCase().match(WORD_TOKEN) ?? []).some((word) => PS_CLIPBOARD_WORDS.has(word));
    }
    catch
    {
        return false;
    }
}

// ---- persistence ------------------------------------------------------------------------------------------------

const lastSegment = (path: string): string => path.split(/[\\/]/).pop() ?? path;

function isExecMode(arg: string): boolean
{
    if (CHMOD_SYMBOLIC_EXEC.test(arg))
    {
        return true;
    }
    return CHMOD_OCTAL.test(arg) && ODD_DIGIT.test(arg.slice(-3));
}

// `chmod +x <file>` and, later in the line, a command that runs that file (`./file`, `sh file`).
function chmodThenRun(words: readonly CommandWord[]): boolean
{
    for (const chmod of words)
    {
        if (chmod.name !== PROGRAMS.chmod)
        {
            continue;
        }
        const operands = chmod.argv.filter((arg) => !CHMOD_FLAG.test(arg));
        const mode = operands.findIndex(isExecMode);
        if (mode < 0)
        {
            continue;
        }
        const files = new Set(operands.slice(mode + 1).map(lastSegment));
        const runs = words.some((word) => word.at > chmod.at && (files.has(word.name)
            || (isInterpreter(word.name) && files.has(lastSegment(word.argv.find((arg) => !arg.startsWith('-')) ?? '')))));
        if (runs)
        {
            return true;
        }
    }
    return false;
}

function crontabWrites(argv: readonly string[]): boolean
{
    const rest: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        if (argv[i] === CRONTAB_USER_FLAG)
        {
            i++;
        }
        else
        {
            rest.push(argv[i] ?? '');
        }
    }
    return !rest.some((arg) => CRON_READ_FLAGS.has(arg)) && rest.some((arg) => arg === '-' || !arg.startsWith('-'));
}

function posixPersistence(words: readonly CommandWord[]): boolean
{
    for (const word of words)
    {
        if (word.name === PROGRAMS.launchctl && LAUNCHCTL_VERBS.has(word.argv[0] ?? ''))
        {
            return true;
        }
        if (word.name === PROGRAMS.crontab && crontabWrites(word.argv))
        {
            return true;
        }
    }
    return chmodThenRun(words);
}

// Windows forms, read as raw words: a registry path keeps its backslashes, which the POSIX reader would drop.
function windowsPersistence(line: string): boolean
{
    for (const statement of line.toLowerCase().split(LINE_BREAK))
    {
        const words = statement.replace(QUOTES, ' ').split(WORD_BREAK).filter(Boolean);
        if (words.some((word) => PERSISTENCE_CMDLETS.has(word)))
        {
            return true;
        }
        if (words.some((word) => SCHTASKS_PROGRAMS.has(word)) && words.some((word) => SCHTASKS_CREATE.test(word)))
        {
            return true;
        }
        const writesRegistry = words.some((word) => REGISTRY_WRITERS.has(word))
            || (words.some((word) => REG_PROGRAMS.has(word)) && words.includes('add'));
        if (writesRegistry && words.some((word) => RUN_KEY.test(word)))
        {
            return true;
        }
    }
    return false;
}

function persistenceAt(line: string, depth: number): boolean
{
    if (windowsPersistence(line) || posixPersistence(commandWords(line)))
    {
        return true;
    }
    if (depth >= CARRY_DEPTH)
    {
        return false;
    }
    return carriedScripts(line).some((carried) => Boolean(carried.text) && carried.text !== line && persistenceAt(carried.text, depth + 1));
}

// Does the line carry a persistence step: a launch agent, a cron table, a made-executable file that runs, a scheduled
// task or a Run key. Never throws.
export function persistenceIn(line: string): boolean
{
    try
    {
        return persistenceAt(String(line ?? ''), 0);
    }
    catch
    {
        return false;
    }
}

// The risk of a line: a critical kind first, else persistence, else null. Never throws: only the record row reads it, and a line
// the reader cannot finish is left out of the record, as before.
export function riskOf(line: string): RiskKind | null
{
    try
    {
        return criticalKind(line) ?? (persistenceIn(line) ? RISK_PERSISTENCE : null);
    }
    catch
    {
        return null;
    }
}
