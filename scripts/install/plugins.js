// @ts-check
'use strict';
// plugins.js - the entry a user's Node starts by path: it checks the Node floor, then loads plugins-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./plugins-command.mts');
