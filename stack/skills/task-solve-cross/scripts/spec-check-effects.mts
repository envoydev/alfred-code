// spec-check-effects.mts - what spec-check-command.mts touches outside: the request, git, the session's record of untracked files and the streams.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EXIT_CODE, GIT_MAX_BUFFER_BYTES } from './spec-check-constants.mts';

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
const envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };

function gitOut(args: string[], cwd: string): string | null
{
    const result = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER_BYTES });
    return result.status === 0 ? String(result.stdout) : null;
}
// A -z listing as its paths, null when git refused.
const gitLines = (args: string[], cwd: string): string[] | null => { const out = gitOut(args, cwd); return out === null ? null : out.split('\0').filter(Boolean); };

// The files a run touched, null outside a git checkout.
export function touchedFiles(cwd = process.cwd(), env = process.env): string[] | null
{
    const root = String(gitOut(['rev-parse', '--show-toplevel'], cwd) || '').trim();
    if (!root) return null;
    const tracked = gitLines(['diff', 'HEAD', '--name-only', '-z'], root) || gitLines(['diff', '--cached', '--name-only', '-z'], root) || [];
    const untracked = gitLines(['ls-files', '-o', '--exclude-standard', '-z'], root) || [];
    const posix = (value: unknown): string => String(value).replace(/\\/g, '/');
    const docsRel = posix(path.relative(root, path.resolve(root, posix(env.ALFRED_CODE_DOCS_PATH || `${dataRoot(env)}/docs`))));
    const head = String(gitOut(['rev-parse', '--verify', '-q', 'HEAD'], root) || '').trim();
    // docs-session.js's record: <data root>/state/sessions/ (2.8.0), else the pre-2.8.0 <docs-path>/flow/ an older hook wrote
    const record = `untracked-at-start-${/^[0-9a-f]{7,64}$/.test(head) ? head : 'unborn'}`;
    let before: string[] = [];
    for (const dir of [path.resolve(root, dataRoot(env), 'state', 'sessions'), path.join(root, docsRel, 'flow')])
    {
        try { before = fs.readFileSync(path.join(dir, record), 'utf8').split(/\r?\n/).filter(Boolean).map(posix); break; }
        catch (e) { if (!['ENOENT', 'ENOTDIR'].includes(String((e as NodeJS.ErrnoException).code))) throw e; /* no record here - nothing to subtract; any other error means a record exists that cannot be read */ }
    }
    // The docs root sits in the stack's data root (`<data root>/docs`), whose other files are the stack's too.
    const dataRel = path.posix.basename(docsRel) === 'docs' && !['.', ''].includes(path.posix.dirname(docsRel)) ? path.posix.dirname(docsRel) : docsRel;
    const outside = (file: string) => file === '.claude' || file.startsWith('.claude/') || (dataRel && dataRel !== '..' && !dataRel.startsWith('../') && (file === dataRel || file.startsWith(`${dataRel}/`)));
    return [...new Set([...tracked, ...untracked].map(posix))].filter((f) => !outside(f) && !before.includes(f)).sort();
}

export function print(text: string): void
{
    blockingStdio();
    process.stdout.write(`${text}\n`);
}

// The request's text from the named file, else from stdin; one that cannot be read ends the call with exit 2.
export function requestText(file: string | undefined): string
{
    try { return fs.readFileSync(file || 0, 'utf8'); }
    catch (e)
    {
        const why = e instanceof Error ? ('code' in e && typeof e.code === 'string' && e.code) || e.message : String(e);
        blockingStdio();
        process.stderr.write(`spec-check: cannot read ${file || 'stdin'} - ${why}\n`);
        process.exit(EXIT_CODE.unreadable);
    }
}
