// workspace-include: the one file of the feature that touches the outside world - the workspace record, the stamp and the
// output. It gathers what the pure rules in select.mts and keep.mts need, and writes what they decide.

import { createRequire } from 'node:module';
import path from 'node:path';
import * as wsModule from '../install/workspace.mts';
import * as stampModule from '../install/stamp-command.mts';
import * as recordFileModule from '../../stack/hooks/workspace-file.mts';
import * as select from './select.mts';
import * as keep from './keep.mts';
import { FLAG, EXIT, READ, WRITE_WHY, ERROR_PREFIX, LINE, TOP_RELS, MIN_BELOW_DEPTH } from './constants.mts';

const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;
type Log = (line: string) => void;
interface RecordView
{
    children: string[];
    includedChildren: string[];
    includeAsked: string[];
    keptFor: Record<string, string[]>;
    ignores: Array<{ category: string; name: string }>;
}
interface WorkspaceRead { state: string; file: string; view: RecordView }
type WorkspaceWrite = { ok: true; why?: undefined; view: RecordView } | { ok: false; why: string; view: RecordView };
interface SubtreeRow extends select.SubtreeRow { root: string; depth: number }
// The members of the JavaScript modules this file uses, as their callers here pass and read them (the modules' own
// inferred types are narrower than that: a default parameter of `[]` reads as `never[]`).
interface WorkspaceApi
{
    workspaceOn: (options: { env: Env; projectRoot: string }) => boolean;
    readWorkspace: (projectRoot: string, options: { env: Env }) => WorkspaceRead;
    roleOf: (projectRoot: string, options: { env: Env; log: Log }) => { kind: string };
    subtree: (projectRoot: string, options: { env: Env; log?: Log }) => SubtreeRow[];
    sayGarbage: (file: string | null, from: string, log: Log) => void;
    writeWorkspace: (projectRoot: string, mutate: (record: select.IncludeRecord & { keptFor: Record<string, string[]> }) => void, options: { env: Env; log: Log }) => WorkspaceWrite;
}
interface StampApi
{
    stampFiles: (at: { projectRoot: string }) => { read: string | null };
    readOwnPicks: (file: string) => string[] | null;
}
interface RecordFileApi
{
    low: (text: string) => string;
    isIgnoreEntry: (...words: string[]) => boolean;
}
const ws = wsModule as unknown as WorkspaceApi;
const stamp = stampModule as unknown as StampApi;
const recordFile = recordFileModule as unknown as RecordFileApi;

interface Options { env: Env; log?: Log }
interface IncludeRead { state: string; rows: select.ChildState[]; below: string[]; file: string | null }
interface IncludeWrite { ok: boolean; code: number; why?: string; rows: select.ChildState[] }
interface KeepWrite { ok: boolean; code: number; why?: string | undefined; kept: string[]; ignoring: string[] }
interface Outcome { code: number; line?: string }

const quiet: Log = () => {};
// A kept key is compared with a child the way the hook's `keptLinesFor` does: case folded where the disk folds it.
const low = (text: string): string => recordFile.low(text);
const childRoot = (root: string, rel: string): string => path.join(root, ...rel.split('/'));
const writeCode = (why: string): number => (why === WRITE_WHY.locked ? EXIT.locked : EXIT.failed);
const ignoreLinesOf = (root: string, rel: string, env: Env): string[] => ws.readWorkspace(childRoot(root, rel), { env }).view.ignores.map((entry) => `${entry.category} ${entry.name}`);
const ignoresOf = (root: string, rels: string[], env: Env): Record<string, string[]> => Object.fromEntries(rels.map((rel) => [rel, ignoreLinesOf(root, rel, env)]));
const ownPicksOf = (root: string): string[] => { const file = stamp.stampFiles({ projectRoot: root }).read; return (file && stamp.readOwnPicks(file)) || []; };

// The root's joined children with their states, and each project below them: { state, rows, below, file }.
export function readInclude(root: string, { env, log = quiet }: Options): IncludeRead
{
    const none = (state: string, file: string | null = null): IncludeRead => ({ state, rows: [], below: [], file });
    if (!ws.workspaceOn({ env, projectRoot: root })) return none(READ.off);
    const read = ws.readWorkspace(root, { env });
    if (read.state === 'garbage') return none(READ.garbage, read.file);
    if (!read.view.children.length) return none(ws.roleOf(root, { env, log: quiet }).kind === 'root' ? READ.noChildren : READ.notRoot, read.file);
    const rows = ws.subtree(root, { env, log });
    const below = rows.filter((row) => row.depth >= MIN_BELOW_DEPTH && row.state === 'ok').map((row) => row.rel);
    return { state: READ.ok, rows: select.liveStates(select.childStates(read.view), rows, low), below, file: read.file };
}

// The answer merged into the record under its lock: { ok, code, why, rows }. A usage fault is code 2 with its text in `why`.
export function writeInclude(root: string, answer: select.Answer, { env, log = quiet }: Options): IncludeWrite
{
    const read = ws.readWorkspace(root, { env });
    if (read.state === 'garbage') { ws.sayGarbage(read.file, root, log); return { ok: false, code: EXIT.failed, why: WRITE_WHY.garbage, rows: [] }; }
    const faulty = select.answerError(answer, read.view.children);
    if (faulty) return { ok: false, code: EXIT.usage, why: faulty, rows: [] };
    const childIgnores = ignoresOf(root, Object.keys(read.view.keptFor), env);
    const rootLines = ownPicksOf(root);
    const written = ws.writeWorkspace(root, (record) =>
    {
        select.applyAnswer(record, answer, low);
        record.keptFor = keep.pruneKept(record.keptFor, childIgnores, rootLines);
    }, { env, log });
    if (!written.ok) return { ok: false, code: writeCode(written.why), why: written.why, rows: [] };
    return { ok: true, code: EXIT.ok, rows: select.liveStates(select.childStates(written.view), ws.subtree(root, { env, log: quiet }), low) };
}

