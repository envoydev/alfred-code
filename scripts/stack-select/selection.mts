// A selection or an inventory as parsed JSON, and the installer file a closed one becomes. Pure.
import { LAYERS } from './constants.mts';
import type { Closure, Selection, Unknown } from './types.mts';

// An --installed inventory to the bare-name arrays every consumer compares against. validate
// writes `plugins` as {name,scope} (an uninstall is scope-addressed), and a bare-name compare
// matched none of those objects - every installed plugin read as missing (measured).
export function normalizeInventory(inv: Record<string, unknown> | null | undefined): Selection | null | undefined
{
    if (!inv || typeof inv !== 'object') return inv;
    return normalizeRecord(inv);
}

/** normalizeInventory of a value already read as an object of keys. */
export function normalizeRecord(inv: Record<string, unknown>): Selection
{
    const out = { ...inv };
    for (const layer of LAYERS)
        if (Array.isArray(inv[layer]))
            out[layer] = inv[layer].map(e => (e && typeof e === 'object' ? e.name : e)).filter(Boolean).map(String);
    if (Array.isArray(out.hooks)) out.hooks = out.hooks.map(h => h.replace(/\.js$/, ''));
    return out as Selection;
}

export const unknownLine = (u: Unknown): string => `unknown: ${u.category} '${u.name}' - not in this release (your own item, retired upstream, renamed, or a typo); excluded from the selection`;

// A selection with no `hook` line means 'every hook' to the installers - the default a file written
// before the hooks layer existed must keep. So a walk that ASKED the hooks layer and got None says so
// with the one line `hook none`: it counts as an answer and names no shipped hook, so every hook is
// switched off. Only the caller that asked passes `hooksAnswered`; validate and configure emit from a
// disk inventory, which on the plugin route holds no hook file at all.
export function emitSelectionFile(closure: Partial<Closure>, { hooksAnswered = false }: { hooksAnswered?: boolean } = {}): string
{
    const lines: string[] = [];
    for (const s of closure.skills || []) lines.push(`skill ${s}`);
    for (const a of closure.agents || []) lines.push(`agent ${a}`);
    for (const m of closure.mcps || []) lines.push(`mcp ${m}`);
    for (const p of closure.plugins || []) lines.push(`plugin ${p}`);
    for (const r of closure.rules || []) lines.push(`rule ${r}`);
    for (const h of closure.hooks || []) lines.push(`hook ${h}`);
    if (hooksAnswered && !(closure.hooks || []).length) lines.push('hook none');
    return lines.join('\n') + '\n';
}
