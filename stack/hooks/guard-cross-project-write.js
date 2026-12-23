#!/usr/bin/env node
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// @ts-check
'use strict';
// guard-cross-project-write.js - the entry a user's Node starts by path: it checks the Node floor, then loads guard-cross-project-write-command.mts, whose command blocks run when this file is the process's entry.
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
// The command runs as it loads and ends the process there, so a load that comes back judged nothing: empty, cut, missing or broken.
// A cut file may have read the call by then, so what it read is handed out again: the fallback below still sees the call.
{
    const fs = require('node:fs');
    const read = fs.readFileSync;
    /** @type {any} */
    let call;
    fs.readFileSync = /** @type {any} */ ((/** @type {any} */ target, /** @type {any} */ options) =>
    {
        if (target !== 0) return read(target, options);
        return call === undefined ? (call = read(target, options)) : call;
    });
}
// The command goes on without a shared reader that does not load, and lets the call through. So they load here first,
// and a reader that does not load is a guard that did not.
let readers = false;
try { readers = typeof require('./hook-prelude.mts').blockVerdict === 'function' && typeof require('./shell-writes.mts').scanShell === 'function'; }
catch { /* the fallback below asks */ }
if (readers)
try { module.exports = require('./guard-cross-project-write-command.mts'); }
catch { /* the command did not load: the fallback below asks for a call this entry would have judged */ }
askWithoutCommand();

// The command file is missing or broken, so nothing judges the call: a crash here lets Claude Code pass it, so this asks instead (a seat's
// call is denied). Only a PreToolUse call, and only as the process's entry. The csv opt-out stands it down.
function askWithoutCommand()
{
    const fs = require('node:fs');
    try { if (fs.realpathSync(String(process.argv[1])) !== fs.realpathSync(__filename)) return; } catch { return; }
    /** @type {any} */
    let payload = {};
    try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* no payload: nothing to judge */ }
    if (payload === null || typeof payload !== 'object' || payload.hook_event_name !== 'PreToolUse') process.exit(0);
    let off = false;
    try { off = require('./hook-prelude.mts').standDown('guard-cross-project-write'); } catch { /* an install without the prelude keeps the guard running */ }
    if (off) process.exit(0);
    const text = 'guard-cross-project-write could not finish its check (its code did not load), so this call was not judged.';
    let code = 2;
    try
    {
        const gates = require('./hook-prelude.mts');
        code = gates.blockExitCode(payload, gates.askOrBlock(payload, text, { guard: 'guard-cross-project-write', cls: 'critical', forceDeny: Boolean(payload.agent_id) }));
    }
    catch { try { fs.writeSync(2, 'alfred-code guard-cross-project-write: ' + text + '\n'); } catch { /* no stderr to write to */ } }
    process.exit(code); // guard-ask: blockCall exit
}
