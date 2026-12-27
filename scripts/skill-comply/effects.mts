// The files and the shell behind skill-comply: the expectation files, what they are held against, and a live replay.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { expectationProblems } from './check.mts';
import { BILLED, BILLED_TIMEOUT_MS, EXPECT_DIR, EXPECT_FILE, PREP, RETIRED_STILL_READ, ROOT, SCAFFOLD_FILE, SHOWN_COMMAND, STEP_TIMEOUT_MS } from './constants.mts';
import { replayCommands } from './replay-plan.mts';
import type { Command, Expectation, LoadedExpectation, ReleaseGraph, ReplayOptions } from './types.mts';
import { list } from './values.mts';

/**
 * Loads an expectation file.
 * @param nameOrPath - A skill's name under meta/skill-comply, or the path of a .json file.
 * @returns The file with its data; a missing or malformed one throws with its path.
 */
export function loadExpectation(nameOrPath: string): LoadedExpectation
{
    const file = /\.json$/.test(nameOrPath) ? path.resolve(nameOrPath) : path.join(EXPECT_DIR, nameOrPath, EXPECT_FILE);
    if (!fs.existsSync(file)) throw new Error(`no expectation file at ${file}`);
    let data: Expectation;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { throw new Error(`${file}: not valid JSON - ${err instanceof Error ? err.message : String(err)}`); }
    return { file, dir: path.dirname(file), data };
}

/** Lists the skills that have an expectation file. */
export function listSkills(): string[]
{
    if (!fs.existsSync(EXPECT_DIR)) return [];
    return fs.readdirSync(EXPECT_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(EXPECT_DIR, d.name, EXPECT_FILE)))
        .map((d) => d.name).sort();
}

function metaOrNull(name: string): ReturnType<typeof JSON.parse>
{
    try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', name), 'utf8')); }
    catch { return null; }
}

/** Lists the problems of a loaded expectation file, read against this tree. */
export function checkExpectation({ data, dir, file }: LoadedExpectation): string[]
{
    const sources = new Map((Array.isArray(data.sources) ? data.sources : []).map((source) =>
    {
        const held = path.join(ROOT, source);
        return [source, fs.existsSync(held) ? fs.readFileSync(held, 'utf8') : null];
    }));
    const recommendations = metaOrNull('recommendations.json');
    const graph: ReleaseGraph | null = metaOrNull('stack-graph.json');
    const facts = { sources, stacks: recommendations && (recommendations.stacks ?? {}), graph, hasScaffold: fs.existsSync(path.join(dir, SCAFFOLD_FILE)) };
    return expectationProblems(data, facts, path.relative(ROOT, file));
}

/** Lists the environment keys a replay unsets: the catalog's, and the retired ones the hooks still read. */
export function stackEnvKeys(file: string = path.join(ROOT, 'meta', 'environment.json')): string[]
{
    let keys: string[] = [];
    try { keys = JSON.parse(fs.readFileSync(file, 'utf8')).env.map((r: { key: string }) => r.key); }
    catch (err) { throw new Error('skill-comply: meta/environment.json cannot be read - the replay cannot unset the stack keys', { cause: err }); }
    return [...keys, ...RETIRED_STILL_READ.filter((k) => !keys.includes(k))];
}

// What an init walk would install for the fixture: the locked always-on set, the fixture's stack
// seeds, and whatever the flow names beyond them. Grading a skill in a project WITHOUT its baseline
// rules and servers would grade a stack no user runs. The seeds are the INSTALLED release's own
// (`root` - a handed --source), so an A/B arm on another release gets that release's walk, never
// this tree's.
export function replaySelection(e: Expectation, root = ROOT): Record<string, string[]>
{
    const recs: { always?: Record<string, unknown>; stacks?: Record<string, Record<string, unknown>> } = JSON.parse(fs.readFileSync(path.join(root, 'meta', 'recommendations.json'), 'utf8'));
    const parts = [recs.always || {}, ...list(e.run.stacks).map((s) => (recs.stacks || {})[s] || {}), e.run.selection || {}];
    const out: Record<string, string[]> = {};
    for (const p of parts)
        for (const [k, v] of Object.entries(p))
            if (Array.isArray(v)) out[k] = [...new Set([...(out[k] || []), ...v])];
    return out;
}

/** Plans a replay over this tree's expectation files. */
export const replayPlan = (options: ReplayOptions): Command[] => replayCommands(options, { envKeys: stackEnvKeys, expectation: loadExpectation, selection: replaySelection });

/** Runs a plan's steps in order: a preparation step that fails ends it, a billed or grading one is recorded and passed over. */
export function runLive(cmds: Command[], { timeoutMs = BILLED_TIMEOUT_MS }: { timeoutMs?: number } = {}): void
{
    if (process.platform === 'win32') throw new Error('replay --live needs a POSIX shell');
    for (const c of cmds)
    {
        process.stderr.write(`skill-comply: ${c.kind}: ${c.cmd.slice(0, SHOWN_COMMAND)}${c.cmd.length > SHOWN_COMMAND ? ' ...' : ''}\n`);
        const r = rt.spawnCommand('bash', ['-c', c.cmd], { stdio: 'inherit', timeout: c.kind === BILLED ? timeoutMs : STEP_TIMEOUT_MS });
        const failed = r.status !== 0 || r.error;
        // A step killed by a signal has no status and no spawn error.
        const exit = r.status ?? (r.error && 'code' in r.error ? r.error.code : undefined) ?? (r.signal ? `killed by ${r.signal}` : 'unknown');
        if (failed && c.kind === PREP) throw new Error(`a preparation step failed (exit ${exit}) - nothing after it ran`);
        if (failed) process.stderr.write(`skill-comply: ${c.kind} step exited ${exit} - recorded, continuing\n`);
    }
}
