// What the form matcher knows about one call: the run dir, the project dir, the script shapes and the marker path - and the
// tests every form shares to place a word against them. Pure.
import { SHELL, SESSION_FILE, REPO_DIR, ARG, ACCOUNT } from './constants.mts';
import { compileTemplate, type CompiledTemplate, type Word } from './values.mts';
import { canon, resolveWord, isUnder, isStrictlyUnder, sepOf, fold, segmentsBelow } from './paths.mts';

// The table's `scripts` object as a Map keyed in lower case: script -> mode -> { sequences, flags }, where `sequences` are the
// positional templates of each call the bodies write and `flags` maps a flag to { values, bare } (`bare`: it may stand
// alone). A malformed entry is left out, which only narrows what passes. Anything else is empty.
const compiled = (templates: unknown): CompiledTemplate[] => (Array.isArray(templates) ? templates.map(compileTemplate).filter((template): template is CompiledTemplate => template !== null) : []);

export interface FlagTemplates
{
    values: CompiledTemplate[];
    bare: boolean;
}
export interface ModeShape
{
    sequences: CompiledTemplate[][];
    flags: Map<string, FlagTemplates>;
    required: string[];
}
export interface GateContext
{
    runDir: string;
    cwd: string;
    scripts?: unknown;
    platform?: string;
    accountDir?: unknown;
    accountDirReal?: unknown;
    markerPath?: string | null;
    pluginRoot?: string;
}
export interface GateState
{
    win: boolean;
    runDir: string;
    repoDir: string;
    cwd: string;
    roots: string[];
    scripts: Map<string, Map<string, ModeShape>>;
    foldAccount: boolean;
    accountDirs: string[];
    marker: string | null;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function flagsOf(flags: unknown): Map<string, FlagTemplates>
{
    const out = new Map<string, FlagTemplates>();
    if (!isPlainObject(flags)) return out;
    for (const [name, entries] of Object.entries(flags))
    {
        if (!Array.isArray(entries)) continue;
        out.set(name, { values: compiled(entries.filter((entry) => entry !== true)), bare: entries.includes(true) });
    }
    return out;
}

function modeOf(shape: unknown): ModeShape | null
{
    if (!shape || typeof shape !== 'object') return null;
    const { positionals, required: requiredFlags, flags } = shape as Record<string, unknown>;
    if (!Array.isArray(positionals)) return null;
    const sequences = positionals.filter(Array.isArray).map((sequence: unknown[]) => sequence.map(compileTemplate)).filter((sequence): sequence is CompiledTemplate[] => !sequence.includes(null));
    const required = Array.isArray(requiredFlags) ? requiredFlags.filter((flag): flag is string => typeof flag === 'string') : [];
    return { sequences, flags: flagsOf(flags), required };
}

function shapesOf(scripts: unknown): Map<string, Map<string, ModeShape>>
{
    const shapes = new Map<string, Map<string, ModeShape>>();
    if (!isPlainObject(scripts)) return shapes;
    for (const [name, modes] of Object.entries(scripts))
    {
        if (!isPlainObject(modes)) continue;
        const byMode = new Map<string, ModeShape>();
        for (const [mode, shape] of Object.entries(modes))
        {
            const read = modeOf(shape);
            if (read) byMode.set(mode, read);
        }
        shapes.set(name.toLowerCase(), byMode);
    }
    return shapes;
}

export function makeState(ctx: GateContext): GateState
{
    const win = SHELL.driveStart.test(ctx.runDir);
    const runDir = canon(ctx.runDir, win);
    const cwd = canon(ctx.cwd, win);
    return {
        win,
        runDir,
        repoDir: `${runDir}${sepOf(win)}${REPO_DIR}`,
        cwd,
        roots: [runDir, cwd],
        scripts: shapesOf(ctx.scripts),
        foldAccount: win || ACCOUNT.foldsCase.has(ctx.platform as string),
        accountDirs: [ctx.accountDir, ctx.accountDirReal].filter((dir): dir is string => typeof dir === 'string' && dir !== '').map((dir) => canon(dir, win)),
        marker: ctx.markerPath ? canon(ctx.markerPath, win) : null,
    };
}

export const resolveIn = (word: Word, base: string, state: GateState): string | null => resolveWord(word.value, base, state.win);

const isPlainBelowRunDir = (target: string, state: GateState): boolean => segmentsBelow(target, state.runDir, state.win).every((segment) => ARG.targetSegment.test(segment));

export function isTarget(word: Word, base: string, state: GateState): boolean
{
    const target = resolveIn(word, base, state);
    if (!target || !isStrictlyUnder(target, state.runDir, state.win) || isUnder(target, state.repoDir, state.win)) return false;
    const below = segmentsBelow(target, state.runDir, state.win);
    return isPlainBelowRunDir(target, state) && fold(below[below.length - 1]) !== SESSION_FILE;
}

export function isRunDirFile(word: Word, base: string, state: GateState): boolean
{
    const file = resolveIn(word, base, state);
    return Boolean(file) && isStrictlyUnder(file, state.runDir, state.win) && isPlainBelowRunDir(file as string, state);
}
