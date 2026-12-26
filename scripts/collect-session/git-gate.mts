// THE GATE of a copy run: a bundle that lies in a git work tree is written only when git ignores every path of it, or the user allowed a tracked one.
import fs from 'node:fs';
import path from 'node:path';
import { realOf } from '../collect-stores/paths.mts';
import type { RealpathFs } from '../collect-stores/types.mts';
import { execCommand } from '../install/runtime.mts';
import { GIT_MAX_BYTES } from './constants.mts';
import { toPosix } from '../core/paths.mts';

type GateFs = RealpathFs & { existsSync: (path: string) => boolean };
type Runner = (file: string, args: string[], options: object) => unknown;
interface GateOptions { fs?: GateFs; execFileSync?: Runner; env?: NodeJS.ProcessEnv; allowTracked?: boolean }
interface GateResult { ok: boolean; why: string; firstKept?: string | undefined }
interface RunFailure { code?: string; status?: number | null; signal?: string | null; stdout?: unknown; stderr?: unknown; message?: unknown }

// The fields of what a git run threw - an Error from execCommand or the seam - read without a cast.
const failureOf = (error: unknown): RunFailure => (typeof error === 'object' && error !== null ? error : {});

// `git check-ignore -z -v -n` prints <source> NUL <line> NUL <pattern> NUL <path> NUL per path; an empty or '!' pattern keeps the path.
function ignoredPaths(stdout: string): Set<string>
{
    const fields = stdout.split('\0');
    const ignored = new Set<string>();
    for (let i = 0; i + 3 < fields.length; i += 4)
    {
        const pattern = fields[i + 2];
        const file = fields[i + 3];
        if (pattern && !pattern.startsWith('!') && file !== undefined) ignored.add(file);
    }
    return ignored;
}

/**
 * Whether the bundle `out` may be written with `paths` (bundle-relative, '/'-separated). Judged on real paths (a /var temp root is /private/var to git),
 * with the hooks' safe git flags. `why` is the receipt's gate value, or the refusal. git starts through runtime.mts, the repo's one route to an external
 * command; the seam keeps execFileSync's contract, where a failed start throws with no status and no signal.
 */
export function gate(out: string, paths: readonly string[], opts: GateOptions = {}): GateResult
{
    const fsx = opts.fs ?? fs;
    const run = opts.execFileSync ?? execCommand;
    const base = realOf(fsx, out);
    let cwd = base;
    while (!fsx.existsSync(cwd) && path.dirname(cwd) !== cwd) cwd = path.dirname(cwd);
    const git = (args: string[], at: string, input?: string): unknown => run('git', ['-c', 'core.fsmonitor=false', ...args],
        { cwd: at, input, env: { ...(opts.env ?? process.env), GIT_OPTIONAL_LOCKS: '0' }, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: GIT_MAX_BYTES });

    let top: string;
    try { top = String(git(['rev-parse', '--show-toplevel'], cwd)).trim(); }
    catch (error)
    {
        const failure = failureOf(error);
        const neverRan = failure.code === 'ENOENT' || (failure.status == null && !failure.signal);
        return { ok: true, why: neverRan ? 'git not found' : 'no work tree' };
    }
    if (!top) return { ok: true, why: 'no work tree' };

    const realTop = realOf(fsx, top);
    const rels = paths.map((file) => toPosix(path.relative(realTop, path.join(base, ...file.split('/')))));
    let stdout: unknown;
    try { stdout = git(['check-ignore', '--stdin', '-z', '-v', '-n'], realTop, `${rels.join('\0')}\0`); }
    catch (error)
    {
        const failure = failureOf(error);
        if (failure.status === 1 && failure.stdout) stdout = failure.stdout;
        else if (opts.allowTracked) return { ok: true, why: 'allow-tracked' };
        else return { ok: false, why: `--out ${out} lies in the git work tree ${realTop}, and git check-ignore failed (${String(failure.stderr || failure.message).trim().split('\n')[0]}) - pass --allow-tracked only with the user's consent`, firstKept: rels[0] };
    }
    const ignored = ignoredPaths(String(stdout));
    const firstKept = rels.find((rel) => !ignored.has(rel));
    if (firstKept === undefined) return { ok: true, why: 'ignored' };
    if (opts.allowTracked) return { ok: true, why: 'allow-tracked' };
    return {
        ok: false, firstKept,
        why: `--out ${out} lies in the git work tree ${realTop}, and git would keep ${firstKept} - add an ignore rule covering the bundle, or pass --allow-tracked (only with the user's consent)`,
    };
}
