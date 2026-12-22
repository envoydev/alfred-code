// DOCS MEMORY, the copy and the checks - the memory folder's place and spelling, the `--memory-copy` step, the union-merge attributes file
// and the stale settings.local.json check. The lowest part: memory-dir.mts imports from it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as rt from './runtime.mts'; // every external command through the one Windows-safe spawn (M6)
import * as layout from '../../stack/hooks/layout.mts';

export type Env = NodeJS.ProcessEnv;

interface StaleLocal { file: string; rootFile: string; rootSets: boolean }

export interface MemoryCtx
{
    configDir: string;
    projectRoot: string;
    claudeDir: string;
    platform?: string | undefined;
    log(line: string): void;
    note(line: string): void;
    args: { memory?: string | undefined; memoryCopy?: boolean | undefined; docsVersioning?: unknown };
    ledger?: { settings?: Record<string, Record<string, string> | undefined> } | undefined;
    memoryFrom?: string[] | null | undefined;
    memoryAsked?: string | null | undefined;
    memoryRefused?: boolean | undefined;
    memoryDirRow?: string | null | undefined;
    docsRootPending?: boolean | undefined;
    docsVersioningMode?: string | undefined;
    heldUnread?: { name: string } | null | undefined;
}

type CopyCtx = Pick<MemoryCtx, 'configDir' | 'projectRoot' | 'platform' | 'memoryFrom' | 'log'>;

// The env every memoryDirsOf call here reads: the run's account, plus its own CLAUDE_CODE_PROJECT_DIR_NAME, so a renamed
// project folder names no default place (D10) rather than the default-named one.
export function memoryEnv(ctx: Pick<MemoryCtx, 'configDir'>): Env
{
    const name = String(process.env.CLAUDE_CODE_PROJECT_DIR_NAME || '').trim();
    return { CLAUDE_CONFIG_DIR: ctx.configDir, ...(name ? { CLAUDE_CODE_PROJECT_DIR_NAME: process.env.CLAUDE_CODE_PROJECT_DIR_NAME } : {}) };
}

// A path as the lines show it: project-relative, `~/`-relative, else in full.
export function shown(abs: string, root: string, home = os.homedir()): string
{
    const at = layout.realpathOrSelf(abs);
    const under = (base: string): string | null =>
    {
        const rel = path.relative(layout.realpathOrSelf(base), at);
        return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null;
    };
    const inProject = under(root);
    if (inProject !== null) return inProject;
    const inHome = under(home);
    return inHome !== null ? `~/${inHome}` : at;
}

// R5: copies every top-level `.md` of `from` into `to`, never over a file already there; sub-folders stay behind.
// `show` spells a folder for the line. Returns { copied, skipped }.
function copyMemory({ from, to, log = () => {}, show = (dir) => dir }: { from: string; to: string; log?: (line: string) => void; show?: (dir: string) => string }): { copied: number; skipped: number }
{
    fs.mkdirSync(to, { recursive: true });
    let copied = 0;
    let skipped = 0;
    for (const name of layout.memoryFiles(from))
    {
        try { fs.copyFileSync(path.join(from, name), path.join(to, name), fs.constants.COPYFILE_EXCL); copied++; }
        catch (err) { if ((err as NodeJS.ErrnoException).code === 'EEXIST') skipped++; else throw err; }
    }
    let subs = 0;
    try { subs = fs.readdirSync(from, { withFileTypes: true }).filter((e) => e.isDirectory()).length; }
    catch { /* the count is a courtesy */ }
    log(`memory: copied ${copied} files from ${show(from)}/ to ${show(to)}/ - the old ones stay where they are${skipped ? `; ${skipped} already there, skipped` : ''}${subs ? `; ${subs} sub-folders left at ${show(from)}/` : ''}`);
    return { copied, skipped };
}

// `--memory-copy`: the place before this run (gate's ctx.memoryFrom) into the place after it, when the old one is one
// folder holding a MEMORY.md and the new one is one folder without. Custom has no place of Claude's own to copy into.
export function copyStep(ctx: CopyCtx, mode: string | undefined): void
{
    if (!ctx.memoryFrom) return;
    const root = ctx.projectRoot;
    const say = (line: string): void => ctx.log(`  ${line}`);
    const show = (dir: string): string => shown(dir, root);
    if (mode === 'custom') { say('memory: copy skipped - custom memory has no place of Claude\'s own to copy into'); return; }
    const [from] = ctx.memoryFrom;
    if (ctx.memoryFrom.length !== 1 || from === undefined) { say('memory: copy skipped - the old place is not one folder here'); return; }
    const platform = ctx.platform || process.platform;
    const to = layout.memoryDirsOf(root, { env: memoryEnv(ctx), platform });
    const [target] = to;
    if (to.length !== 1 || target === undefined) { say('memory: copy skipped - the new place is not one folder here'); return; }
    if (!fs.existsSync(path.join(from, 'MEMORY.md'))) { say(`memory: copy skipped - nothing at ${show(from)}/`); return; }
    // G3: on Windows past 200 characters Claude Code names the folder from the path as typed, so the computed name may never
    // be the one it makes - nothing is copied until a folder is there.
    if (platform === 'win32' && path.basename(path.dirname(target)).length > layout.MEMORY_NAME_MAX && !fs.existsSync(path.dirname(target)))
    {
        say(`memory: copy skipped - on Windows Claude Code names a folder past 200 characters from the path as typed, and it has not made one here yet; copy the .md files from ${show(from)}/ by hand once it has`);
        return;
    }
    if (fs.existsSync(path.join(target, 'MEMORY.md'))) { say(`memory: copy skipped - ${show(target)}/ already has a MEMORY.md`); return; }
    copyMemory({ from, to: target, log: say, show });
}

