// DOCS MEMORY - the installer half of `ALFRED_CODE_MEMORY=docs` (memory P3). Claude Code's own memory moves into
// `<docs-path>/memory/`, versioned with the docs: this module writes a ledgered `autoMemoryDirectory` - this machine's
// absolute path to the MAIN checkout's folder - into the project's .claude/settings.local.json (never the committed
// settings.json), re-points it after a move, and takes it back on a switch, a refusal or a commit of that file (D11).
//
// The rule, the place and the file list live once in stack/hooks/layout.mts (docsMemoryDir, docsMemoryRefusal,
// docsMemoryShare, memoryFiles), so the installer, tools.js and the session start never disagree. Two calls from
// runLayers: `gate` before the settings pass (a refused `--memory docs` is unset there, so ALFRED_CODE_MEMORY keeps its
// value), and `step` once the docs root and its versioning are final. The row reaches the stamp through
// `ctx.memoryDirRow` (ledgerOf): the generic carry drops a local-scope row whenever writeSettings returns rows for that
// file, so the carry alone would lose it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as variables from './variables.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import { shown, memoryEnv, copyStep, attributesStep } from './memory-dir-steps.mts';
import type { MemoryCtx, Env } from './memory-dir-steps.mts';
export { shown, copyStep, ATTRIBUTES_TEXT, attributesStep, staleTracked, staleLocalStep } from './memory-dir-steps.mts';
export type { MemoryCtx } from './memory-dir-steps.mts';

type SettingsData = Record<string, unknown>;
type LocalFile = { state: 'absent' | 'garbage'; data: null; text?: undefined } | { state: 'ok'; data: SettingsData; text: string }
interface Refusal { why: string; text: string }
interface Share { member: string; dir: string }

type RowCtx = Pick<MemoryCtx, 'configDir' | 'projectRoot'>;

interface RowDecision { skip?: true; unread?: string; mode?: string; share?: Share | null; refusal?: Refusal }
type WarnUnignored = (ctx: MemoryCtx, file: string) => void;

const LOCAL = 'settings.local.json';
const KEY = 'autoMemoryDirectory';

// The row names the folder by its place under the main checkout, so a stamp committed with .claude/ vouches for the same
// row on every teammate's machine (layout.mts memoryRowHash, P3 review finding 1).
export const rowHash = (value: string, root: string): string => layout.memoryRowHash(value, layout.mainCounterpart(path.resolve(root)) || root);
const priorRow = (ctx: MemoryCtx): string | undefined => ((((ctx.ledger || {}).settings || {})[LOCAL]) || {})[KEY];
// The value the stack wrote: the prior stamp's row, at its hash.
const oursIn = (ctx: MemoryCtx) => (value: unknown): boolean => priorRow(ctx) !== undefined && layout.memoryRowMatches(value, priorRow(ctx));
const modeOf = (ctx: RowCtx): string => layout.variablesOf(ctx.projectRoot, { env: { CLAUDE_CONFIG_DIR: ctx.configDir } }).values.ALFRED_CODE_MEMORY || 'default';

// An `autoMemoryDirectory` value as Claude Code reads it: absolute, or `~/` under home; anything else is no folder.
function valueDir(value: unknown, home = os.homedir()): string | null
{
    if (typeof value !== 'string' || !value.trim()) return null;
    const v = value.trim();
    return /^~[\\/]/.test(v) ? path.join(home, v.slice(2)) : path.isAbsolute(v) ? path.resolve(v) : null;
}
const showValue = (value: unknown, root: string): string => { const dir = valueDir(value); return dir ? shown(dir, root) : String(value); };

