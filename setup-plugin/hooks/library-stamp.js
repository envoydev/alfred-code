#!/usr/bin/env node
// @ts-check
'use strict';
// SessionStart, core entry: plugins update themselves, LIBRARY copies move only on
// /alfred-code:update. It tells the user (who runs the update) and the model (so it does not trust a copy's content as
// current) when the project's copies are from an older release than the stack that is running, when the seats that came
// through the plugin are gone, and when an account skill overrides the project's copy. On a startup alone it adds the
// two Node lines (a node in one nvm version folder, a Node under the floor). It is wired at a startup, a clear, a resume
// and a fork, never at a compaction. Silent in every other case, and never fails a session.
//
// The library lines read the project's own stamp alone: a repo never set up gets none of them (B-I1).
//
// THE 2.1.0 SKEW WINDOW. 2.1.0 moved every skill out of the core into the project; the seats followed as library
// copies linked per pick, and the core carries none. The core updates itself (another project's update, auto-update);
// the copies and the links move only on this project's /alfred-code:update. A stamp from before the
// move (no `seats-route:` line) under a core at or past 2.1.0 is that window - the house skills the
// rules name are not installed yet and no seat is linked - so the line says it in those words.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Node's compile cache keeps the type-stripped, compiled TypeScript between runs, as in every other entry: a run took
// 91 ms without it, 47 ms with it (2026-12-25).
try { require('node:module').enableCompileCache(path.join(os.tmpdir(), 'alfred-v8-modules')); } catch { /* only a Node with no enableCompileCache throws here; a dir it cannot write returns status FAILED and the hook loads uncached */ }
// STACK HOOK GATES (2.1.5 M4) - the core's hook-prelude.mts from the plugin root: the csv opt-out, `hook_profile:
// minimal` and a Cursor payload stand it down; GATE 4 is skipped (`setUp: false`) - the Node lines are said in a repo
// never set up too, and the stamp reads below already say nothing there.
const PRELUDE = path.join(__dirname, '..', '..', 'stack', 'hooks', 'hook-prelude.mts');

const NODE_PATH_MODULE = path.join(__dirname, '..', '..', 'scripts', 'install', 'node-path.mts');
const NODE_FLOOR_MODULE = path.join(__dirname, '..', '..', 'scripts', 'install', 'node-floor.js');
const SESSION_START_SOURCE = Object.freeze({ startup: 'startup' });
const SEATS_GONE = "The stack's agents moved out of the plugin: no stack seat dispatches here until you run /alfred-code:update";
const PLAIN_ADVICE = ' - run /alfred-code:update to take the newer skills and agents';
const ROOT_SEARCH_LEVELS = 5;
const WORKSPACE_RECORD = path.join('.alfred', 'workspace.json');
// The stack's version and the stamp's are echoed into the session, and the stamp is a project file a clone can fill with any
// text: only a plain release number is ever read as one.
const RELEASE_RE = /^\d+\.\d+\.\d+$/;
/** @typedef {[number, number, number]} Release */
/** @type {Release} The version that moved every skill into the project (THE 2.1.0 SKEW WINDOW, above). */
const SKILLS_MOVED = [2, 1, 0];

/** @typedef {{ cwd?: string, source?: string }} SessionInput */
/** @typedef {typeof import('../../scripts/install/stamp-command.mts')} StampModule */

/** @param {string} version one RELEASE_RE accepts, so it is three numbers @returns {Release} */
const releaseOf = (version) => /** @type {Release} */ (version.split('.').map((part) => parseInt(part, 10)));
/** @param {Release} x @param {Release} y */
const newer = (x, y) => (x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] > y[2]);

