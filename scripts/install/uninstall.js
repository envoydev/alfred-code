// @ts-check
'use strict';
// uninstall.js - the entry a user's Node starts by path: it checks the Node floor, then loads uninstall-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./uninstall-command.mts');
