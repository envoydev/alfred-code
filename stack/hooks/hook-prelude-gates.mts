// The gates a hook runs before it does anything (GATE 1, 5): the csv opt-out, the profile, the switches, and the core's own manifest rows.
// A part of hook-prelude.mts - the gate text is in its header.

import fs from 'node:fs';
import path from 'node:path';
import { CORE_PLUGIN, HOOK_PROFILES, HOOK_RENAMED, PART_SWITCHES, PROTECTIVE, UNSWITCHABLE } from './hook-prelude-constants.mts';
import type { Env, Manifest, PluginRow, Wired } from './hook-prelude-types.mts';

export function baseName(hook: unknown): string
{
    return String(hook || '').trim().toLowerCase().replace(/\.js$/, '');
}
// The stack's setting ALFRED_CODE_<suffix>, '' read as unset - the one reader every ordinary hook
// requires (env-reader in meta/shared-rules.json pins the inline copies).
export function envOf(env: Record<string, string | undefined>, suffix: string): string | undefined;
// A settings file's own env block holds values of no known type, which the one reader returns as they are.
export function envOf(env: Record<string, unknown>, suffix: string): unknown;
export function envOf(env: Record<string, unknown>, suffix: string): unknown
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
}
export function hookProfile(env?: Env): string
{
    const value = String((env || process.env).CLAUDE_PLUGIN_OPTION_HOOK_PROFILE || '').trim().toLowerCase();
    return HOOK_PROFILES.includes(value) ? value : 'standard';
}
export function profileOff(hook: unknown, env?: Env): boolean
{
    return hookProfile(env) === 'minimal' && !PROTECTIVE.has(baseName(hook)) && !UNSWITCHABLE.has(baseName(hook));
}
export function hookDisabled(hook: unknown, env?: Env): boolean
{
    const source = env || process.env;
    const off = String(envOf(source, 'HOOKS_OFF') || '');
    if (!off.trim()) return false;
    const wanted = baseName(hook);
    if (!wanted || UNSWITCHABLE.has(wanted)) return false;
    return off.split(',').map(baseName).filter(Boolean).map((n) => HOOK_RENAMED[n] || n).filter((n) => !n.includes(':')).includes(wanted);
}
export function partOff(hook: unknown, part: unknown, env?: Env): boolean
{
    const source = env || process.env;
    const wanted = `${baseName(hook)}:${String(part || '').trim().toLowerCase()}`;
    const legacy = PART_SWITCHES[wanted];
    if (legacy && String(envOf(source, legacy) || '').trim() === '0') return true;
    const off = String(envOf(source, 'HOOKS_OFF') || '');
    // each entry as `<hook>:<part>` with its hook half bare (a `.js` there too), then through the renames
    return off.split(',').map((e) => { const at = e.indexOf(':'); const k = at > 0 ? `${baseName(e.slice(0, at))}:${e.slice(at + 1).trim().toLowerCase()}` : baseName(e);
        return HOOK_RENAMED[k] || k; }).includes(wanted);
}
// Every hook entry in a settings file - its event, its matcher ('' when it has none) and its command - whatever
// the nesting. A file that does not parse holds none.
export function wiredEntries(settingsFile: string): Wired[]
{
    let parsed: { hooks?: unknown } | null | undefined;
    try { parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); }
    catch { return []; }
    const hooks = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.hooks : null;
    if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return [];
    const out: Wired[] = [];
    for (const [event, blocks] of Object.entries(hooks))
    {
        if (!Array.isArray(blocks)) continue;
        for (const block of blocks)
        {
            if (!block || typeof block !== 'object') continue;
            const matcher = typeof block.matcher === 'string' ? block.matcher : '';
            const list = Array.isArray(block.hooks) ? block.hooks : [];
            for (const entry of list) if (entry && typeof entry.command === 'string') out.push({ event, matcher, command: entry.command });
        }
    }
    return out;
}
// The rows the core's own manifest wires each hook FILE on (its basename, no `.js`): read once per process from the
// plugin.json at the plugin root this prelude ships in - the plugin cache is the whole repo. A snapshot from before
// the catalog left the repo (2026-11-14) declares the core as an entry of its marketplace.json instead.
let coreRowsCache: Map<string, PluginRow[]> | null = null;
function coreManifest(): Manifest | null | undefined
{
    const root = path.join(import.meta.dirname, '..', '..', '.claude-plugin');
    try
    {
        const own: Manifest | null = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'));
        if (own && own.name === CORE_PLUGIN) return own;
    }
    catch { /* an older snapshot: the marketplace entry below */ }
    const market: Manifest | null = JSON.parse(fs.readFileSync(path.join(root, 'marketplace.json'), 'utf8'));
    const plugins = market && market.plugins;
    return (Array.isArray(plugins) ? plugins : []).find((p) => p && p.name === CORE_PLUGIN);
}
export function coreRows(): Map<string, PluginRow[]>
{
    if (coreRowsCache) return coreRowsCache;
    const rows = new Map<string, PluginRow[]>();
    try
    {
        const core = coreManifest();
        const hooks = core && core.hooks && typeof core.hooks === 'object' ? core.hooks : {};
        for (const [event, blocks] of Object.entries(hooks))
            for (const block of Array.isArray(blocks) ? blocks : [])
                for (const h of block && Array.isArray(block.hooks) ? block.hooks : [])
                {
                    // Exec form names the script in `args` (scripts/build-marketplace/hooks-block.mts launch); shell form in the command line.
                    const line = [h && h.command, ...(h && Array.isArray(h.args) ? h.args : [])].filter((x) => typeof x === 'string').join(' ');
                    const file = /([\w.-]+)\.js(?=["'\s]|$)/.exec(line);
                    if (!file) continue;
                    const name = (file[1] ?? '').toLowerCase();
                    if (!rows.has(name)) rows.set(name, []);
                    rows.get(name)?.push({ event, matcher: block && typeof block.matcher === 'string' ? block.matcher : '' });
                }
    }
    catch { /* no declaration: no row, so nothing yields */ }
    coreRowsCache = rows;
    return rows;
}
// Three of these files are also CLIs the model and the commands run by hand -
// `guard-secret-value.js --presence <file> KEY ...`, `--redacted`, `--redacted-env`. A hook
// invocation never carries an argument (every catalog row's args field is empty), so a leading
// `--<flag>` says this is the CLI, and a CLI is never gated: switching a guard off must not take
// away the sanctioned way to READ a credential's presence.
export function isCliInvocation(argv?: string[]): boolean
{
    return /^--/.test(String((argv || process.argv)[2] || ''));
}
