#!/usr/bin/env node
// @ts-check
'use strict';
// release-notes.js - the entry a user's Node starts by path: it checks the Node floor, then loads release-notes-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./release-notes-command.mts');
