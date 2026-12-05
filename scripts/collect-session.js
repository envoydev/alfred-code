#!/usr/bin/env node
// @ts-check
'use strict';
// collect-session.js - the entry a user's Node starts by path: it checks the Node floor, then loads collect-session-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./collect-session-command.mts');
