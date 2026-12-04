'use strict';
// The named values of the Node floor (install/node-floor.js).

// The Node versions that strip types with no ExperimentalWarning: 22.18.0 and newer on 22.x, 24.3.0 and newer from 24 on.
// 23.x prints the warning on stderr at every hook and is end of life, so it is under the floor.
const NODE_FLOOR_RANGE = '^22.18.0 || >=24.3.0';
const FLOOR_22 = Object.freeze({ major: 22, minor: 18 });
const FLOOR_24 = Object.freeze({ major: 24, minor: 3 });
const FLOOR_NEWER_MAJOR = 25;
// 'v22.12.0', '22.12.0', '22.18.0-nightly2025', '22.12.0+build': the three numbers, any prefix 'v' and suffix dropped.
const VERSION_SHAPE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;
const FLOOR_LINE = (version) => `!! alfred-code needs Node 22.18 or newer on 22.x, or 24.3 or newer, to load its TypeScript; this is Node ${version}. Update Node, then start Claude Code or run the command again.`;

// The canonical text of the pinned inline copy (`node-floor-inline`): an entry an install copies into a user's project
// cannot require scripts/install/node-floor.js, so it opens with these lines, before any other require. Plain CommonJS
// that any Node can parse; node-floor.test.js holds its output equal to nodeFloorLine for every version around the floor.
const NODE_FLOOR_INLINE = [
    '{',
    '    const found = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(process.versions.node);',
    "    if (found && !(Number(found[1]) >= 25 || (found[1] === '22' && Number(found[2]) >= 18) || (found[1] === '24' && Number(found[2]) >= 3)))",
    '    {',
    "        try { require('fs').writeSync(2, '!! alfred-code needs Node 22.18 or newer on 22.x, or 24.3 or newer, to load its TypeScript; this is Node ' + found[1] + '.' + found[2] + '.' + found[3] + '. Update Node, then start Claude Code or run the command again.\\n'); } catch { /* no stderr to write to */ }",
    '        process.exit(1);',
    '    }',
    '}',
].join('\n');

module.exports = { NODE_FLOOR_RANGE, FLOOR_22, FLOOR_24, FLOOR_NEWER_MAJOR, VERSION_SHAPE, FLOOR_LINE, NODE_FLOOR_INLINE };
