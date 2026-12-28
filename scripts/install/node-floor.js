// @ts-check
'use strict';
// The Node floor for the stack's TypeScript, and the line that says it. Plain JavaScript on purpose: this is the file a
// user's Node loads before any TypeScript can, so it runs on a Node far older than the floor. Values in, a line or null out.
const fs = require('fs');
const { NODE_FLOOR_RANGE, FLOOR, VERSION_SHAPE, FLOOR_LINE, NODE_FLOOR_INLINE } = require('./node-floor-constants.js');

/**
 * Says whether a Node version is under the floor.
 * @param {unknown} version - A version as `process.versions.node` or `node -v` spells it, with or without a leading 'v'.
 * @param {string} [execPath] - The Node that runs, named in the line.
 * @returns {string | null} The one line naming the version, its path and the floor, or null at or above the floor and for a version that does not parse.
 */
function nodeFloorLine(version, execPath = process.execPath)
{
    if (typeof version !== 'string') return null;
    const found = VERSION_SHAPE.exec(version.trim());
    if (!found) return null;
    const major = Number(found[1]);
    const minor = FLOOR.lines[major];
    const serves = major >= FLOOR.major || (minor !== undefined && Number(found[2]) >= minor);
    return serves ? null : FLOOR_LINE(`${found[1]}.${found[2]}.${found[3]}`, execPath);
}

/**
 * Stops the process with the floor line when the Node version is under the floor. An entry calls it first, before it
 * requires any module that is TypeScript.
 * @param {unknown} version - The running Node version, as for `nodeFloorLine`.
 * @param {{ writeStderr?: (text: string) => void, exit?: (code: number) => void }} [seams] - Test seams; they default to a synchronous stderr write and `process.exit`.
 */
function exitUnderFloor(version, seams = {})
{
    const line = nodeFloorLine(version);
    if (line === null) return;
    const writeStderr = seams.writeStderr || ((text) => { try { fs.writeSync(2, text); } catch { /* no stderr to write to */ } });
    const exit = seams.exit || ((code) => process.exit(code));
    writeStderr(`${line}\n`);
    exit(1);
}

module.exports = { NODE_FLOOR_RANGE, NODE_FLOOR_INLINE, nodeFloorLine, exitUnderFloor };