const isRecord = (value: unknown): value is SettingsData => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
// The local file: { state: 'absent' | 'ok' | 'garbage', data }. An empty one is {} (settings.mts readSettings, the
// 2026-10-20 ruling); one that cannot be read keeps the last run's row, as garbage does.
function readLocal(file: string): LocalFile
{
    if (!fs.existsSync(file)) return { state: 'absent', data: null };
    let text: string;
    try { text = layout.readText(file); }
    catch { return { state: 'garbage', data: null }; }
    // layout.readText drops a UTF-8 BOM; the text handed on keeps it, so writeLocal keeps the file's shape (bug 4).
    try { if (fs.readFileSync(file).subarray(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF]))) text = String.fromCharCode(0xFEFF) + text; }
    catch { /* read once already; the shape falls back to the defaults */ }
    if (!text.trim()) return { state: 'ok', data: {}, text };
    try
    {
        const data = parseJson(text);
        return isRecord(data) ? { state: 'ok', data, text } : { state: 'garbage', data: null };
    }
    catch { return { state: 'garbage', data: null }; }
}
function writeLocal(file: string, data: unknown, text: string | null = null): void
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, stringifyLike(data, formatOf(text)));
}
// Takes the row out; a file left with nothing goes, as writeSettings says it.
function removeRow(ctx: MemoryCtx, file: string, data: SettingsData, text: string | null = null): void
{
    delete data[KEY];
    if (Object.keys(data).length) { writeLocal(file, data, text); return; }
    // R163 (burn-down 2026-11-04): a tracked file stays, as {} - its deletion would reach every teammate with the next commit.
    if (variables.tracked(file))
    {
        writeLocal(file, data, text);
        ctx.log(`  ${LOCAL} kept as {} - git tracks it, so deleting it would reach every teammate with the next commit`);
        return;
    }
    fs.rmSync(file, { force: true });
    ctx.log(`  ${LOCAL} removed - it held nothing but the stack's entries`);
}

// The managed value, read where Claude Code reads it first: the drop-ins (the last in name order wins), then the file.
function managedValue(managed: string): string | null
{
    const dropDir = path.join(path.dirname(managed), 'managed-settings.d');
    let drops: string[] = [];
    try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().reverse().map((n) => path.join(dropDir, n)); }
    catch { /* no drop-in folder */ }
    for (const file of [...drops, managed])
    {
        let data = null;
        try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
        if (data && typeof data[KEY] === 'string' && data[KEY].trim()) return data[KEY];
    }
    return null;
}
// The other files a written row meets (spec, 'The user's own values'): a value in .claude/settings.json or the account's
// settings.json is outranked by the local row, said once; a managed one outranks the row, said with `!!`.
export function outrankLines(root: string, { wanted, env = process.env, managed = layout.managedSettingsFile(process.platform, env), home = os.homedir() }: { wanted: string; env?: Env; managed?: string; home?: string }): string[]
{
    const want = `${shown(wanted, root, home)}/`;
    const held = managedValue(managed);
    const heldDir = held && valueDir(held, home);
    if (heldDir && layout.dirKey(heldDir) !== layout.dirKey(wanted))
        return [`!! memory: a managed autoMemoryDirectory outranks .claude/settings.local.json here - Claude's own memory stays at ${shown(heldDir, root, home)}, not ${want}`];
    const lines: string[] = [];
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
    for (const file of [path.join(root, '.claude', 'settings.json'), account])
    {
        let data = null;
        try { data = JSON.parse(layout.readText(file)); } catch { continue; }
        if (!data || typeof data !== 'object' || data[KEY] === undefined) continue;
        lines.push(`${LOCAL}: autoMemoryDirectory outranks yours in ${shown(file, root, home)} - Claude's own memory goes to ${want}; yours stays`);
    }
    return lines;
}

