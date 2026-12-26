// shell-guards-wait.mts - the foreground waits the dispatcher blocks: the poll loop of a shell and the PowerShell sleep and follow loops.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.


// ---- the poll loop ------------------------------------------------------------------------------
// A `while` / `until` loop whose body sleeps: the keyword (at the text's start or after a space, `;`, `&`, `|`, `(`
// or `{`), then a `do`, a `sleep <n>[smh]` and a `done`, in that order. Each part is found at its first place after
// the one before, so the scan is linear: the one regex it replaced, with three lazy spans, took 28 s on a
// 49,515-character command (code audit 2026-12-07). The answers are the old pattern's, the read loop included: a
// keyword followed by one blank and `read` (or `IFS=<x> read`) is no poll loop.
const LOOP_KEYWORD = /(?:until|while)(\s+)/g;
const READ_LOOP = /(?:IFS=\S*\s+)?read\b/y;
const DO_WORD = /\bdo\b/g;
const SLEEP_WORD = /\bsleep\s+[\d.]+[smh]?\b/g;
const DONE_WORD = /\bdone\b/g;
const after = (re: RegExp, text: string, from: number): number => { re.lastIndex = from; const m = re.exec(text); return m ? m.index + m[0].length : -1; };
export function pollLoopIn(text: string): boolean
{
    LOOP_KEYWORD.lastIndex = 0;
    for (let m = LOOP_KEYWORD.exec(text); m; m = LOOP_KEYWORD.exec(text))
    {
        const before = m.index === 0 ? '' : text[m.index - 1];
        if (m.index > 0 && !/[\s;&|({]/.test(before ?? '')) { LOOP_KEYWORD.lastIndex = m.index + 1; continue; }
        const blanks = (m[1] ?? '').length;
        const rest = m.index + m[0].length - blanks + 1;
        READ_LOOP.lastIndex = rest;
        if (blanks === 1 && READ_LOOP.test(text)) { LOOP_KEYWORD.lastIndex = m.index + 1; continue; }
        const doEnd = after(DO_WORD, text, rest);
        if (doEnd < 0) return false;
        const sleepEnd = after(SLEEP_WORD, text, doEnd);
        if (sleepEnd < 0) return false;
        return after(DONE_WORD, text, sleepEnd) >= 0;
    }
    return false;
}

// THE POWERSHELL WAIT (hooks audit 2026-11-29 B13-RG1): a foreground PowerShell call holds the turn as a Bash one does, so
// its two shapes are read as the Bash ones are - a `while` / `do` loop whose body runs `Start-Sleep` (or its `sleep`
// alias), and a `Get-Content` (`gc`, `cat`, `type`) with `-Wait`, the `tail -f` twin. Strings, here-strings and comments
// are blanked first, newlines kept, and each search runs forward once, so the work stays linear in the command. A sleep
// counts between the brackets of the loop alone, its condition included: one after a finished loop is a single pause.
// PowerShell reads its words in any case. No bound is read: PowerShell has no `timeout` command that wraps a call.
const PS_TOKEN = /[(){};|]|[^\s(){};|]+/g;
const PS_FOLLOW = /^[\s(&.]*(?:get-content|gc|cat|type)(?=\s)[\s\S]*\s-wait(?=$|[\s)])/i;
const PS_COMMENT_AT = /[\s;|(){}]/;
function powershellCode(text: string): string
{
    const out = text.split('');
    let i = 0;
    while (i < text.length)
    {
        const c = text[i];
        let end = -1;
        if (c === '`') { i += 2; continue; }
        if (c === '@' && (text[i + 1] === "'" || text[i + 1] === '"') && /^\r?\n/.test(text.slice(i + 2, i + 4)))
        {
            const close = text.indexOf(`\n${text[i + 1]}@`, i + 2);
            end = close < 0 ? text.length : close + 3;
        }
        else if (c === '<' && text[i + 1] === '#') { const close = text.indexOf('#>', i + 2); end = close < 0 ? text.length : close + 2; }
        else if (c === '#' && (i === 0 || PS_COMMENT_AT.test(text.charAt(i - 1)))) { const close = text.indexOf('\n', i); end = close < 0 ? text.length : close; }
        else if (c === "'" || c === '"')
        {
            // a doubled quote is one quote inside its string; in a double-quoted one a backtick escapes the next character
            let k = i + 1;
            while (k < text.length && !(text[k] === c && text[k + 1] !== c)) k += text[k] === c || (c === '"' && text[k] === '`') ? 2 : 1;
            end = k + 1;
        }
        if (end < 0) { i++; continue; }
        for (let k = i; k < end && k < out.length; k++) if (out[k] !== '\n') out[k] = ' ';
        i = end;
    }
    return out.join('');
}
function sleepsInLoop(code: string): boolean
{
    // the brackets open here: `cond` the condition of a `while` or an `until`, `loop` whatever a loop runs again
    const open: Array<{ cond: boolean; loop: boolean }> = [];
    let next: '' | 'cond' | 'body' = '';
    for (const [token] of code.matchAll(PS_TOKEN))
    {
        const word = token.toLowerCase();
        const was = next;
        const inside = open.at(-1)?.loop ?? false;
        next = '';
        if (word === 'while' || word === 'until') next = 'cond';
        else if (word === 'do') next = 'body';
        else if (word === '(') open.push({ cond: was === 'cond', loop: inside || was === 'cond' });
        else if (word === '{') open.push({ cond: false, loop: inside || was === 'body' });
        else if (word === ')' || word === '}') { if (open.pop()?.cond) next = 'body'; }
        else if (inside && (word === 'start-sleep' || word === 'sleep')) return true;
    }
    return false;
}
export function powershellWait(command: unknown): boolean
{
    const code = powershellCode(String(command || ''));
    if (code.length > 50000) return false;   // the bound the Bash loop reading keeps
    if (code.split(/[;|\n{}]/).some((statement) => PS_FOLLOW.test(statement))) return true;
    return sleepsInLoop(code);
}