// True when the stamp says `seats-route: plugin` and no seat is linked (a symlink) in the project's .claude/agents - the
// predicate rules-session's `seatsMoved` uses, so both say it of the same project.
/** @param {string | null} stampFile @param {string} project @param {((file: string | null) => string | null) | undefined} readSeatsRoute */
function seatsMoved(stampFile, project, readSeatsRoute)
{
    if (!readSeatsRoute || readSeatsRoute(stampFile) !== 'plugin') return false;
    const dir = path.join(project, '.claude', 'agents');
    try { return !fs.readdirSync(dir).some((f) => fs.lstatSync(path.join(dir, f)).isSymbolicLink()); } catch { return true; }
}

function main()
{
    let off = false;
    try { off = require(PRELUDE).standDown('library-stamp', process.env, process.argv, { setUp: false }); } catch { /* no prelude: run */ }
    if (off) return;
    /** @type {SessionInput} */
    let input = {};
    try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}') || {}; } catch { input = {}; }
    let cursorOff = false;
    try { cursorOff = require(PRELUDE).cursorStandDown(input, __filename); } catch { /* no prelude: run */ }
    if (cursorOff) return;
    const lines = [];
    const nvmLine = nvmWarning(input);
    if (nvmLine) lines.push(nvmLine);
    const floorLine = floorWarning(input);
    if (floorLine) lines.push(floorLine);
    const root = process.env.CLAUDE_PLUGIN_ROOT;
    const libraryLine = root ? libraryWarning(input, root) : '';
    if (libraryLine) lines.push(libraryLine);
    if (!lines.length) return;
    const line = lines.join(' ');
    process.stdout.write(JSON.stringify({ systemMessage: line, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } }));
}

// A1 (R10): node from one nvm version folder is lost with that version. Said once per session, on a startup only.
// The module is read from the plugin's own tree: a layout without it gives no line.
/** @param {SessionInput} input */
function nvmWarning(input)
{
    if (input.source !== SESSION_START_SOURCE.startup) return '';
    try
    {
        const { nvmPathWarning } = require(NODE_PATH_MODULE);
        return nvmPathWarning({ execPath: process.execPath, pathEnv: process.env.PATH, home: os.homedir(), platform: process.platform, exists: fs.existsSync }) || '';
    }
    catch { return ''; }
}

// The Node floor for the stack's TypeScript: a Node under it cannot load the stack's code. Said once per session, on a
// startup only, from the same module init and update use; a layout without it gives no line.
/** @param {SessionInput} input */
function floorWarning(input)
{
    if (input.source !== SESSION_START_SOURCE.startup) return '';
    try
    {
        const { nodeFloorLine } = require(NODE_FLOOR_MODULE);
        return nodeFloorLine(process.versions.node) || '';
    }
    catch { return ''; }
}

// A member of a workspace is updated by the root that lists it, so the advice names that root (at most 5 levels up). It
// is the folder's relative path, built here from `..` and never from the record's text. Any read failure keeps the plain advice.
/** @param {string} project */
function updateAdvice(project)
{
    const root = memberRoot(project);
    return root ? ` - run /alfred-code:update in ${root} - it updates its members` : PLAIN_ADVICE;
}

/** The listing root's relative path, or '' for a project no root lists. @param {string} project */
function memberRoot(project)
{
    try
    {
        let rootRel = '..';
        let folder = path.resolve(project);
        for (let level = 0; level < ROOT_SEARCH_LEVELS; level += 1)
        {
            const above = path.dirname(folder);
            if (above === folder) break;
            const member = path.relative(above, path.resolve(project)).split(path.sep).join('/');
            if (fs.existsSync(path.join(above, '.claude', 'alfred-code.stamp')) && listsMember(above, member)) return rootRel;
            folder = above;
            rootRel = `${rootRel}/..`;
        }
    }
    catch { /* an unreadable folder: the plain advice */ }
    return '';
}

// True when the folder's workspace record lists `member` (a path below it, `/` separated) among its children and does not ignore it.
/** @param {string} folder @param {string} member */
function listsMember(folder, member)
{
    try
    {
        const record = JSON.parse(fs.readFileSync(path.join(folder, WORKSPACE_RECORD), 'utf8'));
        const ignored = Array.isArray(record.ignoredChildren) && record.ignoredChildren.includes(member);
        return !ignored && Array.isArray(record.children) && record.children.includes(member);
    }
    catch { return false; }
}

