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

// True when the stamp says `seats-route: plugin` and no seat is linked (a symlink) in the project's .claude/agents.
/** @param {string} stampFile @param {string} project @param {((file: string | null) => string | null) | undefined} readSeatsRoute */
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
/** @param {{ source?: string }} input */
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
/** @param {{ source?: string }} input */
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
const PLAIN_ADVICE = ' - run /alfred-code:update to take the newer skills and agents';
const ROOT_SEARCH_LEVELS = 5;
const WORKSPACE_RECORD = path.join('.alfred', 'workspace.json');
/** @param {string} project */
function updateAdvice(project)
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
            if (fs.existsSync(path.join(above, '.claude', 'alfred-code.stamp')) && listsMember(above, member)) return ` - run /alfred-code:update in ${rootRel} - it updates its members`;
            folder = above;
            rootRel = `${rootRel}/..`;
        }
    }
    catch { /* an unreadable folder: the plain advice */ }
    return PLAIN_ADVICE;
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

// The stale-copy and shadowed-skill line, or '' for silence.
/** @param {{ cwd?: string }} input @param {string} root */
function libraryWarning(input, root)
{
    const project = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    let readLibrary, validItemName, stampFile, readSeatsRoute;
    try
    {
        ({ readLibrary, validItemName, readSeatsRoute } = require(path.join(root, 'scripts', 'install', 'stamp-command.mts')));
        ({ stampFile } = require(path.join(root, 'scripts', 'install', 'brand.mts')));
    }
    catch { return ''; }
    const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const projectStampFile = stampFile(path.join(project, '.claude')).read;
    const lib = readLibrary(projectStampFile);
    if (!lib || !lib.version) return '';
    let stack = '';
    try { stack = JSON.parse(fs.readFileSync(path.join(root, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; } catch { return ''; }
    // Both are echoed into the session, and the stamp is a project file a clone can fill with any
    // text: only a plain release number is ever read as one.
    const release = /^\d+\.\d+\.\d+$/;
    if (!release.test(String(lib.version)) || !release.test(String(stack))) return '';
    // The release test above holds each side to three numbers, so the tuple type is true.
    /** @param {string} v @returns {[number, number, number]} */
    const n = (v) => /** @type {[number, number, number]} */ (String(v).split('.').map((x) => parseInt(x, 10) || 0));
    /** @param {[number, number, number]} x @param {[number, number, number]} y */
    const newer = (x, y) => (x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : (x[2] || 0) > (y[2] || 0));
    const [a, b] = [n(stack), n(lib.version)];
    const older = newer(a, b);
    /** @type {[number, number, number]} */
    const MOVE = [2, 1, 0];
    const moved = older && !newer(MOVE, a) && newer(MOVE, b) && !(readSeatsRoute && readSeatsRoute(projectStampFile));
    // The seats' own loss, apart from the 2.1.0 skills case: the stamp says the seats came through the plugin and no seat is
    // linked into .claude/agents - the predicate rules-session's `seatsMoved` uses, so both say it of the same project. Said only while the stamp is behind the stack: a current stamp's route is the update's own.
    const seatsGone = older && seatsMoved(projectStampFile, project, readSeatsRoute);
    // I6 (R47, fix round 1): a personal skill in the ACCOUNT dir overrides a project library copy of
    // the same name (Claude Code runs personal over project) - flagged here too, whether or not the
    // stamp is stale, since library-check.js's own read only runs on demand (validate/status).
    // N1/N2: a name is validated before it is ever joined against the account skills/ dir - this
    // line's own comment above promises only a plain name is echoed into the session, and a name
    // that fails the check is dropped before the isDir probe, never echoed.
    const acctSkillsDir = path.join(account, 'skills');
    const shadowed = Object.keys(lib.skills || {}).filter((name) =>
    {
        if (!validItemName(name, acctSkillsDir)) return false;
        let isDir = false;
        try { isDir = fs.statSync(path.join(acctSkillsDir, name)).isDirectory(); } catch { isDir = false; }
        return isDir;
    });
    if (!older && !shadowed.length && !seatsGone) return '';
    const parts = [];
    if (moved) parts.push(`this project's skills and seats are from ${lib.version}, and 2.1.0 moved every skill into the project, and every seat is now a library copy linked per pick, the core carries none (the stack is ${stack}) - until /alfred-code:update runs here the house skills the rules name are not installed and no seat is linked: run /alfred-code:update now`);
    // The seats' loss names the update once: its own line ends in the instruction, so the stale-copy line leaves its own off.
    else if (older) parts.push(`this project's library copies are from ${lib.version}, the stack is ${stack}${seatsGone ? '' : updateAdvice(project)}`);
    if (seatsGone) parts.push(SEATS_GONE);
    if (shadowed.length) parts.push(`an account skill overrides this project's own copy of the same name (Claude Code runs personal over project): ${shadowed.join(', ')} - remove the account copy once every project has updated`);
    return `alfred-code: ${parts.join('; ')}.`;
}

try { main(); } catch { /* fail open: a session never breaks on this line */ }