// R10: under git docs versioning the docs memory gets a union merge for its index, so lessons added on two branches
// merge clean. The stack's file is known by its text (OD4, the data root's .gitignore precedent; CRLF read as LF, D8).
export const ATTRIBUTES_TEXT = '# alfred-code: lessons added to the memory index on two branches merge by union (docs memory, R10)\nMEMORY.md merge=union\n';
// `want`: write it, else remove the stack's. `why` ends the removal line; `rel` spells the folder; `named` false keeps a
// file of the user's unnamed where nothing would be written.
export function attributesStep({ dir, want, log = () => {}, why = 'ALFRED_CODE_MEMORY is no longer docs', rel = dir, named = true }: { dir: string; want: boolean; log?: (line: string) => void; why?: string; rel?: string; named?: boolean }): 'written' | 'kept' | 'yours' | 'none' | 'removed'
{
    const file = path.join(dir, '.gitattributes');
    let text: string | null = null;
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; }
    const ours = text !== null && text.replace(/\r\n/g, '\n') === ATTRIBUTES_TEXT;
    // R161 (burn-down 2026-11-04): named only on a run that asked - a flag-less update said it every time.
    const yours = (): 'yours' => { if (named) log(`memory: ${rel}/.gitattributes kept - not the stack's text, so it is yours`); return 'yours'; };
    if (want)
    {
        if (text === null)
        {
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(file, ATTRIBUTES_TEXT);
            log(`memory: ${rel}/.gitattributes written - MEMORY.md merges by union, so lessons added on two branches merge clean`);
            return 'written';
        }
        return ours ? 'kept' : yours();
    }
    if (text === null) return 'none';
    if (!ours) return yours();
    fs.rmSync(file, { force: true });
    log(`memory: ${rel}/.gitattributes removed - ${why}`);
    return 'removed';
}

// R171's review: whether git tracks an old settings.local.json - only a plain 'no match' (exit 1) counts as untracked, so
// no git, a timeout or a nested repository never offers a repository's file as a move. No inherited GIT_* steers it.
export function staleTracked(file: string): boolean
{
    const env: Env = { GIT_OPTIONAL_LOCKS: '0' };
    for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
    try
    {
        return rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', path.basename(file)],
            { cwd: path.dirname(file), stdio: 'ignore', timeout: 5000, env }).status !== 1;
    }
    catch { return true; }
}
// The line for one old file: a move into the root file, or its removal where the root file sets its own key.
const staleLocalLine = (x: StaleLocal, rel: (p: string) => string): string => (x.rootSets
    ? `${rel(x.file)} sets autoMemoryDirectory, which Claude Code 2.1.211+ ignores while ${rel(x.rootFile)} sets its own - remove the key from ${rel(x.file)}`
    : `${rel(x.file)} sets autoMemoryDirectory; Claude Code 2.1.211+ reads it only while ${rel(x.rootFile)} sets none, and the write guard never trusts it - move the key into ${rel(x.rootFile)}`);

// R171: every settings.local.json below the repository top that sets autoMemoryDirectory where Claude Code 2.1.211+ no
// longer keeps the file - named on each run until the key is moved (the write guard never trusts it). Writes nothing.
export function staleLocalStep(ctx: MemoryCtx): void
{
    try
    {
        const top = layout.gitTopOf(ctx.projectRoot) || ctx.projectRoot;
        const { found, cut } = layout.staleLocalMemoryFiles(top, { tracked: staleTracked });
        const rel = (p: string): string => path.relative(ctx.projectRoot, p).split(path.sep).join('/');
        for (const x of found) ctx.log(`  !! memory: ${staleLocalLine(x, rel)}`);
        if (cut) ctx.log('  !! memory: the search for old settings.local.json files stopped at 20,000 entries');
    }
    catch (err) { ctx.note(`old settings.local.json files could not be checked for autoMemoryDirectory (${(err as Error).message})`); }
}
