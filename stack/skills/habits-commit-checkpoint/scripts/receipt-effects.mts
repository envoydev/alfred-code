// receipt-effects.mts - what receipt-command.mts touches outside: git, the project's settings, the receipts and their ledger, and the streams.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Args, Counts, Ctx, Gate, Outgoing, ReviewedHead } from './receipt-types.mts';
import { EXIT_CODE, GATE_FILE, GIT_MAX_BUFFER, LEDGER, OLD_FLOW_DIR, SETTINGS_FILES, UNTRACKED_PREFIX } from './receipt-constants.mts';
import { Refusal } from './receipt-args.mts';

// The stream handle blockingStdio reads, which Node has and its typings leave out.
declare global
{
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because a skill copy has no prelude beside it (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
const envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };

const gitIn = (cwd: string) => (args: string[]): string => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_MAX_BUFFER });
const linesOf = (text: string, sep = '\n'): string[] => text.split(sep).map((line) => line.trim()).filter(Boolean);
const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };
const topOf = (dir: string): string | null => { try { return real(gitIn(dir)(['rev-parse', '--show-toplevel']).trim()); } catch { return null; } };
const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? 'error';
const tried = (read: () => string): string => { try { return read(); } catch { return ''; } };

// A setting from the environment first, then from the project's settings files, as the hooks get it.
function settingOf(root: string, suffix: string): string | undefined
{
    let value = envOf(process.env, suffix);
    for (const file of SETTINGS_FILES)
    {
        if (value) break;
        try { value = envOf(JSON.parse(fs.readFileSync(path.join(root, '.claude', file), 'utf8')).env || {}, suffix); } catch { /* absent or unreadable */ }
    }
    return value;
}

// The project root and docs root the guard uses: CLAUDE_PROJECT_DIR when it is in this repo, else the repo top.
export function locate(): Ctx
{
    const top = topOf(process.cwd());
    if (!top) throw new Refusal('not inside a git repository');
    const projectDir = process.env.CLAUDE_PROJECT_DIR;
    const root = projectDir && topOf(projectDir) === top ? real(projectDir) : top;
    // the docs root is <data root>/docs (2.8.0); a leftover ALFRED_CODE_DOCS_PATH is still read first for the 2.x line
    const dataRel = dataRoot();
    const docsAbs = path.resolve(root, settingOf(root, 'DOCS_PATH') || `${dataRel}/docs`);
    const stateAbs = path.join(path.resolve(root, dataRel), 'state');
    const inTop = (abs: string): string | null => { const rel = path.relative(top, real(abs)).split(path.sep).join('/'); return rel && rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel) ? `${rel}/` : null; };
    const ownPrefixes = [docsAbs, stateAbs, path.join(path.resolve(root, dataRel), 'statistics')].map(inTop).filter((prefix) => prefix !== null);
    // 2.8.0: the receipts live in <data root>/state/approvals/ (stack/hooks/layout.mts), where the guard reads them first
    return { top, root, docsAbs, approvalsAbs: path.join(stateAbs, 'approvals'), sessionsAbs: path.join(stateAbs, 'sessions'), ownPrefixes, git: gitIn(top) };
}

const isOwnPath = (ctx: Ctx, file: string): boolean => ctx.ownPrefixes.some((prefix) => file.startsWith(prefix));

function newestRecord(dirs: string[]): string | null
{
    let newest: { file: string; at: number } | null = null;
    for (const dir of dirs)
    {
        try
        {
            for (const name of fs.readdirSync(dir))
            {
                if (!name.startsWith(UNTRACKED_PREFIX)) continue;
                const file = path.join(dir, name);
                const at = fs.statSync(file).mtimeMs;
                if (at > (newest?.at ?? 0)) newest = { file, at };
            }
        }
        catch { /* no such folder */ }
    }
    return newest?.file ?? null;
}

// What was untracked when the session began (docs-session.js writes it per HEAD): this HEAD's record, else the newest -
// in <data root>/state/sessions/, then the pre-2.8.0 <docs-path>/flow/ an older hook wrote it to.
function preExisting(ctx: Ctx, head: string): Set<string>
{
    const dirs = [ctx.sessionsAbs, path.join(ctx.docsAbs, OLD_FLOW_DIR)];
    const file = dirs.map((dir) => path.join(dir, `${UNTRACKED_PREFIX}${head || 'unborn'}`)).find((record) => fs.existsSync(record)) ?? newestRecord(dirs);
    if (file === null) return new Set();
    const rootRel = path.relative(ctx.top, ctx.root).split(path.sep).join('/');
    try { return new Set(linesOf(fs.readFileSync(file, 'utf8')).map((name) => (rootRel ? `${rootRel}/${name}` : name))); } catch { return new Set(); }
}

// The files this commit takes in, repo-relative, as the guard's measure() reads them.
export function commitFiles(ctx: Ctx, args: Args, head: ReviewedHead): string[]
{
    const base = head.unbornBranch === null ? 'HEAD' : head.id;
    const before = preExisting(ctx, head.unbornBranch === null ? head.id : '');
    const set = new Set<string>();
    const listed = (command: string[], paths: string[]): string[] => linesOf(ctx.git([...command, ...(paths.length ? ['--', ...paths] : [])]), '\0').filter((file) => !isOwnPath(ctx, file));
    const addChanged = (from: string, paths: string[]): void => { for (const file of listed(['diff', from, '--name-only', '-z'], paths)) set.add(file); };
    const addUntracked = (paths: string[]): void => { for (const file of listed(['ls-files', '-z', '--full-name', '--others', '--exclude-standard'], paths)) if (!before.has(file)) set.add(file); };
    // against the cwd's REAL path, as ctx.top is: Windows keeps an 8.3 or junction spelling in process.cwd()
    const cwd = real(process.cwd());
    const paths = args.paths.map((p) => path.relative(ctx.top, path.resolve(cwd, p)).split(path.sep).join('/') || '.');
    addChanged('--cached', []);
    if (args.tree || (!set.size && !args.all && !paths.length)) { addChanged(base, []); addUntracked([]); }
    else if (args.all) addChanged(base, []);
    else if (paths.length) { addChanged(base, paths); addUntracked(paths); }
    return [...set].sort();
}

