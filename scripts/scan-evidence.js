#!/usr/bin/env node
// @ts-check
'use strict';
// scan-evidence.js - the entry a user's Node starts by path: it checks the Node floor, then loads scan-evidence-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./scan-evidence-command.mts');
