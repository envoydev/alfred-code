// The permission-park decision: what to do with one permission prompt while a live auto-run has the user away. Pure:
// the facts carry everything the outside world holds. The order is fixed - a mode or a waiting tool steps aside, then
// the stamp, the user and the level, then an ask rule, then the allow list. Where the allow list cannot judge a call,
// or its input is missing or malformed, the call is parked, never allowed.
import path from 'node:path';
import {
    ANSWER_MODES, DEFAULT_MODE, FOLD_DEFAULT, GLOB_FIELDS, PATH_FIELDS, PATTERN_ESCAPES, READ_TOOLS, SHELL_TOOLS, STEP_ASIDE_MODES, WAITING_TOOLS, WRITE_TOOLS,
} from './permission-park-constants.mts';
import { factsOk, partsOf, readTargetOk, writeTargetOk } from './permission-park-paths.mts';
import { isObject } from './permission-park-settings.mts';
import { shellAllowed } from './permission-park-shell.mts';
import type { ParkFacts, ParkVerdict } from './permission-park-types.mts';

// Whether a search pattern stays inside the project.
function patternStays(value: unknown): boolean
{
    if (value === undefined) return true;
    if (typeof value !== 'string' || value.includes('\0')) return false;
    return !PATTERN_ESCAPES.test(value) && !partsOf(value).includes('..');
}

// A read tool: every path member is a string that passes readTargetOk (none reads as the working folder), a Glob
// pattern stays inside the project, and no call carries a 'glob' member.
function readCallOk(input: Record<string, unknown>, f: ParkFacts, fold: boolean): boolean
{
    const fields = PATH_FIELDS.filter((k) => input[k] !== undefined);
    if (!GLOB_FIELDS.every((k) => patternStays(input[k]))) return false;
    // A 'glob' member picks the files a search reads, dot names included: it is never judged. A Grep itself parks before this (allowed).
    if (input.glob !== undefined) return false;
    if (!fields.length) return readTargetOk(path.resolve(f.cwd), f, fold);
    return fields.every((k) => typeof input[k] === 'string' && input[k] !== '' && readTargetOk(path.resolve(f.cwd, input[k] as string), f, fold));
}

// A write tool: exactly one path member, a string that passes writeTargetOk.
function writeCallOk(input: Record<string, unknown>, f: ParkFacts, fold: boolean): boolean
{
    const fields = PATH_FIELDS.filter((k) => input[k] !== undefined);
    const target = fields.length === 1 ? input[fields[0] as string] : undefined;
    return typeof target === 'string' && target !== '' && writeTargetOk(path.resolve(f.cwd, target), f, fold);
}

function allowed(f: ParkFacts, fold: boolean): boolean
{
    if (!isObject(f.input) || typeof f.cwd !== 'string' || !path.isAbsolute(f.cwd) || !factsOk(f)) return false;
    // Claude Code runs a Grep in the project with no prompt, so the hook seldom sees one; one that reaches it may search an unignored dotenv.
    if (f.tool === 'Grep') return false;
    if (READ_TOOLS.includes(f.tool)) return readCallOk(f.input, f, fold);
    if (WRITE_TOOLS.includes(f.tool)) return writeCallOk(f.input, f, fold);
    if (SHELL_TOOLS.includes(f.tool)) return typeof f.input.command === 'string' && shellAllowed(f.input.command, f, fold);
    return false;
}

// The verdict for one prompt. A fault in the gates gives `none` (the prompt shows as today); a fault past them parks.
export function decide(f: ParkFacts, fold: boolean = FOLD_DEFAULT): ParkVerdict
{
    try
    {
        const mode = f.mode === null || f.mode === undefined ? DEFAULT_MODE : f.mode;
        if (typeof mode !== 'string' || STEP_ASIDE_MODES.includes(mode) || !ANSWER_MODES.includes(mode)) return 'none';
        if (typeof f.tool !== 'string' || !f.tool || WAITING_TOOLS.includes(f.tool)) return 'none';
        if (!f.autoRun || !f.away || f.level === 'high' || f.walk) return 'none';
    }
    catch { return 'none'; }
    try
    {
        if (f.askRule) return 'park';
        return allowed(f, fold) ? 'allow' : 'park';
    }
    catch { return 'park'; }
}
