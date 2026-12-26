import type { GitRead } from './guard-protected-force-push-types.mts';


export const PROTECTED = ['main', 'master', 'develop'];
export const FORCE_FLAG = /^(?:-f|--force|--force-with-lease|--force-if-includes)(?:=\S*)?$/;

// Strip one layer of surrounding quotes (same shape as the rm guard) so a quoted
// refspec - `git push origin "main" --force` - normalizes to the bare token.
export function unquote(tok: string): string
{
    const t = tok.trim();
    if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'"))))
    {
        return t.slice(1, -1);
    }

    return t;
}

// Branch name from a ref/refspec destination, normalized for the protected check:
// unquote, then drop a leading '+' (force marker) and any 'refs/heads/' prefix.
export function normalizeBranch(ref: string): string
{
    return unquote(ref).replace(/^\+/, '').replace(/^refs\/heads\//, '');
}

// Destination side of a refspec: '+src:dst' / 'src:dst' -> 'dst'; 'dst' -> 'dst'.
export function refDestination(token: string): string
{
    const ref = unquote(token).replace(/^\+/, '');
    const colon = ref.indexOf(':');

    return colon === -1 ? ref : ref.slice(colon + 1);
}

// Source side of a refspec; '' for a deletion refspec like ':main'.
export function refSource(token: string): string
{
    const ref = unquote(token).replace(/^\+/, '');
    const colon = ref.indexOf(':');

    return colon === -1 ? ref : ref.slice(0, colon);
}

// A "bare" push has no explicit refspec - at most the remote (e.g. `git push`,
// `git push origin`, `git push --force`). Such a push targets the current branch.
export function isBarePush(tokensAfterPush: string[]): boolean
{
    const refs = tokensAfterPush.filter(t => !t.startsWith('-'));

    return refs.length <= 1; // 0 = `git push`, 1 = the remote name only
}

// The push's words with each option's VALUE dropped: `-o ci.skip` read `ci.skip` as a refspec, so `git push -f -o
// ci.skip origin` on main was no bare push and passed (audit 2026-10-08). A value attached with `=` is one word already.
const VALUE_OPTIONS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
export function pushWords(argv: string[]): string[]
{
    const out: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        if (VALUE_OPTIONS.has(argv[i] as string))
        {
            i++;
            continue;
        }
        out.push(argv[i] as string);
    }

    return out;
}

// ---- refspecs from config (audit 2026-10-30 HK-15) --------------------------------------------------------------
// A push with no refspec takes `remote.<name>.push` (and `remote.<name>.mirror`) from config, so `git -c
// remote.origin.push=+HEAD:main push` and `git config remote.origin.push +HEAD:refs/heads/main && git push` forced main
// and passed. Read: the push's own `-c`, and a `git config` that sets one earlier in the same command. The config
// already on disk is not read (no git spawned per push) - a stated ceiling.
const CONFIG_VALUE_OPTIONS = new Set(['-f', '--file', '--blob', '--type', '--default', '--comment', '--value']);
const CONFIG_READ_FLAGS = /^(?:--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool|--unset|--unset-all|-l|--list|--remove-section|--rename-section|-e|--edit)$/;
const CONFIG_READ_SUBS = new Set(['get', 'list', 'unset', 'remove-section', 'rename-section', 'edit', 'rename', 'remove']);
function configSet(argv: string[]): string | null
{
    const pos: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const w = (argv[i] as string);
        if (CONFIG_VALUE_OPTIONS.has(w))
        {
            i++;
            continue;
        }
        if (CONFIG_READ_FLAGS.test(w))
        {
            return null;
        }
        if (w.startsWith('-'))
        {
            continue;
        }
        pos.push(w);
    }
    if (CONFIG_READ_SUBS.has(pos[0] as string))
    {
        return null;
    }
    if (pos[0] === 'set')
    {
        pos.shift();
    }

    return pos.length >= 2 ? `${pos[0]}=${pos[1]}` : null;
}
export function configuredFor(read: GitRead, push: { at: number, config: string[] }): Array<{ remote: string, key: string, value: string }>
{
    const out: Array<{ remote: string, key: string, value: string }> = [];
    const take = (kv: string | null | undefined) =>
    {
        const m = /^remote\.(.+)\.(push|mirror)=([\s\S]*)$/i.exec(kv || '');
        if (m)
        {
            out.push({ remote: (m[1] as string), key: (m[2] as string).toLowerCase(), value: (m[3] as string).trim() });
        }
    };
    for (const c of read.calls)
    {
        if (c.sub === 'config' && read.orderOf(c.at, push.at) < 0)
        {
            take(configSet(c.argv));
        }
    }
    for (const kv of push.config)
    {
        take(kv);
    }

    return out;
}

