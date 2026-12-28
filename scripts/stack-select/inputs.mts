// The flags of one `stack-select.js` call and the files they name.
import path from 'node:path';
import { applyConditions } from '../recs-conditions/apply.mts';
import { MANAGED_FILE_FLAG, PROJECT_FLAG, SESSION_ENV_PROJECT } from '../recs-conditions/constants.mts';
import { enabledKeysFor } from '../recs-conditions/effects.mts';
import type { LeftOut } from '../recs-conditions/types.mts';
import { IGNORED_IN_FLAG } from '../redundant-ignored/constants.mts';
import { readIgnoresOf } from '../redundant-ignored/effects.mts';
import { EXIT } from './constants.mts';
import { readText, snapshotRecs } from './effects.mts';
import { normalizeInventory } from './selection.mts';
import type { Recs } from './types.mts';

/** A call that cannot go on: the line for stderr and the exit code. */
export class Stop extends Error
{
    readonly code: number;
    constructor(line: string, code: number) { super(line); this.code = code; }
}

/** The stop of a call whose words are wrong. */
export const usage = (text: string): Stop => new Stop(`stack-select: ${text}`, EXIT.usage);

/** Why a read failed, as the lines name it: the error's code, else its message. */
const whyOf = (err: unknown): string => (err as NodeJS.ErrnoException).code || (err as Error).message;

/** A file that must be readable: its text, or the call stops with `cannot read <what>`. */
export function requiredText(what: string, file: string, code: number = EXIT.failed): string
{
    try { return readText(file); }
    catch (err) { throw new Stop(`stack-select: cannot read ${what}: ${whyOf(err)}`, code); }
}

/** requiredText, parsed. */
export function requiredJson(what: string, file: string)
{
    const text = requiredText(what, file);
    try { return JSON.parse(text); }
    catch (err) { throw new Stop(`stack-select: cannot read ${what}: ${whyOf(err)}`, EXIT.failed); }
}

export class Inputs
{
    readonly argv: string[];
    /** What the last read of the recommendations left out. */
    private lastLeftOut: LeftOut[] = [];
    constructor(argv: string[]) { this.argv = argv; }

    arg(name: string): string | null | undefined { const i = this.argv.indexOf(name); return i >= 0 ? this.argv[i + 1] : null; }
    has(name: string): boolean { return this.argv.includes(name); }

    /** The JSON a flag names, null without one; `--installed` as bare names. A file that cannot be read stops the call. */
    json(flag: string)
    {
        const file = this.arg(flag);
        if (!file) return null;
        const json = requiredJson(`${flag} ${file}`, file);
        return flag === '--installed' ? normalizeInventory(json) : json;
    }

    // Advisory inputs (--found evidence labels, --dropped orphan offers) degrade to a loud
    // stderr warning instead of killing the run: the guided walk must still get its table
    // when the evidence scan was skipped/failed or no drop has happened yet - a dead table
    // render is what makes the model improvise the prose summary the walks ban.
    advisory(flag: string)
    {
        const file = this.arg(flag);
        if (!file) return null;
        try { const json = JSON.parse(readText(file)); return flag === '--dropped' ? normalizeInventory(json) : json; }
        catch (err) { console.error(`stack-select: warning - cannot read ${flag} ${file} (${whyOf(err)}); continuing without it`); return null; }
    }

    /** The evidence scan's per-layer map: the file's `found`, or the file itself. */
    found() { const file = this.advisory('--found'); return file ? (file.found || file) : null; }

    // --stacks names are recommendation keys. An unknown one - a typo, or a display name such as
    // 'angular' for 'web-angular' - would silently seed nothing and flag nothing (measured), so it is
    // named on stderr; the run continues and the table stays paste-clean.
    stacks(recs: Recs | null | undefined): string[]
    {
        const stacks = (this.arg('--stacks') || '').split(',').map((s) => s.trim()).filter(Boolean);
        const known = new Set(Object.keys((recs && recs.stacks) || {}));
        for (const s of stacks)
            if (recs && !known.has(s)) console.error(`stack-select: unknown-stack '${s}' - not a stack key in recommendations.json (${[...known].sort().join(', ')}); it seeds and flags nothing`);
        return stacks;
    }

    // The recommendations with the data's conditions applied (recs-conditions): a plugin left out where another is enabled
    // is no longer in `always.plugins`, so the table, the reconcile and the closures all read the one answer.
    recs()
    {
        const recs = this.json('--recs');
        if (!recs || typeof recs !== 'object') return recs;
        const applied = applyConditions(recs, this.enabledKeys());
        this.lastLeftOut = applied.leftOut;
        return applied.recs;
    }

    /** What the conditions left out of the recommendations `recs()` gave; with none given (configure's DELTA table), of the snapshot's own. */
    leftOut(recs: unknown): LeftOut[]
    {
        if (recs) return this.lastLeftOut;
        try { return applyConditions(snapshotRecs(), this.enabledKeys()).leftOut; }
        catch { return []; }
    }

    // The project whose settings decide is the child named by --ignored-in (the workspace fit checks run from the root),
    // else --project, else CLAUDE_PROJECT_DIR, else the cwd.
    private enabledKeys()
    {
        return enabledKeysFor(this.project(), process.env, undefined, this.arg(MANAGED_FILE_FLAG) || undefined);
    }

    private project(): string
    {
        const child = this.arg(IGNORED_IN_FLAG);
        return child ? path.resolve(child) : this.arg(PROJECT_FLAG) || process.env[SESSION_ENV_PROJECT] || process.cwd();
    }

    /** The rules this project's workspace record ignores; an unreadable record ignores none. */
    ignoredRules(): string[]
    {
        return readIgnoresOf(this.project()).filter((row) => row.category === 'rule').map((row) => row.name);
    }
}
