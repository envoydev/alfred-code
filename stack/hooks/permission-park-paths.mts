// Where a file call may reach: the read and write target rules of the permission-park hook. Pure: the real path of a
// target comes in through the facts. A target is judged by its lexical form and its real form, and the denied names
// fold case on every platform, since a case-insensitive disk opens `.GIT` as `.git`. Only the root containment folds by
// platform (the `fold` argument), because a case-sensitive disk keeps `R` and `r` apart.
import path from 'node:path';
import { DATA_SECRETS, DOTENV_NAME, LEFTHOOK_FILE, PROTECTED_DIRS, PROTECTED_FILES, SETTINGS_FILE } from './permission-park-constants.mts';
import type { ParkFacts } from './permission-park-types.mts';

// Windows and macOS disks fold case by default.
export const FOLD_DEFAULT: boolean = process.platform === 'darwin' || process.platform === 'win32';

const SEPARATORS = /[\\/]+/;
const lower = (s: string): string => s.toLowerCase();
// A name as a disk reads it: Windows drops trailing dots and spaces (`.env.` opens `.env`), and a disk may fold case.
const TRAILING = /[. ]+$/;
const norm = (s: string): string => lower(s.replace(TRAILING, ''));
const PROTECTED_SINGLE: ReadonlySet<string> = new Set(PROTECTED_DIRS.filter((d) => !d.includes('/')).map(lower));
const PROTECTED_PAIRS: ReadonlyArray<readonly string[]> = PROTECTED_DIRS.filter((d) => d.includes('/')).map((d) => d.split('/').map(lower));
const PROTECTED_NAMES: ReadonlySet<string> = new Set(PROTECTED_FILES.map(lower));

export const partsOf = (p: string): string[] => p.split(SEPARATORS).filter(Boolean);

// The parts of `child` below `parent`, or null where it is not inside it (the parent itself gives []).
// With `strip`, a part is compared as a disk reads it (trailing dots and spaces dropped): the form every denial uses.
export function below(parent: string, child: string, fold: boolean = FOLD_DEFAULT, strip = false): string[] | null
{
    const a = partsOf(path.resolve(parent));
    const b = partsOf(path.resolve(child));
    if (b.length < a.length) return null;
    for (let i = 0; i < a.length; i++)
    {
        const x = a[i] as string;
        const y = b[i] as string;
        if (strip ? norm(x) !== norm(y) : (fold ? lower(x) !== lower(y) : x !== y)) return null;
    }
    return b.slice(a.length);
}

export const within = (parent: string, child: string, fold: boolean = FOLD_DEFAULT, strip = false): boolean => below(parent, child, fold, strip) !== null;

// A path as a disk reads it: every part without its trailing dots and spaces (`.aws./credentials` is `.aws/credentials`).
const plain = (p: string): string => p.replace(/[. ]+(?=[\\/]|$)/g, '');

// Whether a path is a filesystem root: `/`, `C:\\`, a share root.
const isFsRoot = (p: string): boolean => [path.posix, path.win32].some((m) => m.parse(p).root === p && p.length > 0);

// The facts a path rule leans on must be sane: a project root, a data root, an account skills folder and an awareness
// folder (or null) that are absolute and no filesystem root. A malformed one fails every path rule.
export function factsOk(f: ParkFacts): boolean
{
    const absolute = (v: unknown): v is string => typeof v === 'string' && v !== '' && path.isAbsolute(v);
    if (!absolute(f.root) || isFsRoot(f.root) || isFsRoot(path.resolve(f.root))) return false;
    const placed = (v: unknown): boolean => absolute(v) && !isFsRoot(v) && !isFsRoot(path.resolve(v));
    if (!placed(f.dataRoot) || !placed(f.accountSkills)) return false;
    if (f.awarenessDir !== null && !placed(f.awarenessDir)) return false;
    return typeof f.real === 'function' && typeof f.credential === 'function';
}

// The two forms of a target: the path as written, resolved, and its real path. Null where the real path is unusable.
function formsOf(abs: unknown, f: ParkFacts): string[] | null
{
    if (typeof abs !== 'string' || !abs || abs.includes('\0')) return null;
    const lex = path.resolve(abs);
    const real = f.real(lex);
    if (typeof real !== 'string' || !real) return null;
    return [lex, path.resolve(real)];
}

// Whether a path is a protected one by its parts below the root: a protected folder anywhere, `.config/git` as a pair.
function protectedParts(rel: string[]): boolean
{
    const parts = rel.map(norm);
    if (parts.some((p) => PROTECTED_SINGLE.has(p))) return true;
    return PROTECTED_PAIRS.some((pair) => parts.some((_, i) => pair.every((x, j) => parts[i + j] === x)));
}

function protectedName(name: string): boolean
{
    const n = norm(name);
    return PROTECTED_NAMES.has(n) || LEFTHOOK_FILE.test(n) || DOTENV_NAME.test(n) || SETTINGS_FILE.test(n);
}

// A read target: real path inside the root, outside `.git`, a settings file under `.claude`, an `.mcp.json`, the data
// root's store, and not a credential file by name.
export function readTargetOk(abs: string, f: ParkFacts, fold: boolean = FOLD_DEFAULT): boolean
{
    try
    {
        if (!factsOk(f)) return false;
        const forms = formsOf(abs, f);
        if (!forms) return false;
        const [lex, real] = forms as [string, string];
        if (!within(f.root, real, fold)) return false;
        for (const p of forms)
        {
            if (f.credential(p) || f.credential(plain(p))) return false;
            const rel = below(f.root, p, true);
            if (rel)
            {
                const parts = rel.map(norm);
                const last = parts[parts.length - 1] ?? '';
                if (parts.includes('.git')) return false;
                if (parts.includes('.claude') && SETTINGS_FILE.test(last)) return false;
                if (last === '.mcp.json' || DOTENV_NAME.test(last)) return false;
            }
            if (within(path.join(f.dataRoot, DATA_SECRETS), p, true, true)) return false;
        }
        return lex.length > 0;
    }
    catch { return false; }
}

// A write target: nothing in a plugin folder, a real path inside the root, no protected folder or file, no settings
// file, no dotenv, not under the data root or the awareness folder.
export function writeTargetOk(abs: string, f: ParkFacts, fold: boolean = FOLD_DEFAULT): boolean
{
    try
    {
        if (f.pluginFolder || !factsOk(f)) return false;
        const forms = formsOf(abs, f);
        if (!forms) return false;
        const real = forms[1] as string;
        const realRel = below(f.root, real, fold);
        if (!realRel || !realRel.length) return false;
        for (const p of forms)
        {
            const rel = below(f.root, p, true);
            if (rel)
            {
                if (!rel.length) return false;
                if (protectedParts(rel)) return false;
                if (protectedName(rel[rel.length - 1] as string)) return false;
            }
            if (within(f.dataRoot, p, true, true)) return false;
            if (f.awarenessDir && within(f.awarenessDir, p, true, true)) return false;
        }
        return true;
    }
    catch { return false; }
}
