// The one file of the context gate that touches the outside world (scripts/context-gate/): it applies the project's
// variables, finds the session's transcript by its id, reads the tails the engine parses and prints the line.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { TRANSCRIPT_EXT, USAGE_TAIL, VALIDATE, WIDE_TAIL } from './constants.mts';
import { SESSION_ENV } from '../install/run-session-constants.mts';
import { contextSum, validSessionId } from './measure.mts';
import type { GateFacts, Walk } from './types.mts';

const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', '..', 'stack', 'hooks');
const WALK_ANSWERS = path.join(import.meta.dirname, '..', 'walk-answers');
type Layout = typeof import('../../stack/hooks/layout.mts');
type Fresh = typeof import('../../stack/hooks/fresh-session.mts');
type Env = Record<string, string | undefined>;
type Answers = typeof import('../walk-answers/store.mts');

// The last `tail` bytes of a file as text, and whether the file holds more before them.
function readTail(file: string, tail: number): { text: string, more: boolean }
{
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - tail);
    const buf = Buffer.alloc(size - start);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, start); }
    finally { fs.closeSync(fd); }
    return { text: buf.toString('utf8'), more: start > 0 };
}

// The transcript `<sid>.jsonl`: first in the folder the memory layout would name for this project, then in every
// folder under `<config dir>/projects/` - found by the session id, never by encoding the path.
function findTranscript(sid: string, cwd: string, env: Env, layout: Layout): string | null
{
    const projects = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
    const name = `${sid}${TRANSCRIPT_EXT}`;
    const named = layout.defaultMemoryDirs(cwd, { env })[0];
    const folders = named === undefined ? [] : [path.dirname(named)];
    try { folders.push(...fs.readdirSync(projects).map((entry) => path.join(projects, entry))); }
    catch { /* no projects folder: the guess alone */ }
    return folders.map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file)) ?? null;
}

// The last reply's usage: the short tail first, the wide one when it holds none.
function lastUsage(file: string, fresh: Fresh): ReturnType<Fresh['usageFromTail']>
{
    const short = readTail(file, USAGE_TAIL);
    const usage = fresh.usageFromTail(short.text);
    return usage || !short.more ? usage : fresh.usageFromTail(readTail(file, WIDE_TAIL).text);
}

// Whether the session's id is on the walk-answers 'Run here' list. A store that cannot be read, or a module that cannot be
// loaded (it is loaded here, like the hook modules, so the gate's one-line fallback holds), reads as no.
function ranHereOf(sid: string | null, root: string, env: Env): boolean
{
    if (sid === null) return false;
    try { return (require(path.join(WALK_ANSWERS, 'store.mts')) as Answers).readAnswers(root, env).runHere.includes(sid); }
    catch { return false; }
}

// Everything the line depends on. The variables are applied before the engine loads, since it reads its tier,
// `ALFRED_CODE_AUTO_COMPACT` and the triggers from `process.env` at load.
export function gather(walk: Walk, env: Env, cwd: string): GateFacts
{
    const layout = require(path.join(HOOKS, 'layout.mts')) as Layout;
    const projectRoot = env.CLAUDE_PROJECT_DIR || layout.projectRootOf(cwd).checkout;
    layout.applyVariables(projectRoot);
    const fresh = require(path.join(HOOKS, 'fresh-session.mts')) as Fresh;
    const sid = validSessionId(env[SESSION_ENV]);
    const ranHere = ranHereOf(sid, projectRoot, env);
    const transcript = sid === null ? null : findTranscript(sid, cwd, env, layout);
    fresh.use({ transcript_path: transcript ?? '', cwd, session_id: sid ?? '' });
    const why = fresh.ctxThresholdWhy();
    const off = fresh.COMPACT_INSTEAD || why.at === null;
    if (off || transcript === null) return { walk, off, transcript: false, sum: null, at: why.at, triggerText: '', priorWalk: false, ranHere };
    const usage = lastUsage(transcript, fresh);
    return {
        walk, off, transcript: true, at: why.at, triggerText: fresh.triggerText(why),
        sum: usage ? contextSum(usage) : null,
        priorWalk: walk === VALIDATE && fresh.priorWalkFromTail(readTail(transcript, WIDE_TAIL).text),
        ranHere,
    };
}

export function printLine(line: string): void
{
    (require(path.join(HOOKS, 'hook-prelude.mts')) as typeof import('../../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.stdout.write(`${line}\n`);
}

// The fallback line, written with no helper file: for the case where `printLine` itself cannot load its prelude.
export function printPlain(line: string): void
{
    process.stdout.write(`${line}\n`);
}
