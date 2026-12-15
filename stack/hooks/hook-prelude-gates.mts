// The gates a hook runs before it does anything (GATE 1, 5): the csv opt-out, the profile, the switches, and the core's own manifest rows.
// A part of hook-prelude.mts - the gate text is in its header.

import fs from 'node:fs';
import path from 'node:path';
import { CORE_PLUGIN, PROTECTIVE } from './hook-prelude-constants.mts';
import type { Env, Manifest, PluginRow, Wired } from './hook-prelude-constants.mts';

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
// GATE 5. The core's `hook_profile` userConfig is a plain string, default `standard`: these are the
// three values it reads, and any other value is read as `standard`.
export const HOOK_PROFILES: string[] = ['minimal', 'standard', 'strict'];
// The seeded-off switches strict turns on: a deterministic check, never a monitor that judges the
// model's habits (those stay log-only until measured) nor instrumentation (measurement, not a check).
const STRICT_ON = new Set(['TURN_CHECK']);
export function hookProfile(env?: Env): string
{
    const value = String((env || process.env).CLAUDE_PLUGIN_OPTION_HOOK_PROFILE || '').trim().toLowerCase();
    return HOOK_PROFILES.includes(value) ? value : 'standard';
}
// The rule loader carries the project's rules: no off-list or profile stands it down (workspace stage 4c).
const UNSWITCHABLE = new Set(['rules-session']);
export function profileOff(hook: unknown, env?: Env): boolean
{
    return hookProfile(env) === 'minimal' && !PROTECTIVE.has(baseName(hook)) && !UNSWITCHABLE.has(baseName(hook));
}
// A hook's own on-switch (`ALFRED_CODE_<suffix>=1`), with the profile applied: strict reads a STRICT_ON
// switch as on over the seeded 0. The csv needs no case here - a hook it names stood down before this. A DEFAULT_ON
// switch reads an unset key as its catalog default, on (the scoring since 2026-11-03, B1); only an explicit value but 1
// turns it off.
const DEFAULT_ON = new Set(['SCORING']);
export function switchOn(suffix: string, env?: Env): boolean
{
    const source = env || process.env;
    if (STRICT_ON.has(suffix) && hookProfile(source) === 'strict') return true;
    const value = envOf(source, suffix);
    if (value === undefined && DEFAULT_ON.has(suffix)) return true;
    return String(value || '').trim() === '1';
}
// A hook's OLD name in the csv still switches it off (audit 2026-10-20, the hooks track's minor list: the csv is the
// user's own text, and an update never rewrites it). Old name -> new, the manifest's `renamed.hooks`, copied here so the
// prelude stays standalone; hook-prelude.test.mts holds the two equal. A value may name a PART (`<hook>:<part>`, E-batch B-m6:
// the retired memory-session.js's host traps live on as preferences-session's `host`): it switches that part off in partOff, never a hook.
export const HOOK_RENAMED: Readonly<Record<string, string>> = Object.freeze({ 'guard-answer-length': 'communication-reminder', 'guard-answer': 'communication-reminder', 'memory-session': 'preferences-session:host',
    'guard-answer:scorer': 'communication-reminder:scoring', 'guard-answer:scoring': 'communication-reminder:scoring',
    'guard-stop-contract:scorer': 'guard-stop-contract:scoring' });   // until 4.0.0
export function hookDisabled(hook: unknown, env?: Env): boolean
{
    const source = env || process.env;
    const off = String(envOf(source, 'HOOKS_OFF') || '');
    if (!off.trim()) return false;
    const wanted = baseName(hook);
    if (!wanted || UNSWITCHABLE.has(wanted)) return false;
    return off.split(',').map(baseName).filter(Boolean).map((n) => HOOK_RENAMED[n] || n).filter((n) => !n.includes(':')).includes(wanted);
}
// A hook's PART is switched off as `<hook>:<part>` in the same csv (the env audit of 2026-10-21 folded six per-part keys
// into it). The old key at `0` still turns the part off for the 2.x line: an update folds it into the csv, and a plugin
// update can land before that update runs. Matching is exact like hookDisabled's; a part entry never stands the whole
// hook down. Part -> its old key suffix; meta/migrations.json's fold entries carry the same pairs.
export const PART_SWITCHES: Readonly<Record<string, string>> = Object.freeze({
    'docs-session:block': 'DOCS_BLOCK', 'docs-session:gate': 'DOCS_GATE', 'docs-session:ask': 'DOCS_ASK',
    'guard-ungated-commit:push': 'PUSH_GATE', 'guard-stop-contract:rotate': 'ROTATE_ASK', 'guard-stop-contract:done': 'DONE_GATE',
});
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
// HOW CLAUDE CODE READS A MATCHER (code.claude.com/docs/en/hooks, the matcher table, read 2026-10-30): `*`, '' or none
// fires on everything; one made only of letters, digits, `_`, `-`, spaces, `,` and `|` is a list of exact names split
// on `|` or `,`; anything else is a JavaScript regex, unanchored (`RegExp.prototype.test`).
const MATCH_ALL = (matcher: string): boolean => matcher === '' || matcher === '*';
const NAME_LIST_RE = /^[A-Za-z0-9_\- ,|]+$/;
const namesOf = (matcher: string): string[] => matcher.split(/[|,]/).map((n) => n.trim()).filter(Boolean);
function matcherFires(matcher: string, name: string): boolean
{
    if (MATCH_ALL(matcher)) return true;
    if (NAME_LIST_RE.test(matcher)) return namesOf(matcher).includes(name);
    try { return new RegExp(matcher).test(name); }
    catch { return false; }
}
// Do these matchers (one event's twin entries) fire on every call the plugin row fires on? A name list is covered
// name by name; a regex row only by the same regex or a match-all - no other is known to fire on all it does.
export function covers(matchers: string[], row: string): boolean
{
    if (matchers.some(MATCH_ALL)) return true;
    if (MATCH_ALL(row)) return false;
    if (NAME_LIST_RE.test(row)) return namesOf(row).every((name) => matchers.some((m) => matcherFires(m, name)));
    return matchers.includes(row);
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
                    // Exec form names the script in `args` (build-marketplace.mts launch); shell form in the command line.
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
