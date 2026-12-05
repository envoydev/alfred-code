#!/usr/bin/env node
// @ts-check
'use strict';
// build-eval-bundle.js - the entry a user's Node starts by path: it checks the Node floor, then loads build-eval-bundle-command.mts, whose command blocks run when this file is the process's entry.
const { exitUnderFloor } = require('./install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
module.exports = require('./build-eval-bundle-command.mts');
