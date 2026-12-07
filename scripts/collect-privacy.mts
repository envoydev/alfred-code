// THE PRIVACY RULES of scripts/collect-session.js (the usage-collector design of 2026-11-04, its privacy section): the
// names never copied, the content a doc or temp file is denied for, and the real-path
// test. Each rule returns the reason a receipt row names - never the value it found.
import fs from 'node:fs';
import path from 'node:path';
import { SECRET_SHAPE, PEM_PRIVATE } from './credential-shapes.mts';
import { execCommand } from './install/runtime.mts';
import environment from '../meta/environment.json' with { type: 'json' };

interface FsLike
{
    realpathSync: { (path: string): string; native?: (path: string) => string };
    existsSync: (path: string) => boolean;
}
type Runner = (file: string, args: string[], options: object) => unknown;
interface GateOptions { fs?: FsLike; execFileSync?: Runner; env?: NodeJS.ProcessEnv; allowTracked?: boolean }
interface GateResult { ok: boolean; why: string; firstKept?: string | undefined }
interface RunFailure { code?: string; status?: number | null; signal?: string | null; stdout?: unknown; stderr?: unknown; message?: unknown }

// meta/environment.json's pattern for credential-named variables, the one copy the secret guard and layout.mts pin to.
const SECRET_KEY_RE = new RegExp(environment.secret_key_pattern, 'i');

// Never copied by name, any letter case, whatever the class or flag (spec 4.4).
const EXACT = ['.secrets', '.sensitive-data', 'settings.json', 'settings.local.json', '.credentials.json', 'credentials.json',
    'installed_plugins.json', '.env', '.npmrc', '.netrc', '.git-credentials', '.pypirc', 'id_rsa', 'id_ecdsa', 'id_ed25519', 'id_dsa'];
const SUFFIXES = ['.env', '.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx'];
export function neverCopied(name: unknown): string | null
{
    const n = String(name).toLowerCase();
    if (EXACT.includes(n)) return n;
    if (n.startsWith('.env.')) return '.env.*';
    const suffix = SUFFIXES.find((s) => n.endsWith(s) && n.length > s.length);
    return suffix ? `*${suffix}` : null;
}

// An env-style key (capitals, digits, underscores) right before '=', ':' or '": "', bound on the same line to one token
// of 4 or more characters. The key is matched case-SENSITIVELY: lowercase prose ('key: value') and camelCase JSON keys
// are left to the shapes - the case-insensitive reading denied 33 of this repo's 338 plans (the plan's ruling).
const BINDING = /(?:^|[^A-Za-z0-9_])([A-Z][A-Z0-9_]*)(?:[ \t]*[=:]|"[ \t]*:)[ \t]*["']?([^\s"'`]{4,})/gm;
// A key ending in password, passwd or secret, in any letter case ('password: hunter2', '"db_password": ...'), bound the
// same way: measured 2026-11-04 over this repo's 2,596 docs, it denied 5 more - 3 holding live credentials no shape
// matches, 2 prose - where 'key' and 'token' in any case are everyday prose.
const STRONG_BINDING = /(?:^|[^A-Za-z0-9_])((?:[A-Za-z][A-Za-z0-9_.-]*?)?(?:password|passwd|secret))(?:[ \t]*[=:]|["'][ \t]*:)[ \t]*["']?([^\s"'`]{4,})/gim;
export function contentDenial(text: string, keyPattern: RegExp = SECRET_KEY_RE): string | null
{
    if (SECRET_SHAPE.test(text)) return 'credential shape';
    if (PEM_PRIVATE.test(text)) return 'private key';
    for (const m of text.matchAll(BINDING)) if (keyPattern.test(m[1] ?? '')) return `secret key ${m[1]}`;
    const strong = STRONG_BINDING.exec(text);
    STRONG_BINDING.lastIndex = 0;
    return strong ? `secret key ${strong[1]}` : null;
}

// True when `file`'s real path lies in `root`'s real path (or is it): a parent folder that is a link out of the root
// resolves outside it.
export function realInside(fsx: FsLike, file: string, root: string): boolean
{
    const real = (p: string): string | null =>
    {
        try { return realpath(fsx, p); }
        catch { return null; }
    };
    const f = real(file);
    const r = real(root);
    if (!f || !r) return false;
    return inside(f, r);
}

