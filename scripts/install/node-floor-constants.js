// @ts-check
'use strict';
// The named values of the Node floor (install/node-floor.js).

// The floor every alfred plugin runs on: Node 26.13.1 and newer. It strips types with no ExperimentalWarning.
const NODE_FLOOR_RANGE = '>=26.13.1';
const FLOOR = Object.freeze({ major: 26, minor: 13, patch: 1 });
// 'v22.12.0', '22.12.0', '26.13.1-nightly2026', '22.12.0+build': the three numbers, any prefix 'v' and suffix dropped.
const VERSION_SHAPE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;
/** @param {string} version */
const FLOOR_LINE = (version) => `!! alfred-code needs Node 26.13.1 or newer to load its TypeScript; this is Node ${version}. Update Node, then start Claude Code or run the command again.`;

// The canonical text of the pinned inline copy (`node-floor-inline`): an entry an install copies into a user's project
// cannot require scripts/install/node-floor.js, so it opens with these lines, before any other require. Plain CommonJS
// that any Node can parse; node-floor.test.mts holds its output equal to nodeFloorLine for every version around the floor.
const NODE_FLOOR_INLINE = [
    '{',
    '    const found = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(process.versions.node);',
    "    if (found && !(Number(found[1]) > 26 || (found[1] === '26' && (Number(found[2]) > 13 || (found[2] === '13' && Number(found[3]) >= 1)))))",
    '    {',
    "        try { require('fs').writeSync(2, '!! alfred-code needs Node 26.13.1 or newer to load its TypeScript; this is Node ' + found[1] + '.' + found[2] + '.' + found[3] + '. Update Node, then start Claude Code or run the command again.\\n'); } catch { /* no stderr to write to */ }",
    '        process.exit(1);',
    '    }',
    '}',
].join('\n');

module.exports = { NODE_FLOOR_RANGE, FLOOR, VERSION_SHAPE, FLOOR_LINE, NODE_FLOOR_INLINE };
