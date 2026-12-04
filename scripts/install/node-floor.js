// @ts-check
'use strict';
// The Node floor for the stack's TypeScript, and the line that says it. Plain JavaScript on purpose: this is the file a
// user's Node loads before any TypeScript can, so it runs on a Node far older than the floor. Values in, a line or null out.
const { NODE_FLOOR_RANGE, FLOOR_22, FLOOR_23, FLOOR_NEWER_MAJOR, VERSION_SHAPE, FLOOR_LINE } = require('./node-floor-constants.js');

/**
 * Says whether a Node version is under the floor.
 * @param {unknown} version - A version as `process.versions.node` or `node -v` spells it, with or without a leading 'v'.
 * @returns {string | null} The one line naming the version and the floor, or null at or above the floor and for a version that does not parse.
 */
function nodeFloorLine(version)
{
    if (typeof version !== 'string') return null;
    const found = VERSION_SHAPE.exec(version.trim());
    if (!found) return null;
    const [major, minor] = [Number(found[1]), Number(found[2])];
    const onFloor = major >= FLOOR_NEWER_MAJOR
        || (major === FLOOR_22.major && minor >= FLOOR_22.minor)
        || (major === FLOOR_23.major && minor >= FLOOR_23.minor);
    return onFloor ? null : FLOOR_LINE(`${found[1]}.${found[2]}.${found[3]}`);
}

module.exports = { NODE_FLOOR_RANGE, nodeFloorLine };
