// @ts-check
'use strict';
// The named values of the Node floor (install/node-floor.js).

// The floor of this plugin: Node reads TypeScript by itself from 22.18.0 in the 22 line and from 23.6.0 in the 23
// line, and every later major does. 23.6.0 and 24.0 to 24.2 print one ExperimentalWarning for it, which is accepted.
const NODE_FLOOR_RANGE = '^22.18.0 || >=23.6.0';
// `lines`: the lowest minor of a major that serves from a minor on; `major`: the first major that serves whole.
const FLOOR = Object.freeze({ lines: /** @type {Readonly<Record<number, number>>} */ (Object.freeze({ 22: 18, 23: 6 })), major: 24 });
const FLOOR_WORDS = '22.18 or newer (23.6 or newer in the 23 line)';
// The version a line tells a person to install: the one this repo is built on (.nvmrc), not the floor's own major.
const ADVISED_MAJOR = 26;
// 'v22.12.0', '22.12.0', '26.0.0-nightly2026', '22.12.0+build': the three numbers, any prefix 'v' and suffix dropped.
const VERSION_SHAPE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;
/** @param {string} version @param {string} execPath - The Node that ran, since a PATH can change between shells. */
const FLOOR_LINE = (version, execPath) => `!! alfred-code needs Node ${FLOOR_WORDS} to load its TypeScript; this is Node ${version} at ${execPath}. The PATH or the nvm current link may have moved to another Node. Tool calls stay blocked until this is fixed: in your own terminal, check node --version, then run nvm use ${ADVISED_MAJOR} or install Node ${ADVISED_MAJOR}, then try again or restart Claude Code.`;

// The canonical text of the pinned inline copy (`node-floor-inline`): an entry an install copies into a user's project
// cannot require scripts/install/node-floor.js, so it opens with these lines, before any other require. Plain CommonJS
// that any Node can parse; node-floor.test.mts holds its output equal to nodeFloorLine for every version around the floor.
const NODE_FLOOR_INLINE = [
    '{',
    '    const found = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(process.versions.node);',
    '    if (found && (Number(found[1]) < 22 || (Number(found[1]) === 22 && Number(found[2]) < 18) || (Number(found[1]) === 23 && Number(found[2]) < 6)))',
    '    {',
    "        try { require('fs').writeSync(2, '!! alfred-code needs Node 22.18 or newer (23.6 or newer in the 23 line) to load its TypeScript; this is Node ' + found[1] + '.' + found[2] + '.' + found[3] + ' at ' + process.execPath + '. The PATH or the nvm current link may have moved to another Node. Tool calls stay blocked until this is fixed: in your own terminal, check node --version, then run nvm use 26 or install Node 26, then try again or restart Claude Code.\\n'); } catch { /* no stderr to write to */ }",
    '        process.exit(1);',
    '    }',
    '}',
].join('\n');

module.exports = { NODE_FLOOR_RANGE, FLOOR, FLOOR_WORDS, ADVISED_MAJOR, VERSION_SHAPE, FLOOR_LINE, NODE_FLOOR_INLINE };
