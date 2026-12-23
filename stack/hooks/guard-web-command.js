#!/usr/bin/env node
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// @ts-check
'use strict';
// guard-web-command.js - the entry a user's Node starts by path: it checks the Node floor, then loads guard-web-command-command.mts, whose command runs when this file is the process's entry.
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
try { module.exports = require('./guard-web-command-command.mts'); loaded = module.exports.LOADED_WHOLE === true; }
catch { /* the command did not load: the fallback below asks for a command that holds a risk word, else lets the call pass */ }
if (!loaded) askWithoutCommand();

// The command file is missing or broken, so nothing reads the command: a crash here lets Claude Code pass the call, so this asks instead
// when the raw text of a PreToolUse command holds a downloader, a clipboard reader or a decoder word - the words the command file's constants
// name, spelled out here because that file is the one that did not load (a test holds the two to each other). The screen row asks the same
// for a computer-use call that types, pastes or presses keys. Runs only as the process's entry.
function askWithoutCommand()
{
    const fs = require('node:fs');
    try { if (fs.realpathSync(String(process.argv[1])) !== fs.realpathSync(__filename)) return; } catch { return; }
    const words = /(?:^|[^a-z0-9_-])(?:curl|wget|fetch|aria2c|http|https|xh|xhs|irm|iwr|invoke-restmethod|invoke-webrequest|pbpaste|wl-paste|xclip|xsel|get-clipboard|gcb|base64|openssl|frombase64string|encodedcommand)(?![a-z0-9_-])/i;
    // a PowerShell line with an encoded-command flag or its short forms (-e, -ec, -en..., -enc...), which the normal path reads and decodes
    const encoded = /\b(?:powershell|pwsh)(?:\.exe)?\b[^|;&\n]*\s-e(?:c|n[a-z]*)?(?![a-z0-9_-])/i;
    const shellText = 'the guard could not finish its check, so this command was not read, and it holds a downloader, clipboard or decoder word (unread). Recommended: No - allow it only if you asked for this install yourself.';
    // the calls that type, paste or press keys, or hold a list of them (the constants' SCREEN_TYPING)
    const screenTools = /^mcp__.+__(?:type|key|hold_key|write_clipboard|app_type|app_key|computer_batch|app_batch|Type|App)$/;
    const screenText = 'the guard could not finish its check, so this screen action was not read, and it types, pastes, presses keys or starts a program (unread). Recommended: No - allow it only if you asked for this yourself.';
    let raw = '';
    /** @type {any} */
    let payload = {};
    try { raw = fs.readFileSync(0, 'utf8'); } catch { /* no stdin: nothing to judge */ }
    try { payload = JSON.parse(raw); } catch { payload = {}; }
    const shaped = payload !== null && typeof payload === 'object' && !Array.isArray(payload);
    const command = shaped ? (payload.hook_event_name === 'PreToolUse' && payload.tool_input && typeof payload.tool_input.command === 'string' ? payload.tool_input.command : '') : '';
    // A payload that did not parse is read as text, when it names the pre-call event.
    const parsed = shaped && Object.keys(payload).length > 0; // `{}` is what a payload that did not parse leaves
    const judged = parsed ? command : raw.includes('"PreToolUse"') ? raw : '';
    const toolName = parsed ? payload.tool_name : (/"tool_name"\s*:\s*"([^"]*)"/.exec(raw) || [])[1];
    const screen = typeof toolName === 'string' && screenTools.test(toolName) && (parsed ? payload.hook_event_name === 'PreToolUse' : raw.includes('"PreToolUse"'));
    if (!screen && !words.test(judged) && !encoded.test(judged)) process.exit(0);
    // a seat's call is denied, never asked, so its text carries no recommendation
    const seat = parsed ? Boolean(payload.agent_id) : /"agent_id"\s*:\s*"[^"]+"/.test(raw);
    const said = screen ? screenText : shellText;
    const text = seat ? said.replace(/ Recommended:.*$/, '') : said;
    let off = false;
    try { off = require('./hook-prelude.mts').standDown('guard-web-command'); } catch { /* an install without the prelude keeps the guard running */ }
    if (off) process.exit(0);
    let code = 2;
    try
    {
        const gates = require('./hook-prelude.mts');
        code = gates.blockExitCode(payload, gates.askOrBlock(payload, text, { guard: 'guard-web-command', cls: 'critical', forceDeny: seat }));
    }
    catch { try { fs.writeSync(2, 'alfred-code guard-web-command: ' + text + '\n'); } catch { /* no stderr to write to */ } }
    process.exit(code); // guard-ask: blockCall exit
}