// `line` kept for each set-aside child that does not ignore it: { ok, code, why, kept, ignoring }.
export function writeKeep(root: string, line: string, { env, log = quiet }: Options): KeepWrite
{
    const failed = (code: number, why: string | undefined, ignoring: string[] = []): KeepWrite => ({ ok: false, code, why, kept: [], ignoring });
    const read = ws.readWorkspace(root, { env });
    if (read.state === 'garbage') { ws.sayGarbage(read.file, root, log); return failed(EXIT.failed, WRITE_WHY.garbage); }
    const isEntry = (text: string): boolean => recordFile.isIgnoreEntry(...text.split(' '));
    const targets = keep.keepTargets(read.view, line, ignoresOf(root, select.setAsideRels(read.view), env), isEntry);
    if (targets.error) return failed(EXIT.usage, targets.error);
    if (!targets.kept.length) return { ok: true, code: EXIT.ok, kept: [], ignoring: targets.ignoring };
    const written = ws.writeWorkspace(root, (record) => { for (const rel of targets.kept) keep.addKept(record, rel, line, low); }, { env, log });
    if (!written.ok) return failed(writeCode(written.why), written.why, targets.ignoring);
    return { ok: true, code: EXIT.ok, kept: targets.kept, ignoring: targets.ignoring };
}

// The `subtree()` rows a parent's record sets aside, with each parent's record read once.
export function readAside(top: string, rows: SubtreeRow[], { env }: { env: Env }): Set<string>
{
    const rootByRel = new Map(rows.map((row) => [row.rel, row.root]));
    const views: Record<string, select.ChildView> = Object.create(null);
    for (const parentRel of new Set(rows.map((row) => row.parentRel).filter((rel) => rel !== null && rel !== undefined)))
    {
        const dir = rootByRel.get(parentRel) || (TOP_RELS.includes(parentRel) ? top : childRoot(top, parentRel));
        views[parentRel] = ws.readWorkspace(dir, { env }).view;
    }
    return select.asideRows(rows, views);
}

// What `plan` and `cascade` skip: { skipped, heads, without } - the rels they run nothing in, the ones `plan` names, and a filter
// that takes a rel list (a disk walk's, say) less the skipped ones.
export function readSkipped(top: string, rows: SubtreeRow[], { env }: { env: Env })
{
    const skipped = select.skippedRows(rows, readAside(top, rows, { env }));
    return { skipped, heads: select.asideHeads(rows, skipped), without: (rels: string[]) => select.withoutSkipped(rels, skipped, low) };
}

const usage = (text: string | null | undefined): Outcome => ({ code: EXIT.usage, line: `${ERROR_PREFIX}${text}` });
const writeFailure = (result: { code: number; why?: string | undefined }): Outcome => (result.why === WRITE_WHY.garbage ? { code: result.code }
    : { code: result.code, line: `${ERROR_PREFIX}this project's workspace file could not be written (${result.why})` });

function runRead(read: IncludeRead, { env, out }: { env: Env; out: Log }): Outcome
{
    if (read.state === READ.notRoot) out(LINE.notRoot);
    else if (read.state === READ.noChildren) out(LINE.noChildren);
    else
    {
        for (const line of select.lines(read.rows, read.below)) out(line);
        // init-plan.js loads the installer's whole tree, so it is read only here, after every record this run needs.
        const { isUnattended } = require('../init-plan-command.mts') as typeof import('../init-plan-command.mts');
        if (isUnattended(env)) out(LINE.unattended);
    }
    return { code: EXIT.ok };
}

// The verb: `values` maps each flag the command line named to its value. Returns { code, line } - a line is an error to print last.
export function runInclude({ root, values }: { root: string; values: Record<string, string | undefined> }, { env, out }: { env: Env; out: Log }): Outcome
{
    const faulty = select.flagError(values);
    if (faulty) return usage(faulty);
    const read = readInclude(root, { env, log: out });
    if (read.state === READ.off) { out(LINE.off); return { code: EXIT.ok }; }
    if (read.state === READ.garbage) { ws.sayGarbage(read.file, root, out); return { code: EXIT.failed }; }
    if (Object.hasOwn(values, FLAG.keep))
    {
        const keptLine = values[FLAG.keep] as string;
        const kept = writeKeep(root, keptLine, { env, log: out });
        if (kept.code === EXIT.usage) return usage(kept.why);
        if (!kept.ok) return writeFailure(kept);
        for (const line of keep.keepLines(keptLine, kept.kept, kept.ignoring)) out(line);
        if (!kept.kept.length && !kept.ignoring.length) out(LINE.noneAside);
        return { code: EXIT.ok };
    }
    if (Object.hasOwn(values, FLAG.include) || Object.hasOwn(values, FLAG.setAside))
    {
        const saved = writeInclude(root, { include: select.csvOf(values[FLAG.include]), setAside: select.csvOf(values[FLAG.setAside]) }, { env, log: out });
        if (saved.code === EXIT.usage) return usage(saved.why);
        if (!saved.ok) return writeFailure(saved);
        for (const line of select.lines(saved.rows, [], true)) out(line);
        return { code: EXIT.ok };
    }
    return runRead(read, { env, out });
}
