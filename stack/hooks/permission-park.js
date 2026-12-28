#!/usr/bin/env node
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// @ts-check
'use strict';
// permission-park.js - the entry a user's Node starts by path: it checks the Node floor, then loads permission-park-command.mts, whose command blocks run when this file is the process's entry.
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
module.exports = require('./permission-park-command.mts');
// PermissionRequest hook (no matcher: every tool): while the user is away under a live auto-run, a permission prompt on the build allow list is answered and any other is parked for the close. Every failure ends in no output, so the prompt shows as today.
