#!/usr/bin/env node
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// @ts-check
'use strict';
// file-guards.js - the entry a user's Node starts by path: it checks the Node floor, then loads file-guards-command.mts, whose command blocks run when this file is the process's entry.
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
try { module.exports = require('./file-guards-command.mts'); loaded = module.exports.LOADED_WHOLE === true; }
catch { /* the command did not load: the fallback below asks for a call this entry would have judged */ }
if (!loaded) askWithoutCommand();

// The command file is missing or broken, so nothing judges the call: a crash here lets Claude Code pass it, so this asks instead (a seat's
// call is denied). Only a PreToolUse call on the tools this entry judges, and only as the process's entry.
function askWithoutCommand()
{
    const fs = require('node:fs');
    try { if (fs.realpathSync(String(process.argv[1])) !== fs.realpathSync(__filename)) return; } catch { return; }
    /** @type {any} */
    let payload = {};
    try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* no payload: nothing to judge */ }
    if (payload === null || typeof payload !== 'object' || payload.hook_event_name !== 'PreToolUse') process.exit(0);
    // A Read or a Grep is the secret guard's call. An edit is asked about only where its file can switch a guard off, the config guard's
    // matter; every other edit passes.
    const tool = String(payload.tool_name);
    const input = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
    const path = require('node:path');
    const file = String(input.file_path || input.notebook_path || '');
    const account = process.env.CLAUDE_CONFIG_DIR;
    const watched = /(?:^|[\\/])(?:\.(?:claude|cursor)[\\/](?:settings(?:\.local)?\.json$|hooks(?:\.json$|[\\/]))|managed-settings(?:\.json$|\.d[\\/])|\.alfred[\\/](?:\.?variables|workspace\.json$|\.sensitive-paths$|stack(?:[\\/]rules(?:[\\/]|$)|$)))/i;
    const switches = watched.test(file) || (account && path.resolve(file) === path.resolve(account, 'settings.json'));
    const guard = /^(?:Read|Grep)$/.test(tool) ? 'guard-secret-value'
        : /^(?:Write|Edit|MultiEdit|NotebookEdit)$/.test(tool) && switches ? 'guard-config-protection' : '';
    if (!guard) process.exit(0);
    // that guard switched off leaves nothing to judge; the config guard holds under every stand-down
    let off = false;
    try { off = guard !== 'guard-config-protection' && require('./hook-prelude.mts').standDown(guard); } catch { /* an install without the prelude keeps the guards running */ }
    if (off) process.exit(0);
    const text = 'file-guards could not finish its check (its code did not load), so this call was not judged.';
    let code = 2;
    try
    {
        const gates = require('./hook-prelude.mts');
        code = gates.blockExitCode(payload, gates.askOrBlock(payload, text, { guard: 'file-guards', cls: 'critical', forceDeny: Boolean(payload.agent_id) }));
    }
    catch { try { fs.writeSync(2, 'alfred-code file-guards: ' + text + '\n'); } catch { /* no stderr to write to */ } }
    process.exit(code); // guard-ask: blockCall exit
}
