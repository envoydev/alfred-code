// The gate's command line and the pre-push ref lines.
import type { Options } from './run-types.mts';
import { LEGS, ZERO_SHA } from './run-constants.mts';

export function parseArgs(argv: string[]): Options
{
    const opts: Options = { legs: null, ref: 'HEAD', force: false, keep: false, prePush: false, installHook: false, uninstallHook: false, tests: null, rest: [] };
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i] as string;
        if (a === '--legs') opts.legs = parseLegs(argv[++i]);
        else if (a.startsWith('--legs=')) opts.legs = parseLegs(a.slice(7));
        else if (a === '--ref')
        {
            const ref = argv[++i];
            if (!ref || ref.startsWith('--')) throw new Error('--ref takes a revision');
            opts.ref = ref;
        }
        else if (a === '--force') opts.force = true;
        else if (a === '--keep') opts.keep = true;
        else if (a === '--tests')
        {
            const list = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
            if (!list.length) throw new Error('--tests takes a comma-separated list of test files');
            opts.tests = list;
        }
        else if (a === '--pre-push') opts.prePush = true;
        else if (a === '--install-hook') opts.installHook = true;
        else if (a === '--uninstall-hook') opts.uninstallHook = true;
        else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
        else opts.rest.push(a);
    }
    return opts;
}

export function parseLegs(text: string | undefined): string[]
{
    const legs = String(text || '').split(/[\s,]+/).filter(Boolean);
    const bad = legs.filter(l => !LEGS.includes(l));
    if (bad.length || !legs.length) throw new Error(`--legs takes a list of ${LEGS.join(', ')} (got '${text}')`);
    return [...new Set(legs)];
}

// git's pre-push stdin: `<local ref> <local sha> <remote ref> <remote sha>` per ref. A deletion (local
// sha all zeros) and a ref the remote already has at that sha push no new code - nothing to gate.
export function readPrePush(text: unknown): { sha: string; branch: string; label: string }[]
{
    const out = new Map<string, { branch: string; label: string }>();
    for (const line of String(text).split(/\r?\n/))
    {
        const [localRef, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
        if (!localSha || !/^[0-9a-f]{40,64}$/i.test(localSha) || ZERO_SHA.test(localSha) || localSha === remoteSha) continue;
        const branch = /^refs\/heads\/(.+)$/.exec(remoteRef || '')?.[1] || /^refs\/heads\/(.+)$/.exec(localRef || '')?.[1] || 'alfred-gate';
        const label = branch !== 'alfred-gate' ? branch : String(remoteRef || localRef || '').replace(/^refs\/(tags|heads)\//, '') || branch;
        if (!out.has(localSha)) out.set(localSha, { branch, label });
    }
    return [...out].map(([sha, t]) => ({ sha, ...t }));
}
