// @ts-check
'use strict';
// stamp.js - the entry a user's Node starts by path: it checks the Node floor, then loads stamp-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./stamp-command.mts');
