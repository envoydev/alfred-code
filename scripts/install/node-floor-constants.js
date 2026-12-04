'use strict';
// The named values of the Node floor (install/node-floor.js).

// The Node versions with type stripping on by default: 22.18.0 and newer on 22.x, 23.6.0 and newer from 23 on.
const NODE_FLOOR_RANGE = '^22.18.0 || >=23.6.0';
const FLOOR_22 = Object.freeze({ major: 22, minor: 18 });
const FLOOR_23 = Object.freeze({ major: 23, minor: 6 });
const FLOOR_NEWER_MAJOR = 24;
// 'v22.12.0', '22.12.0', '22.18.0-nightly2025', '22.12.0+build': the three numbers, any prefix 'v' and suffix dropped.
const VERSION_SHAPE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;
const FLOOR_LINE = (version) => `!! alfred-code needs Node 22.18 or newer (23.6 or newer on 23.x) to load its TypeScript; this is Node ${version}. Update Node, then run this again.`;

module.exports = { NODE_FLOOR_RANGE, FLOOR_22, FLOOR_23, FLOOR_NEWER_MAJOR, VERSION_SHAPE, FLOOR_LINE };
