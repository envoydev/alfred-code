// Whether one path is a target no delete may name: the root, the home directory, the cwd, the project or a folder holding
// one of them, a system folder, or a repository's `.git`.
import path from 'node:path';
import { reader } from './guard-catastrophic-rm-base.mts';
import { GIT_REGENERABLE, GIT_TRANSIENT } from './guard-catastrophic-rm-constants.mts';
import { CASELESS, WINDOWS, isFolder, placesOf, realOf, within } from './guard-catastrophic-rm-effects.mts';
import type { Payload } from './guard-catastrophic-rm-types.mts';

// Strip one layer of surrounding quotes.
export function unquote(tok: string): string
{
    const t = tok.trim();
    if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'"))))
    {
        return t.slice(1, -1);
    }

    return t;
}

// Clean a token down to its comparable path: strip ALL quote characters - not just a
// fully-wrapping pair - so a quoted prefix with the glob outside the quotes (`"$HOME"/*`)
// collapses to the same '$HOME/*' as the unquoted form. Then collapse any '..' segments
// (literal-string matching would let '/home/../' and '/usr/../' resolve away to '/' at run
// time yet read as non-catastrophic here) and drop a trailing slash ('~/' -> '~'). $HOME
// stays literal because the string is unexpanded.
function cleanTarget(tok: string): string
{
    let t = unquote(tok).replace(/['"]/g, '');
    // A parameter's default or error form is the parameter when it is set (audit 2026-10-20 H6: `rm -rf "${HOME:?}"`
    // passed), and a `$(pwd)` / backtick `pwd` is the working directory, `$PWD`.
    t = t.replace(/\$\{([A-Za-z_]\w*):?[-?=][^}]*\}/g, '${$1}').replace(/\$\(\s*pwd(?:\s+-[LP])?\s*\)|`\s*pwd(?:\s+-[LP])?\s*`/g, '$PWD');
    // A Windows spelling uses backslashes: fold them only where the token is plainly a Windows path
    // (a drive, $env:, or ~\ / $HOME\) - in bash `\*` escapes the glob and names a file called '*'.
    if (/^(?:[A-Za-z]:|\$\{?env:|~\\|\$\{?HOME\}?\\)/i.test(t)) t = t.replace(/\\/g, '/');
    const absolute = t.startsWith('/');
    const trailingGlob = /\/\*$/.test(t);
    // Collapse '..' against earlier segments; '/home/..' -> '', './a/..' -> '.', 'a/../..' -> '..'.
    const out: string[] = [];
    for (const seg of t.split('/'))
    {
        if (seg === '..' && out.length && out[out.length - 1] !== '..' && out[out.length - 1] !== '')
        {
            out.pop();
        }
        else
        {
            out.push(seg);
        }
    }
    t = out.join('/');
    // A collapse that emptied an absolute path leaves bare '/' (or '/*' if it ended in a glob).
    if (absolute && (t === '' || t === '/'))
    {
        t = trailingGlob ? '/*' : '/';
    }

    return t.replace(/\/+$/, '') || (absolute ? '/' : t);
}

// The directories a literal path may not name (audit 2026-10-20 H6: the home directory spelled absolute passed): the
// home directory, the project root and the shell's cwd themselves, or any folder holding the home directory or the
// project (a folder holding only the cwd is often a scratch parent). Set from the payload; empty in a library caller.
// A path with a variable, a glob or a tilde is the symbolic rules' (below).
const ANCHORS: { cwd: string, dirs: string[], holds: string[] } = { cwd: '', dirs: [], holds: [] };
function isAnchorPath(t: string): boolean
{
    // Only a LEADING tilde expands; one inside a segment is a name (Windows CI's 8.3 temp path `RUNNER~1`).
    if (!ANCHORS.dirs.length || /[$*?[{`]/.test(t) || t.startsWith('~') || !t) return false;
    // a path that does not exist yet is judged as written
    const abs = realOf(path.resolve(ANCHORS.cwd, t.replace(/\/\*$/, '')));
    const fold = (p: string) => (WINDOWS ? p.toLowerCase() : p);
    const a = fold(abs);
    return ANCHORS.dirs.some((d) => fold(d) === a) || ANCHORS.holds.some((d) => within(fold(d), a));
}
export function setAnchors(payload: Payload): void
{
    const { cwd, home, project } = placesOf(payload);
    ANCHORS.cwd = cwd;
    ANCHORS.dirs = [home, project, cwd].filter(Boolean);
    ANCHORS.holds = [home, project].filter(Boolean);
}

// Catastrophic, unrecoverable single targets: root, home, or a bare whole-dir glob.
export function isCatastrophic(tok: string): boolean
{
    // Drop '.' path segments (a no-op in a path) so './.', '././', and './*' read the
    // same as the bare cwd targets, then compare against the unrecoverable literals.
    const cleaned = (cleanTarget(tok) || '/').split('/').filter(s => s !== '.').join('/');
    const t = cleaned === '' ? '.' : cleaned;

    if (/^[A-Za-z]:(?:\/\*)?$/.test(t)) return true;                             // C:\  C:/  C:\*
    if (/^\/(?:cygdrive\/|mnt\/)?[A-Za-z](?:\/\*)?$/.test(t)) return true;            // /c  /cygdrive/c  /mnt/c
    if (/^\$\{?env:(?:userprofile|home|homedrive|systemdrive|systemroot|windir)\}?(?:\/\*)?$/i.test(t)) return true;
    // cmd's spellings of the same (audit 2026-10-30 HK-11: `cmd /c rd /s /q %USERPROFILE%` passed)
    if (/^(?:%homedrive%%homepath%|%(?:userprofile|homepath|systemdrive|systemroot|windir|cd)%)(?:\/\*?)?$/i.test(t)) return true;
    if (isAnchorPath(t)) return true;
    return t === '/' || t === '/*' || t === '/.'
        || t === '~' || t === '~/*'
        || t === '$HOME' || t === '${HOME}' || t === '$HOME/*' || t === '${HOME}/*'
        || t === '$PWD' || t === '${PWD}' || t === '$PWD/*' || t === '${PWD}/*'
        || t === '*' || t === './*' || t === '.' || t === '..' || t === '../*'
        || /^(?:(?:~|\.\.|\$HOME|\$\{HOME\}|\$PWD|\$\{PWD\})\/)?(?:\*\*|\.\*)$/.test(t) // `.*` holds .git, and `**` is `*`
        || t === '.git' || (t.endsWith('/.git') && !t.includes('$'));                 // the commits, stashes and reflog; a variable path is not judged
}

// A single-segment absolute path ('/usr', '/etc', '/var') - non-catastrophic alone, but
// a recursive rm naming TWO OR MORE of them is a system wipe each arg dodges individually.
export function isTopLevelDir(tok: string): boolean
{
    return /^\/[^/]+$/.test(cleanTarget(tok));
}

// The targets a delete names are catastrophic: one unrecoverable target, or several top-level dirs.
export const wipes = (paths: string[]): boolean => paths.some(isCatastrophic) || paths.filter(isTopLevelDir).length >= 2;

// Anything at or under a repository's `.git` that is on disk: resolved, never the spelling, so `my.git` and a missing
// repository pass. What git makes again and what a stuck operation left are no history.
function underGit(abs: string): boolean
{
    const fold = (s: string) => (CASELESS ? s.toLowerCase() : s);
    const parts = abs.split(path.sep);
    for (let i = 1; i < parts.length; i++)
    {
        if (fold(parts[i] as string) !== '.git') continue;
        const folder = isFolder(parts.slice(0, i + 1).join(path.sep));
        if (folder === null) return false;
        const rest = parts.slice(i + 1).join('/');
        if (!rest) return true;
        return folder && !GIT_TRANSIENT.test(rest) && !GIT_REGENERABLE.test(rest);
    }
    return false;
}
export function targetWipes(t: string, dir: string | null | undefined): string | false
{
    if (!t || /[$`]/.test(t)) return false;
    let p = String(t).replace(/[\\/]+\*$/, '');
    if (/[*?[\]{]/.test(p)) return false;
    p = reader().nativePath(p);
    if (!path.isAbsolute(p) && !dir) return false;
    const abs = path.resolve(dir || path.sep, p || '.');
    return isAnchorPath(abs) || underGit(abs) ? abs : false;
}
