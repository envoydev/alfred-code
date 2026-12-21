// guard-cross-project-write-allow.mts - the folders the USER lists as open past the workspace: ALFRED_CODE_ALLOW_WRITE_OUTSIDE, and the AllowWriteOutside key of the
// project's own variables.json. The env list keeps today's handling exactly. The key opens folders only while git does not track the file, and each of its
// entries passes the layout engine's refusal rule first (a root, the home folder, an account folder, the plugins' code, the project's own parent).
// Every value it reads is a field of the per-run cell (guard-cross-project-write-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import path from 'node:path';
import type { AllowRefusalContext } from './layout-variables-json.mts';
import { fold, layoutReader, real } from './guard-cross-project-write-base.mts';
import { expandTilde, HOME } from './guard-cross-project-write-helpers.mts';
import { inside, realish } from './guard-cross-project-write-roots.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import { variablesTrust } from './variables-trust.mts';
import type { VariablesTrust } from './variables-trust.mts';

const A_RELATIVE_PATH = 'a relative path';
export interface UserAllowances { opened: string[]; refused: Array<{ entry: string; why: string }>; ignored: VariablesTrust | null }

// The env list, as the guard has always read it: split on the path delimiter, trimmed, `~` expanded, resolved to the real path.
const envEntries = (value: string | undefined): string[] => (value || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean).map(expandTilde).map(realish);
// The real path of each `.claude` and `.claude-*` folder in the home folder, from one listing: a link to an inactive account elsewhere is then
// known by where it leads, which the `~/.claude-` prefix cannot say. A listing that fails leaves the literal spellings alone.
function homeAccountFolders(): string[]
{
    try
    {
        return fs.readdirSync(HOME).filter((name) => name === '.claude' || name.startsWith('.claude-')).map((name) => realish(path.join(HOME, name)));
    }
    catch { return []; }
}
function refusalContext(): AllowRefusalContext
{
    const state = guardCrossProjectWriteState;
    const home = HOME ? realish(HOME) : '';
    const linked = HOME ? homeAccountFolders() : [];
    return {
        root: state.ROOT,
        home: home === path.parse(home).root ? '' : home,
        accountDirs: [...[HOME ? path.join(HOME, '.claude') : '', process.env.CLAUDE_CONFIG_DIR || ''].filter(Boolean).map(expandTilde).map(realish), ...linked],
        accountPrefix: HOME ? real(HOME) + path.sep + '.claude-' : null,
        pluginTrees: [...state.PLUGIN_TREES, ...linked.map((account) => path.join(account, 'plugins'))],
        pluginRoot: state.PLUGIN_ROOT,
        fold,
    };
}
// One key entry: its real path, or the reason it is refused. An entry that is no absolute path here is judged as written, so the form rule can name it.
function keyEntry(entry: string, ctx: AllowRefusalContext): { real: string } | { why: string }
{
    const native = guardCrossProjectWriteState.nativePath(expandTilde(entry));
    if (!path.isAbsolute(native)) return { why: layoutReader().allowOutsideRefusal(native, ctx) ?? A_RELATIVE_PATH };
    const resolved = realish(native);
    const why = layoutReader().allowOutsideRefusal(resolved, ctx);
    return why === null ? { real: resolved } : { why };
}
// `opened` holds real paths, the env entries first in their order and then the key's, each folder once. A folder that holds the project would swallow the
// gate (every sibling would sit inside it), so the merged list drops it, as the guard's lists always have.
export function userAllowances(envValue: string | undefined, file: { entries: readonly string[]; file: string | null }, trust: (file: string) => VariablesTrust = variablesTrust): UserAllowances
{
    const merged = envEntries(envValue);
    const refused: UserAllowances['refused'] = [];
    let ignored: VariablesTrust | null = null;
    if (file.entries.length > 0 && file.file !== null)
    {
        try
        {
            const verdict = trust(file.file);
            if (verdict !== 'untracked') ignored = verdict;
            else
            {
                const ctx = refusalContext();
                const kept: string[] = [];
                const dropped: UserAllowances['refused'] = [];
                for (const entry of file.entries)
                {
                    const one = keyEntry(entry, ctx);
                    if ('why' in one) dropped.push({ entry, why: one.why }); else kept.push(one.real);
                }
                merged.push(...kept); // only a whole pass adds: a throw above leaves the env list alone
                refused.push(...dropped);
            }
        }
        catch { ignored = 'unknown'; } // a throw in the git check or the merge opens nothing from the key; the env list stands
    }
    const seen = new Set<string>();
    const opened = merged.filter((d) => !inside(guardCrossProjectWriteState.ROOT, d) && !seen.has(fold(d)) && Boolean(seen.add(fold(d))));
    return { opened, refused, ignored };
}
