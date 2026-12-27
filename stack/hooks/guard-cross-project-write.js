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
// The fallback names the file that did not load.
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
let broken = 'hook-prelude.mts';
let readers = false;
try
{
    if (typeof require('./hook-prelude.mts').blockVerdict === 'function')
    {
        broken = 'shell-writes.mts';
        readers = typeof require('./shell-writes.mts').scanShell === 'function';
    }
}
catch { /* the fallback below judges */ }
if (readers) broken = 'guard-cross-project-write-command.mts';
if (readers)
try { module.exports = require('./guard-cross-project-write-command.mts'); }
catch { /* the command did not load: the fallback below judges the call this entry would have judged */ }
askWithoutCommand();

// The guard did not load, and the repair must stay reachable, so this judges with no helper at all: a path inside the
// project passes, and one plain command that only reads; anything else asks, and a seat's call is denied. Only a
// PreToolUse call, and only as the process's entry. The csv opt-out stands it down where the prelude still loads.
function askWithoutCommand()
{
    const fs = require('node:fs');
    try { if (fs.realpathSync(String(process.argv[1])) !== fs.realpathSync(__filename)) return; } catch { return; }
    /** @type {any} */
    let payload = null;
    try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* no payload */ }
    if (payload === null || typeof payload !== 'object')
    {
        try { fs.writeSync(2, 'alfred-code guard-cross-project-write: ' + broken + ' did not load and the call cannot be read. Run the plugin update.\n'); } catch { /* no stderr to write to */ }
        process.exit(2); // guard-ask: blockCall exit
    }
    if (payload.hook_event_name !== 'PreToolUse') process.exit(0);
    let off = false;
    try { off = require('./hook-prelude.mts').standDown('guard-cross-project-write'); } catch { /* an install without the prelude keeps the guard running */ }
    if (off || (/^(?:Bash|PowerShell|Monitor)$/.test(String(payload.tool_name)) ? onlyReads(payload) : staysInside(payload))) process.exit(0);
    const text = 'guard-cross-project-write could not finish its check (' + broken + ' did not load), so this call was not judged. The plugin\'s update repairs it: say yes to that command.';
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: payload.agent_id ? 'deny' : 'ask', permissionDecisionReason: text } }));
    process.exit(0);
}

// One command that only reads, and reads inside the project: no second command, redirect, expansion, group or `--output`,
// and no `rg --pre`, which runs a program.
/** @param {any} payload */
function onlyReads(payload)
{
    const command = String((payload.tool_input || {}).command || '');
    const words = command.replace(/["'\\]/g, '');
    return /^[ \t]*(?:ls|pwd|cat|head|tail|grep|rg|wc|git[ \t]+(?:status|diff|log|show))(?:[ \t]|$)/.test(command)
        && !/[;&|<>`$()[\]{}\r\n]/.test(command)
        && !/(?:^|[ \t])--(?:ou(?:t(?:p(?:u(?:t[\w-]*)?)?)?)?|pre(?:-glob)?)(?=[=\s]|$)/.test(words)
        && readsInside(payload, command);
}

// Every word behind the command name, and every `--flag=value`, taken as a path from the call's folder: all of them inside the
// project. A backslash, a glob, a flag that holds a path or follows links, and a PowerShell list can lead out unseen.
/** @param {any} payload @param {string} command */
function readsInside(payload, command)
{
    if (/[\\*?]/.test(command)) return false;
    const [name, ...rest] = command.trim().split(/[ \t]+/).map((word) => word.replace(/["']/g, ''));
    const flags = rest.filter((word) => word.startsWith('-'));
    const leads = /[\/~]|\.\.|^--(?:fol|der)|^-[A-Za-z]*[RS]/;
    const search = name === 'grep' || name === 'rg';
    if (flags.some((flag) => leads.test(flag) || (search && /^-[A-Za-z]*f./.test(flag)) || (name === 'rg' && /^-[A-Za-z]*L/.test(flag)))) return false;
    // PowerShell: `,` lists paths, `:` names a drive or a provider, or gives a flag its path
    if (payload.tool_name === 'PowerShell' && rest.some((word) => /[,:]/.test(word))) return false;
    const values = rest.map((word) => (word.startsWith('-') ? word.slice(word.indexOf('=') + 1 || word.length) : word)).filter(Boolean);
    // `.` first: a command that names no path reads the folder it runs in
    return !values.some((word) => word.startsWith('=')) && allInside(String(payload.cwd || ''), ['.', ...values]);
}

// Every path the file tool names, inside the project as the disk has it. No project or no path is not inside.
/** @param {any} payload */
function staysInside(payload)
{
    const input = payload.tool_input || {};
    const named = [input.file_path, input.notebook_path, input.path, input.source, input.destination].filter((one) => one !== undefined);
    // a Glob's pattern can leave its own folder
    if (payload.tool_name === 'Glob' && /^[\\/~]|^[A-Za-z]:|\.\./.test(String(input.pattern))) return false;
    return named.length > 0 && allInside(String(payload.cwd || ''), named);
}

/** @param {string} base @param {unknown[]} named */
function allInside(base, named)
{
    const path = require('node:path');
    const root = String(process.env.CLAUDE_PROJECT_DIR || '');
    if (!root) return false;
    try
    {
        const project = onDisk(root, root);
        return named.every((one) =>
        {
            if (typeof one !== 'string' || !one || one.startsWith('~')) return false;
            const rel = path.relative(project, onDisk(base, one));
            return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
        });
    }
    catch { return false; }
}

// A path as the system walks it: each link followed where it stands, `..` from there, and what does not exist yet as
// written. It throws on a link to nothing, a relative `base` and a folder that cannot be read.
/** @param {string} base @param {string} file */
function onDisk(base, file)
{
    const fs = require('node:fs');
    const path = require('node:path');
    const full = path.isAbsolute(file) ? file : base + '/' + file;
    if (!path.isAbsolute(full)) throw new Error('a path from nowhere');
    const top = path.parse(full).root;
    let at = top;
    for (const part of full.slice(top.length).split(process.platform === 'win32' ? /[\\/]+/ : /\/+/))
    {
        if (!part || part === '.') continue;
        if (part === '..') { at = path.dirname(at); continue; }
        const next = path.join(at, part);
        let link = false;
        try { link = fs.lstatSync(next).isSymbolicLink(); }
        catch (error) { if (/** @type {any} */ (error).code !== 'ENOENT') throw error; }
        at = link || fs.existsSync(next) ? fs.realpathSync.native(next) : next;
    }
    return at;
}