// Before the settings pass. A `--memory docs` that cannot be written is unset, so the mode keeps its value and the
// run writes nothing of docs mode; a same-repo child already sharing its member's docs memory (OD5) keeps reading the
// mode from the member, since a value of its own would cut the share. `--memory-copy` notes the place before this run.
export function gate(ctx: MemoryCtx): void
{
    ctx.memoryFrom = null;
    ctx.memoryAsked = ctx.args.memory || null;
    ctx.memoryRefused = false;
    const env = memoryEnv(ctx);
    if (ctx.args.memory === 'docs')
    {
        const current = modeOf(ctx);
        if (layout.docsMemoryShare(ctx.projectRoot, { env }))
        {
            ctx.args.memory = undefined;
            ctx.args.memoryCopy = false;
        }
        else
        {
            const wanted = layout.docsMemoryDir(ctx.projectRoot, { env });
            const refusal = layout.docsMemoryRefusal(ctx.projectRoot, { wanted, tracked: variables.tracked, ours: oursIn(ctx) });
            if (refusal)
            {
                ctx.log(`  !! memory: docs not written - ${refusal.text}; ALFRED_CODE_MEMORY stays '${current}'`);
                ctx.args.memory = undefined;
                ctx.args.memoryCopy = false;
                ctx.memoryRefused = true;
            }
        }
    }
    if (ctx.args.memoryCopy) ctx.memoryFrom = layout.memoryDirsOf(ctx.projectRoot, { env });
}

// The row for the mode the run left, by the plan's table. Sets ctx.memoryDirRow - the hash to record, or null - on every
// path; a pending hand-set docs root and a file that cannot be read keep the last run's row.
// Returns what it decided: { skip } before anything was read, else { mode, share, refusal }.
function rowStep(ctx: MemoryCtx, { warnUnignoredLocal = () => {} }: { warnUnignoredLocal?: WarnUnignored } = {}): RowDecision
{
    const prior = priorRow(ctx);
    ctx.memoryDirRow = prior === undefined ? null : prior;
    if (ctx.docsRootPending) return { skip: true };
    const root = ctx.projectRoot;
    // An unread variables file hides the mode unless settings.local.json gives it: the row, and the attributes, stay as they are.
    if (ctx.heldUnread && layout.variablesOf(root, { env: { CLAUDE_CONFIG_DIR: ctx.configDir } }).from.ALFRED_CODE_MEMORY !== 'settings.local.json')
        return { skip: true, unread: ctx.heldUnread.name };
    const env = memoryEnv(ctx);
    const file = path.join(ctx.claudeDir, LOCAL);
    const read = readLocal(file);
    const ours = oursIn(ctx);
    const has = read.state === 'ok' && Object.hasOwn(read.data, KEY);
    const isOurs = has && ours(read.data[KEY]);
    const mode = modeOf(ctx);
    const say = (line: string): void => ctx.log(`  ${line}`);

    const share = mode === 'docs' ? layout.docsMemoryShare(root, { env }) : null;
    if (share)
    {
        if (isOurs) removeRow(ctx, file, read.data, read.text);
        ctx.memoryDirRow = null;
        if (ctx.memoryAsked || isOurs) say(`memory: docs - shares ${share.member}'s docs memory (${shown(share.dir, root)}/), so nothing is written here`);
        return { mode, share };
    }
    if (mode !== 'docs')
    {
        if (read.state === 'garbage') return { mode };
        if (isOurs)
        {
            say(`${LOCAL}: autoMemoryDirectory removed - ALFRED_CODE_MEMORY is no longer docs, so Claude's own memory is back at its default place`);
            removeRow(ctx, file, read.data, read.text);
        }
        else if (has && prior !== undefined) say(`${LOCAL}: autoMemoryDirectory kept - changed since the stack wrote it, so it is yours`);
        ctx.memoryDirRow = null;
        return { mode };
    }

    const wanted = layout.docsMemoryDir(root, { env });
    const refusal = layout.docsMemoryRefusal(root, { wanted, tracked: variables.tracked, ours });
    if (refusal)
    {
        if (isOurs)
        {
            say(`${LOCAL}: autoMemoryDirectory removed - ${refusal.text}`);
            removeRow(ctx, file, read.data, read.text);
            ctx.memoryDirRow = null;
            return { mode, refusal };
        }
        if (read.state !== 'garbage') ctx.memoryDirRow = null;
        if (!ctx.memoryRefused) say(`!! memory: ALFRED_CODE_MEMORY is docs, but ${refusal.text} - nothing written; Claude's own memory stays at its default place`);
        return { mode, refusal };
    }
    const want = `${shown(wanted, root)}/`;
    if (!has)
    {
        const data = read.state === 'ok' ? read.data : {};
        data[KEY] = wanted;
        writeLocal(file, data, read.state === 'ok' ? read.text : null);
        ctx.memoryDirRow = rowHash(wanted, root);
        say(`${LOCAL}: autoMemoryDirectory written - ${want} (ALFRED_CODE_MEMORY is docs; Claude's own memory lives with the docs from the next session)`);
        for (const line of outrankLines(root, { wanted, env })) say(line);
        if (read.state === 'absent') warnUnignoredLocal(ctx, file);
        return { mode };
    }
    const dir = valueDir(read.data[KEY]);
    if (isOurs)
    {
        if (dir && layout.dirKey(dir) === layout.dirKey(wanted)) return { mode };
        const old = showValue(read.data[KEY], root);
        read.data[KEY] = wanted;
        writeLocal(file, read.data, read.text);
        ctx.memoryDirRow = rowHash(wanted, root);
        say(`${LOCAL}: autoMemoryDirectory re-pointed - ${old} -> ${want} (the folder moved)`);
        for (const line of outrankLines(root, { wanted, env })) say(line);
        return { mode };
    }
    // The user's own value naming the wanted folder (D3): docs mode is on, and the value stays theirs.
    ctx.memoryDirRow = null;
    if (ctx.memoryAsked) say(`${LOCAL}: autoMemoryDirectory already names ${want} - yours, kept and not recorded`);
    return { mode };
}