// The files and commits a push takes out, as the guard's pushTouchedProjects() reads them.
export function pushFiles(ctx: Ctx): Outgoing
{
    const countOf = (range: string[]): number => Number(ctx.git(['rev-list', '--count', ...range]).trim()) || 0;
    const outgoing = (): Outgoing =>
    {
        try { return { files: linesOf(ctx.git(['diff', '@{u}..HEAD', '--name-only'])), commits: countOf(['@{u}..HEAD']) }; }
        catch { /* no upstream: what no remote holds yet */ }
        const unpushed = ['HEAD', '--not', '--remotes'];
        try { return { files: [...new Set(linesOf(ctx.git(['log', '--name-only', '--format=', ...unpushed])))], commits: countOf(unpushed) }; }
        catch { return { files: [], commits: 0 }; }
    };
    const { files, commits } = outgoing();
    return { files: files.filter((file) => !isOwnPath(ctx, file)).sort(), commits };
}

export const entriesIn = (ctx: Ctx) => (dir: string): string[] => { try { return fs.readdirSync(path.join(ctx.top, dir)); } catch { return []; } };

// The HEAD the review ran against. A first commit is reviewed against the empty tree, which the guard measures it
// against too; a push has no commit to name.
export function reviewedHead(ctx: Ctx, gate: Gate): ReviewedHead
{
    try { return { id: ctx.git(['rev-parse', 'HEAD']).trim(), unbornBranch: null }; } catch { /* no commit yet */ }
    if (gate !== 'commit') throw new Refusal('this repository has no commit yet - the receipt names the HEAD the review ran against');
    const id = tried(() => execFileSync('git', ['hash-object', '-t', 'tree', '--stdin'], { cwd: ctx.top, input: '', encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }).trim());
    if (!id) throw new Refusal('this repository has no commit yet and the empty tree could not be read - the receipt names the HEAD the review ran against');
    // The branch the first commit lands on: an orphan checkout leaves the empty-tree head: true again on another branch, so the guard matches this name.
    const unbornBranch = tried(() => ctx.git(['symbolic-ref', '--short', 'HEAD']).trim());
    if (!unbornBranch) throw new Refusal('this repository has no commit yet and git symbolic-ref --short HEAD could not be read - the receipt names the branch of the first commit');
    return { id, unbornBranch };
}

export const ledgerFile = (ctx: Ctx): string => path.join(ctx.approvalsAbs, LEDGER);

// The ledger's text. Only a file that is truly absent (ENOENT) reads as none; any other read error refuses, as a guard must.
export function ledgerText(ctx: Ctx): string
{
    try { return fs.readFileSync(ledgerFile(ctx), 'utf8'); }
    catch (e)
    {
        if (codeOf(e) === 'ENOENT') return '';
        throw new Refusal(`${LEDGER} cannot be read (${codeOf(e)}) - fix or remove ${ledgerFile(ctx)}; the push cannot know the open findings`);
    }
}

export function appendLedger(ctx: Ctx, open: Counts): void
{
    try
    {
        fs.mkdirSync(ctx.approvalsAbs, { recursive: true });
        fs.appendFileSync(ledgerFile(ctx), `${new Date().toISOString()} ${open.blocker} ${open.material}\n`);
    }
    catch (e) { throw new Refusal(`${LEDGER} could not be written (${codeOf(e)}) - no receipt written`); }
}

export const receiptFile = (ctx: Ctx, gate: Gate): string => path.join(ctx.approvalsAbs, GATE_FILE[gate]);

export function writeReceipt(file: string, body: string): void
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
}

export function clearReceipt(ctx: Ctx, gate: Gate): void
{
    fs.rmSync(receiptFile(ctx, gate), { force: true });
    // and the pre-2.8.0 flow/ one, which the guard reads once the new one is gone
    fs.rmSync(path.join(ctx.docsAbs, OLD_FLOW_DIR, GATE_FILE[gate]), { force: true });
    // a push that lands also settles the commits' open counts it carried: only where git says nothing is ahead of the upstream
    // (a rejected push, no upstream or a git failure keeps the ledger)
    if (gate !== 'push' || tried(() => ctx.git(['rev-list', '--count', '@{u}..HEAD']).trim()) !== '0') return;
    try { fs.rmSync(ledgerFile(ctx), { force: true }); } catch (e) { throw new Refusal(`${LEDGER} could not be emptied (${codeOf(e)})`); }
}

export const shownPath = (file: string): string => path.relative(process.cwd(), file) || file;

export function print(text: string): void
{
    blockingStdio();
    process.stdout.write(text);
}

export function refuse(message: string): never
{
    blockingStdio();
    process.stderr.write(`receipt: ${message}\n`);
    process.exit(EXIT_CODE.refused);
}
