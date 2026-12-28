#!/usr/bin/env node
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// @ts-check
'use strict';
// guard-secret-value.js - the entry a user's Node starts by path: it checks the Node floor, then loads guard-secret-value-command.mts, whose command blocks run when this file is the process's entry.
// The repair runs in the user's own terminal, where no hook runs: every Bash output here is withheld while the code is broken.
const REPAIR = 'Repair it in your own terminal, with the <scope> that claude plugin list shows: claude plugin update alfred-code@envoydev --scope <scope>. If that says it is the newest already, claude plugin uninstall alfred-code@envoydev --scope <scope>, then claude plugin install alfred-code@envoydev --scope <scope>. Then restart Claude Code.';
// The masker runs after the command, and a PostToolUse hook that fails leaves the output as printed. So on an old Node it
// answers that call itself, before the floor lines below exit. It runs there on any Node from 10.
const nodeParts = /** @type {[number, number]} */ (process.versions.node.split('.').map(Number));
if (nodeParts[0] < 22 || (nodeParts[0] === 22 && nodeParts[1] < 18) || (nodeParts[0] === 23 && nodeParts[1] < 6)) withholdOnOldNode();
{
    const found = /^(\d+)\.(\d+)\.(\d+)/.exec(process.versions.node);
    if (found && (Number(found[1]) < 22 || (Number(found[1]) === 22 && Number(found[2]) < 18) || (Number(found[1]) === 23 && Number(found[2]) < 6)))
    {
        try { require('fs').writeSync(2, '!! alfred-code needs Node 22.18 or newer (23.6 or newer in the 23 line) to load its TypeScript; this is Node ' + found[1] + '.' + found[2] + '.' + found[3] + ' at ' + process.execPath + '. The PATH or the nvm current link may have moved to another Node. Tool calls stay blocked until this is fixed: in your own terminal, check node --version, then run nvm use 26 or install Node 26, then try again or restart Claude Code.\n'); } catch { /* no stderr to write to */ }
        process.exit(1);
    }
}
// Node's compile cache keeps the type-stripped, compiled TypeScript between runs: a hook run took 98 ms without it, 40 ms with it (2026-12-07).
try { require('node:module').enableCompileCache(require('node:path').join(require('node:os').tmpdir(), 'alfred-v8-modules')); } catch { /* only a Node with no enableCompileCache throws here; a dir it cannot write returns status FAILED and the entry loads uncached */ }
let loaded = false;
// An empty command file, or one cut before `ran`, loads with no entry to run, and one cut near its end gives `ran` a boolean:
// each is one that did not load. A whole file gives a promise where this file is the process's entry, and `undefined` where
// another module requires it. No `?.` here: an old Node must still parse this file to withhold the output.
try { module.exports = require('./guard-secret-value-command.mts'); loaded = 'ran' in module.exports && (typeof (module.exports.ran || {}).then === 'function' || (module.exports.ran === undefined && require.main !== module)); }
catch { /* the command did not load: the fallback below asks for a call this entry would have judged */ }
if (!loaded) askWithoutCommand();
// The command's run, where this file is the process's entry: one may reject, whatever the cause. Whether it had written its
// answer by then is noted, since that answer stands alone.
else if (require.main === module && process.argv.length <= 2 && module.exports.ran)
{
    let answered = false;
    const stdout = /** @type {any} */ (process.stdout);
    const write = stdout.write;
    stdout.write = (/** @type {any[]} */ ...args) => { answered = true; return write.apply(stdout, args); };
    module.exports.ran.catch((/** @type {unknown} */ error) => withholdRejected(error, answered));
}

/** @param {unknown} error @param {boolean} answered */
function withholdRejected(error, answered)
{
    // only an exit 0 has the written answer read; a second one would void both
    if (answered) process.exit(0);
    // none yet, or none the command can hand over: withheld, as a payload that cannot be read is
    /** @type {any} */
    const payload = (module.exports.lastPayload && module.exports.lastPayload()) || null;
    // stdin is still unread, so the event may be PreToolUse: the fallback reads it and asks, or withholds
    if (!payload) askWithoutCommand();
    const event = eventOf(payload);
    if (event === 'PreToolUse') askOnRejected(payload);
    if (event === 'SessionStart' || event === 'PostToolUseFailure') throw error;
    withhold(payload, 'the guard\'s code failed, so it could not mask it. ' + REPAIR);
    throw error;
}

// The payload's event, Cursor's `preToolUse` spelling read as `PreToolUse` as the command reads it; '' where it names none.
/** @param {any} payload */
function eventOf(payload)
{
    const event = payload && typeof payload === 'object' ? String(payload.hook_event_name || '') : '';
    return event.charAt(0).toUpperCase() + event.slice(1);
}

// The fallback's ask, for a call whose payload the failed run has already read from stdin. An exit 1 there blocks with no
// question, since this entry's PreToolUse rows carry `onFailure: block`.
/** @param {any} payload */
function askOnRejected(payload)
{
    const text = 'guard-secret-value could not finish its check (its code failed), so this call was not judged.';
    let code = 2;
    try
    {
        const gates = require('./hook-prelude.mts');
        code = gates.blockExitCode(payload, gates.askOrBlock(payload, text, { guard: 'guard-secret-value', cls: 'critical', forceDeny: Boolean(payload.agent_id) }));
    }
    catch { try { require('node:fs').writeSync(2, 'alfred-code guard-secret-value: ' + text + '\n'); } catch { /* no stderr to write to */ } }
    process.exit(code); // guard-ask: blockCall exit
}