// After ignoreStep: the row, then the copy and the attributes file, each failing alone.
export function step(ctx: MemoryCtx, docsPath: string, { warnUnignoredLocal = () => {} }: { warnUnignoredLocal?: WarnUnignored } = {}): void
{
    const done = rowStep(ctx, { warnUnignoredLocal });
    const say = (line: string): void => ctx.log(`  ${line}`);
    // R162 (burn-down 2026-11-04): a copy asked for on a skipped run was dropped without a word.
    if (done.skip)
    {
        if (ctx.memoryFrom) say(done.unread ? `memory: copy not made - ${done.unread} cannot be read; once it is fixed, an update with --memory-copy makes the copy` : ctx.docsRootPending
            ? 'memory: copy not made - the docs root waits on /alfred-code:update\'s ask; an update with --memory-copy after it makes the copy'
            : 'memory: copy not made - the data root is not valid; once it is fixed, an update with --memory-copy makes the copy');
        return;
    }
    try { copyStep(ctx, done.mode); }
    catch (err) { say(`!! memory: copy stopped - ${(err as Error).message}; the old files stay where they are`); }
    // A sharing child's folder is its member's, and a refused one is left as it is until the cause is fixed.
    if (done.share || done.refusal) return;
    const dir = layout.docsMemoryDir(ctx.projectRoot, { env: memoryEnv(ctx) });
    const docs = done.mode === 'docs';
    if (ctx.heldUnread && !ctx.docsVersioningMode) return;
    try
    {
        attributesStep({
            dir, want: docs && ctx.docsVersioningMode !== 'local', log: say, rel: shown(dir, ctx.projectRoot),
            why: docs ? 'the docs are kept out of git' : 'ALFRED_CODE_MEMORY is no longer docs',
            named: Boolean(ctx.memoryAsked || ctx.args.docsVersioning),
        });
    }
    catch (err) { say(`!! memory: the docs memory's .gitattributes could not be checked (${(err as Error).message}) - re-run /alfred-code:update`); }
}
