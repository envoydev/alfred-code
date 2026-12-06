#!/usr/bin/env node
// @ts-check
'use strict';
// alfred-code.js - the entry a user's Node starts by path: it checks the Node floor, then loads alfred-code-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./alfred-code-command.mts');
