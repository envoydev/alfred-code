#!/usr/bin/env node
// @ts-check
'use strict';
// guard-layer-table.js - the entry a user's Node starts by path: it checks the Node floor, then loads guard-layer-table-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('../../scripts/install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./guard-layer-table-command.mts');