// ---- the same act through gh (audit 2026-10-30 HK-15) -----------------------------------------------------------
// `gh api -X PATCH repos/o/r/git/refs/heads/main -F force=true` force-moves the branch on the server, `-X DELETE` on it
// deletes it, and `gh repo sync --force` hard-resets a branch (the default one when no `--branch` is given).
const GH_API_VALUE = new Set(['-H', '--header', '--input', '-q', '--jq', '-t', '--template', '--hostname', '-p', '--preview', '--cache']);
// A short flag's value joined with `=`, or the flag behind `-i` (gh api's only short flag with no value), as gh reads it.
const GH_API_SHORT = /^-i*([FHXfpqt])=?([\s\S]*)$/;
const ghApiWords = (argv: string[]): string[] =>
{
    const out: string[] = [];
    let value = false; // the word is the value of the flag before it, a dash at its start or not
    for (const w of argv)
    {
        const m: RegExpExecArray | null = value ? null : GH_API_SHORT.exec(w);
        out.push(...(m ? [`-${m[1]}`, ...(m[2] ? [m[2]] : [])] : [w]));
        value = !value && (m ? !m[2] : GH_API_VALUE.has(w) || /^--(?:method|(?:raw-)?field)$/.test(w));
    }

    return out;
};
export function ghApiForce(args: string[]): boolean
{
    const argv = ghApiWords(args);
    let method = '';
    let endpoint: string | null = null;
    const fields: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const w = (argv[i] as string);
        let m;
        if (w === '-X' || w === '--method')
        {
            method = argv[++i] || '';
            continue;
        }
        if ((m = /^(?:-X|--method=)(.+)$/.exec(w)))
        {
            method = (m[1] as string);
            continue;
        }
        if (w === '-F' || w === '-f' || w === '--field' || w === '--raw-field')
        {
            fields.push(argv[++i] || '');
            continue;
        }
        if ((m = /^(?:-[Ff]|--field=|--raw-field=)(.+)$/.exec(w)))
        {
            fields.push(m[1] as string);
            continue;
        }
        if (GH_API_VALUE.has(w))
        {
            i++;
            continue;
        }
        if (w.startsWith('-'))
        {
            continue;
        }
        if (endpoint === null)
        {
            endpoint = w;
        }
    }
    const ref = endpoint && /(?:^|\/)repos\/[^/]+\/[^/]+\/git\/refs\/heads\/([^?]+?)\/?(?:\?.*)?$/.exec(endpoint);
    let branch = ref ? (ref[1] as string) : '';
    try
    {
        branch = decodeURIComponent(branch);
    }
    catch { /* a malformed escape is read as written */ }
    if (!PROTECTED.includes(branch))
    {
        return false;
    }
    const verb = method.toUpperCase();

    return verb === 'DELETE' || (verb === 'PATCH' && fields.some(f => /^force=true$/i.test(f)));
}
export function ghRepoSyncForce(argv: string[]): boolean
{
    let force = false;
    let branch: string | null = null;
    for (let i = 0; i < argv.length; i++)
    {
        const w = (argv[i] as string);
        let m;
        if (w === '--force')
        {
            force = true;
        }
        else if (w === '-b' || w === '--branch')
        {
            branch = argv[++i] || '';
        }
        else if ((m = /^(?:--branch=|-b)(.+)$/.exec(w)))
        {
            branch = (m[1] as string);
        }
        else if (w === '-s' || w === '--source')
        {
            i++;
        }
    }

    return force && (branch === null || PROTECTED.includes(branch));
}
