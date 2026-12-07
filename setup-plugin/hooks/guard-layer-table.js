#!/usr/bin/env node
// @ts-check
'use strict';
// guard-layer-table.js - the entry a user's Node starts by path: it checks the Node floor, then loads guard-layer-table-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('../../scripts/install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
// Node's compile cache keeps the type-stripped, compiled TypeScript between runs: a hook run took 98 ms without it, 40 ms with it (2026-12-07).
try { require('node:module').enableCompileCache(require('node:path').join(require('node:os').tmpdir(), 'alfred-v8-modules')); } catch { /* only a Node with no enableCompileCache throws here; a dir it cannot write returns status FAILED and the entry loads uncached */ }
module.exports = require('./guard-layer-table-command.mts');