// Answers a PostToolUse call with the withheld text and exits 0. A payload that cannot be read, or that names no known
// event, is answered the same way. Every other call returns, and the floor lines fail it.
function withholdOnOldNode()
{
    // an argument is a command-line mode (--presence, --redacted), which reads no payload
    if (require.main !== module || process.argv.length > 2) return;
    const text = payloadText();
    const payload = payloadOf(text);
    if (answersNothing(payload, text)) return;
    withhold(payload, 'the hook needs Node 22.18 or newer (23.6 or newer in the 23 line) to mask it, and this is Node ' + process.versions.node + ' at ' + process.execPath + '. In your own terminal, run nvm use 26 or install Node 26.');
}

// The hook's payload as text, '' where it cannot be read.
function payloadText()
{
    const fs = require('fs');
    let text = '';
    try
    {
        const chunk = Buffer.alloc(65536);
        const chunks = [];
        const until = Date.now() + 2000;
        for (;;)
        {
            let read = 0;
            try { read = fs.readSync(0, chunk, 0, chunk.length, null); }
            catch (e)
            {
                const code = /** @type {any} */ (e).code;
                if (code === 'EAGAIN' && Date.now() < until) continue;
                if (code !== 'EOF') throw e;
            }
            if (!read) break;
            chunks.push(Buffer.from(chunk.slice(0, read)));
        }
        text = Buffer.concat(chunks).toString('utf8');
    }
    catch { /* a payload that cannot be read is withheld */ }
    return text;
}

/** @param {string} text @returns {any} */
function payloadOf(text)
{
    try { return JSON.parse(text); } catch { return null; /* cut or garbage: the text is searched for the event */ }
}

// A call whose output is not replaced: an event that takes no replacement.
/** @param {any} payload @param {string} text */
function answersNothing(payload, text)
{
    const event = eventOf(payload);
    if (event === 'PreToolUse' || event === 'PostToolUseFailure' || event === 'SessionStart') return true;
    return !payload && /"hook_event_name"\s*:\s*"[Pp]reToolUse"/.test(text);
}

// Writes the withheld answer in the call's place and exits 0; returns only where it cannot be written.
/** @param {any} payload @param {string} why */
function withhold(payload, why)
{
    const fs = require('fs');
    const response = (payload && payload.tool_response) || {};
    // Only a boolean, a number or a background task's id is carried over: any other value could hold what the command printed.
    /** @type {any} */
    const output = {};
    for (const key of Object.keys(response))
    {
        const value = response[key];
        if (typeof value === 'boolean' || typeof value === 'number') output[key] = value;
    }
    if (typeof response.backgroundTaskId === 'string' && /^[\w-]{1,64}$/.test(response.backgroundTaskId)) output.backgroundTaskId = response.backgroundTaskId;
    output.stdout = 'The command ran. Check the files it changed before you run it again. output withheld: ' + why;
    output.stderr = '';
    output.interrupted = response.interrupted === true;
    output.isImage = false;
    try { fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: output } })); }
    catch { return; }
    process.exit(0);
}

// The command file or a helper is missing or broken, so nothing judges the call, and a crash here asks no one. A PreToolUse
// call asks instead (a seat's call is denied); a PostToolUse call, or one whose payload cannot be read, has its output withheld,
// since the command ran and nothing can mask what it printed. Only as the process's entry. The csv opt-out stands it down.
function askWithoutCommand()
{
    const fs = require('node:fs');
    try { if (fs.realpathSync(String(process.argv[1])) !== fs.realpathSync(__filename)) return; } catch { return; }
    // a command-line mode has no payload to read, and silence with exit 0 would read as 'nothing there'
    if (process.argv.length > 2)
    {
        try { fs.writeSync(2, 'alfred-code guard-secret-value: its code did not load, so nothing was read. ' + REPAIR + '\n'); } catch { /* no stderr to write to */ }
        process.exit(1);
    }
    // read this way, not by payloadText: the dispatcher hands a guard it runs its payload through readFileSync(0)
    let raw = '';
    try { raw = fs.readFileSync(0, 'utf8'); } catch { /* a payload that cannot be read is withheld */ }
    const payload = payloadOf(raw);
    const event = eventOf(payload);
    const post = !answersNothing(payload, raw) && (event === '' || event === 'PostToolUse');
    if (!post && event !== 'PreToolUse') process.exit(0);
    let off = false;
    try { off = require('./hook-prelude.mts').standDown('guard-secret-value', undefined, undefined, { call: { session: payload ? payload.session_id : undefined } }); } catch { /* an install without the prelude keeps the guard running */ }
    if (off) process.exit(0);
    if (post)
    {
        withhold(payload, 'the guard\'s code did not load, so it could not mask it. ' + REPAIR);
        process.exit(0);
    }
    const text = 'guard-secret-value could not finish its check (its code did not load), so this call was not judged.';
    let code = 2;
    try
    {
        const gates = require('./hook-prelude.mts');
        code = gates.blockExitCode(payload, gates.askOrBlock(payload, text, { guard: 'guard-secret-value', cls: 'critical', forceDeny: Boolean(payload.agent_id) }));
    }
    catch { try { fs.writeSync(2, 'alfred-code guard-secret-value: ' + text + '\n'); } catch { /* no stderr to write to */ } }
    process.exit(code); // guard-ask: blockCall exit
}
