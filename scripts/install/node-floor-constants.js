'use strict';
// The named values of the Node floor (install/node-floor.js).

// The Node versions with type stripping on by default: 22.18.0 and newer on 22.x, 23.6.0 and newer from 23 on.
const NODE_FLOOR_RANGE = '^22.18.0 || >=23.6.0';
const FLOOR_22 = Object.freeze({ major: 22, minor: 18 });
const FLOOR_23 = Object.freeze({ major: 23, minor: 6 });
const FLOOR_NEWER_MAJOR = 24;
// 'v22.12.0', '22.12.0', '22.18.0-nightly2025', '22.12.0+build': the three numbers, any prefix 'v' and suffix dropped.
const VERSION_SHAPE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;
const FLOOR_LINE = (version) => `!! alfred-code needs Node 22.18 or newer (23.6 or newer on 23.x) to load its TypeScript; this is Node ${version}. Update Node, then start Claude Code or run the command again.`;

// The canonical text of the pinned inline copy (`node-floor-inline`): an entry an install copies into a user's project
// cannot require scripts/install/node-floor.js, so it opens with these lines, before any other require. Plain CommonJS
// that any Node can parse; node-floor.test.js holds its output equal to nodeFloorLine for every version around the floor.
const NODE_FLOOR_INLINE = [
    '{',
    '    const found = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(process.versions.node);',
    "    if (found && !(Number(found[1]) >= 24 || (found[1] === '22' && Number(found[2]) >= 18) || (found[1] === '23' && Number(found[2]) >= 6)))",
    '    {',
    "        try { require('fs').writeSync(2, '!! alfred-code needs Node 22.18 or newer (23.6 or newer on 23.x) to load its TypeScript; this is Node ' + found[1] + '.' + found[2] + '.' + found[3] + '. Update Node, then start Claude Code or run the command again.\\n'); } catch { /* no stderr to write to */ }",
    '        process.exit(1);',
    '    }',
    '}',
].join('\n');

module.exports = { NODE_FLOOR_RANGE, FLOOR_22, FLOOR_23, FLOOR_NEWER_MAJOR, VERSION_SHAPE, FLOOR_LINE, NODE_FLOOR_INLINE };