// What the plugin root gives the check: the stamp reader, the stamp's own path helper and the stack's release. null where
// any of them does not load.
/** @param {string} root */
function stackAt(root)
{
    try
    {
        /** @type {StampModule} */
        const { readLibrary, validItemName, readSeatsRoute } = require(path.join(root, 'scripts', 'install', 'stamp-command.mts'));
        /** @type {typeof import('../../scripts/install/brand.mts')} */
        const { stampFile } = require(path.join(root, 'scripts', 'install', 'brand.mts'));
        const { version } = JSON.parse(fs.readFileSync(path.join(root, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8'));
        return { readLibrary, validItemName, readSeatsRoute, stampFile, version: String(version || '') };
    }
    catch { return null; }
}

// The project's skills an account skill of the same name overrides: Claude Code runs personal over project. Said whether or
// not the stamp is stale, since library-check.js's own read runs only on demand (validate / status). A name is checked before
// it is joined to the account's skills folder, so only a plain name is ever probed or echoed.
/** @param {string[]} names @param {StampModule['validItemName']} validItemName */
function shadowedSkills(names, validItemName)
{
    const skillsDir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'skills');
    return names.filter((name) =>
    {
        if (!validItemName(name, skillsDir)) return false;
        try { return fs.statSync(path.join(skillsDir, name)).isDirectory(); } catch { return false; }
    });
}

// The stale-copy and shadowed-skill line, or '' for silence.
/** @param {SessionInput} input @param {string} root */
function libraryWarning(input, root)
{
    const stack = stackAt(root);
    if (!stack) return '';
    const project = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const stampFile = stack.stampFile(path.join(project, '.claude')).read;
    const lib = stack.readLibrary(stampFile);
    const from = String((lib && lib.version) || '');
    if (!lib || !RELEASE_RE.test(from) || !RELEASE_RE.test(stack.version)) return '';
    const [now, then] = [releaseOf(stack.version), releaseOf(from)];
    const older = newer(now, then);
    const moved = older && !newer(SKILLS_MOVED, now) && newer(SKILLS_MOVED, then) && !(stack.readSeatsRoute && stack.readSeatsRoute(stampFile));
    // Said only while the stamp is behind the stack: a current stamp's route is the update's own.
    const seatsGone = older && seatsMoved(stampFile, project, stack.readSeatsRoute);
    const shadowed = shadowedSkills(Object.keys(lib.skills || {}), stack.validItemName);
    const parts = [];
    // A member's two update instructions name the root too.
    const listing = moved || seatsGone ? memberRoot(project) : '';
    const inRoot = listing ? ` in ${listing}` : '';
    const forMembers = listing ? ' - it updates its members' : '';
    if (moved) parts.push(`this project's skills and seats are from ${from}, and 2.1.0 moved every skill into the project, and every seat is now a library copy linked per pick, the core carries none (the stack is ${stack.version}) - until /alfred-code:update runs here the house skills the rules name are not installed and no seat is linked: run /alfred-code:update${inRoot} now${forMembers}`);
    // The seats' loss names the update once: its own line ends in the instruction, so the stale-copy line leaves its own off.
    else if (older) parts.push(`this project's library copies are from ${from}, the stack is ${stack.version}${seatsGone ? '' : updateAdvice(project)}`);
    if (seatsGone) parts.push(`${SEATS_GONE}${inRoot}${forMembers}`);
    if (shadowed.length) parts.push(`an account skill overrides this project's own copy of the same name (Claude Code runs personal over project): ${shadowed.join(', ')} - remove the account copy once every project has updated`);
    return parts.length ? `alfred-code: ${parts.join('; ')}.` : '';
}

try { main(); } catch { /* fail open: a session never breaks on this line */ }