export const realpath = (fsx: FsLike, p: string): string => (fsx.realpathSync.native || fsx.realpathSync)(p);
// True when `child` is `parent` or lies under it, judged on the paths as given.
export const inside = (child: string, parent: string): boolean =>
{
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
// A path's real spelling when part of it does not exist yet: the nearest existing ancestor's real path plus the rest.
export function realOf(fsx: FsLike, p: string): string
{
    let head = path.resolve(p);
    const rest: string[] = [];
    for (;;)
    {
        try { return path.join(realpath(fsx, head), ...rest.reverse()); }
        catch
        {
            const up = path.dirname(head);
            if (up === head) return path.resolve(p);
            rest.push(path.basename(head));
            head = up;
        }
    }
}

// THE GATE (spec 4.4): a copy run whose `out` lies in a git work tree writes only when git ignores every path it will
// write (`paths`, bundle-relative and '/'-separated), or `allowTracked`. Judged on real paths (a /var temp root is
// /private/var to git), with the hooks' safe git flags; `why` is the receipt's gate value, or the refusal.
const GIT_MAX = 67108864;
// The fields of what a git run threw - an Error from execCommand or the seam - read without a cast.
const failureOf = (error: unknown): RunFailure => (typeof error === 'object' && error !== null ? error : {});
export function gate(out: string, paths: string[], opts: GateOptions = {}): GateResult
{
    const fsx = opts.fs || fs;
    // git starts through runtime.mts (its Windows resolution, the repo's one route to an external command); the seam
    // keeps execFileSync's contract - a failed start throws with no status and no signal
    const run = opts.execFileSync || execCommand;
    const base = realOf(fsx, out);
    let cwd = base;
    while (!fsx.existsSync(cwd) && path.dirname(cwd) !== cwd) cwd = path.dirname(cwd);
    const git = (args: string[], at: string, input?: string): unknown => run('git', ['-c', 'core.fsmonitor=false', ...args],
        { cwd: at, input, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' }, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: GIT_MAX });
    let top: string;
    try { top = String(git(['rev-parse', '--show-toplevel'], cwd)).trim(); }
    catch (error) { const e = failureOf(error); return { ok: true, why: e.code === 'ENOENT' || (e.status == null && !e.signal) ? 'git not found' : 'no work tree' }; }
    if (!top) return { ok: true, why: 'no work tree' };
    const realTop = realOf(fsx, top);
    const rels = paths.map((p) => path.relative(realTop, path.join(base, ...p.split('/'))).split(path.sep).join('/'));
    let stdout: unknown;
    try { stdout = git(['check-ignore', '--stdin', '-z', '-v', '-n'], realTop, rels.join('\0') + '\0'); }
    catch (error)
    {
        const e = failureOf(error);
        if (e.status === 1 && e.stdout) stdout = e.stdout;
        else if (opts.allowTracked) return { ok: true, why: 'allow-tracked' };
        else return { ok: false, why: `--out ${out} lies in the git work tree ${realTop}, and git check-ignore failed (${String(e.stderr || e.message).trim().split('\n')[0]}) - pass --allow-tracked only with the user's consent`, firstKept: rels[0] };
    }
    // -z -v -n: <source> NUL <line> NUL <pattern> NUL <path> NUL per path; an empty or '!' pattern keeps the path.
    const fields = String(stdout).split('\0');
    const ignored = new Set<string>();
    for (let i = 0; i + 3 < fields.length; i += 4)
    {
        const pattern = fields[i + 2];
        const ignoredPath = fields[i + 3];
        if (pattern && !pattern.startsWith('!') && ignoredPath !== undefined) ignored.add(ignoredPath);
    }
    const firstKept = rels.find((r) => !ignored.has(r));
    if (firstKept === undefined) return { ok: true, why: 'ignored' };
    if (opts.allowTracked) return { ok: true, why: 'allow-tracked' };
    return {
        ok: false, firstKept,
        why: `--out ${out} lies in the git work tree ${realTop}, and git would keep ${firstKept} - add an ignore rule covering the bundle, or pass --allow-tracked (only with the user's consent)`,
    };
}

