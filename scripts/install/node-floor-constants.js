// @ts-check
'use strict';
// The named values of the Node floor (install/node-floor.js).

// The floor of this plugin: any Node 26 and newer, so the major alone is tested. Node 26 strips types with no
// ExperimentalWarning from 26.0.0.
const NODE_FLOOR_RANGE = '>=26.0.0';
const FLOOR = Object.freeze({ major: 26 });
// 'v22.12.0', '22.12.0', '26.0.0-nightly2026', '22.12.0+build': the three numbers, any prefix 'v' and suffix dropped.
const VERSION_SHAPE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;
/** @param {string} version @param {string} execPath - The Node that ran, since a PATH can change between shells. */
const FLOOR_LINE = (version, execPath) => `!! alfred-code needs Node 26 or newer to load its TypeScript; this is Node ${version} at ${execPath}. The PATH or the nvm current link may have moved to another Node. Tool calls stay blocked until this is fixed: in your own terminal, check node --version, then run nvm use 26 or install Node 26, then try again or restart Claude Code.`;

// The canonical text of the pinned inline copy (`node-floor-inline`): an entry an install copies into a user's project
// cannot require scripts/install/node-floor.js, so it opens with these lines, before any other require. Plain CommonJS
// that any Node can parse; node-floor.test.mts holds its output equal to nodeFloorLine for every version around the floor.
const NODE_FLOOR_INLINE = [
    '{',
    '    const found = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(process.versions.node);',
    '    if (found && Number(found[1]) < 26)',
    '    {',
    "        try { require('fs').writeSync(2, '!! alfred-code needs Node 26 or newer to load its TypeScript; this is Node ' + found[1] + '.' + found[2] + '.' + found[3] + ' at ' + process.execPath + '. The PATH or the nvm current link may have moved to another Node. Tool calls stay blocked until this is fixed: in your own terminal, check node --version, then run nvm use 26 or install Node 26, then try again or restart Claude Code.\\n'); } catch { /* no stderr to write to */ }",
    '        process.exit(1);',
    '    }',
    '}',
].join('\n');

module.exports = { NODE_FLOOR_RANGE, FLOOR, VERSION_SHAPE, FLOOR_LINE, NODE_FLOOR_INLINE };
