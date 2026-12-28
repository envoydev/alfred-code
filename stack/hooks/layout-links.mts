// layout-links.mts - the link checks Claude Code makes before it keys a linked worktree by its main checkout. Part of the layout engine,
// copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports unsafeLinkPath and unsafeLinkWalk.
import fs from 'node:fs';
import path from 'node:path';
import { LINK_INVISIBLE, LINK_LINKS_MAX } from './layout-constants.mts';

// The link checks Claude Code 2.1.318 runs before it keys a worktree by its main checkout (G2, read from its own code):
// `ra` refuses a path by its class, `p_` walks it from the root. Not mirrored: its darwin automount check, which reads
// the machine's automount map. Its folding: '' and '.' skipped, '..' pops; its names compared with invisible format
// characters dropped and in lower case.
const linkBare = (s: string) => s.replace(LINK_INVISIBLE, '').toLowerCase();
function linkFolded(p: string, each: (parts: string[], entry: string) => boolean = () => false): string[] | null
{
    const n: string[] = [];
    for (const e of p.split('/'))
    {
        if (e === '' || e === '.') continue;
        if (e === '..') { n.pop(); continue; }
        n.push(e);
        if (each(n, e)) return null;
    }
    return n;
}
// `/net/<host>` or `/network/servers/<host>`: the host in lower case, else null.
function linkNetHost(p: string): string | null
{
    if (!p.startsWith('/')) return null;
    let host: string | null = null;
    linkFolded(p, (n, e) => ((n.length === 2 && linkBare((n[0] as string)) === 'net') || (n.length === 3 && linkBare((n[0] as string)) === 'network' && linkBare((n[1] as string)) === 'servers')) && (host = e.toLowerCase()) !== null);
    return host;
}
// A first component that is ever `test`'s while the path folds, so `/network/../x` counts as Claude Code counts it.
const linkEverFirst = (p: string, test: (entry: string) => boolean): boolean => p.startsWith('/') && linkFolded(p, (n, e) => n.length === 1 && test(e)) === null;
const linkUncServer = (p: string): string | null => (/^[\\/]{2}[?.][\\/](?!unc[\\/])/i.test(p) ? null : p.match(/^[\\/]{2}(?:[?.][\\/]unc[\\/])?([^\\/]+)/i)?.[1]?.toLowerCase() ?? null);
// A UNC path: refused as a device form, with a '.' or '..' part, or on a server other than the base's.
function linkUncRefused(p: string, base: string): boolean
{
    if (!/^[\\/]{2}/.test(p) && !/^[\\/]\?\?[\\/]/.test(p)) return false;
    if (/^[\\/]{2}[?.][\\/]/.test(p) || /^[\\/]\?\?[\\/]/.test(p) || /(^|[\\/])\.{1,2}[. ]*([\\/]|$)/.test(p)) return true;
    const server = linkUncServer(p);
    return server === null || server !== linkUncServer(base);
}
// What the walk checks at each step: a refused first component, or a `/net` host other than the root's.
function linkClassRefused(o: string, root: string): boolean
{
    if (linkEverFirst(o, (e) => /^\.(?:vol|file|nofollow|resolve)$/i.test(e)) || linkEverFirst(o, (e) => e.toLowerCase() === 'network')) return true;
    const host = linkNetHost(o);
    return host !== null && host !== linkNetHost(root);
}
// Claude Code's `ra`: `p` and `p` resolved against `base`, each by its class.
export function unsafeLinkPath(p: string, base: string): boolean
{
    const e = path.resolve(base, p);
    if (linkUncRefused(p, base) || linkUncRefused(e, base)) return true;
    for (const o of [p, e])
    {
        if (linkClassRefused(o, base) || /^[\\/](GLOBAL\?\?|GLOBALROOT|DosDevices|Device)[\\/]/i.test(o)) return true;
        const folded = o.startsWith('/') ? linkFolded(o) : null;
        if (folded && folded.length === 1 && (folded[0] as string).toLowerCase() === 'net') return true;
    }
    return false;
}
// Claude Code's `p_`: `p` resolved against `base`, walked from the root a part at a time, each partial path lstat'ed.
// Refused: a partial `linkClassRefused` refuses (host against `root`), an entry neither file, folder nor link, an lstat
// error other than ENOENT / ENOTDIR (absent goes on), a link whose text `unsafeLinkPath` refuses, past 40 links.
export function unsafeLinkWalk(p: string, base: string, root: string = base): boolean
{
    let links = 0;
    let target = path.resolve(base, p);
    let at = path.parse(target).root;
    let rest = target.slice(at.length).split(/[\\/]+/).filter(Boolean);
    while (rest.length)
    {
        const partial = path.join(at, ((rest.shift()) as string));
        if (linkClassRefused(partial, root)) return true;
        let st;
        try { st = fs.lstatSync(partial); }
        catch (err)
        {
            const code = err instanceof Error && 'code' in err ? err.code : undefined;
            if (code === 'ENOENT' || code === 'ENOTDIR') { at = partial; continue; }
            return true;
        }
        if (st.isSymbolicLink())
        {
            if (++links > LINK_LINKS_MAX) return true;
            let text;
            try { text = fs.readlinkSync(partial); }
            catch { return true; }
            if (unsafeLinkPath(text, path.dirname(partial))) return true;
            target = path.resolve(path.dirname(partial), text);
            const top = path.parse(target).root;
            rest = [...target.slice(top.length).split(/[\\/]+/).filter(Boolean), ...rest];
            at = top;
            continue;
        }
        if (!st.isFile() && !st.isDirectory()) return true;
        at = partial;
    }
    return false;
}
