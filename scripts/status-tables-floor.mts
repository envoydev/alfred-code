// The two floor lines under the rules table: what the install always sends (the pathless rules and the project instructions), and
// what the enabled plugins add - the stack's own share counted by `derive-state.js --floor`, every other enabled plugin by its
// skill, command and agent descriptions plus the literal text its SessionStart and SubagentStart hooks inject.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { frontmatter, names, read, type Ctx, type PluginRow } from './status-tables-context.mts';

const tokens = (chars: number): string => (chars / 4000).toFixed(1);

function alwaysOn(root: string): string
{
    const dir = path.join(root, '.claude', 'rules');
    const rules = names(dir).filter((f) => /^alfred-.*\.md$/.test(f)).map((f) => path.join(dir, f));
    const files = [...rules, ...['AGENTS.md', path.join('.claude', 'AGENTS.md'), 'CLAUDE.md', path.join('.claude', 'CLAUDE.md')].map((f) => path.join(root, f))];
    const bytes = files.reduce((n, f) => { try { return n + fs.statSync(f).size; } catch { return n; } }, 0);
    return `always-on floor: ${bytes} chars (~${tokens(bytes)}k tokens) across ${rules.length} pathless rules + project instructions - re-sent on every message and prepended to every subagent dispatch`;
}

const markdown = (dir: string, deep: boolean): string[] => names(dir).flatMap((n) =>
{
    const file = path.join(dir, n);
    try { return fs.statSync(file).isDirectory() ? (deep ? markdown(file, true) : []) : n.endsWith('.md') ? [file] : []; }
    catch { return []; }
});

// The hook table of a plugin: `hooks/hooks.json`, and the `hooks` key of `.claude-plugin/plugin.json` (an inline table, or a path to one).
function hookTables(home: string): { tables: Record<string, { hooks?: { type?: string; command?: string }[] }[]>[]; unreadable: boolean }
{
    const tables: Record<string, { hooks?: { type?: string; command?: string }[] }[]>[] = [];
    let unreadable = false;
    const take = (value: unknown): void =>
    {
        const table = value && typeof value === 'object' && (value as { hooks?: unknown }).hooks && typeof (value as { hooks?: unknown }).hooks === 'object' ? (value as { hooks: object }).hooks : value;
        if (table && typeof table === 'object') tables.push(table as Record<string, { hooks?: { type?: string; command?: string }[] }[]>);
    };
    const file = read(path.join(home, 'hooks', 'hooks.json'));
    if (file !== null) { try { take(JSON.parse(file)); } catch { unreadable = true; } }
    const manifest = read(path.join(home, '.claude-plugin', 'plugin.json'));
    if (manifest !== null)
    {
        try
        {
            const declared = (JSON.parse(manifest) as { hooks?: unknown }).hooks;
            for (const entry of Array.isArray(declared) ? declared : declared === undefined ? [] : [declared])
            {
                if (typeof entry !== 'string') { take(entry); continue; }
                const text = read(path.join(home, entry));
                if (text === null) { unreadable = true; continue; }
                try { take(JSON.parse(text)); } catch { unreadable = true; }
            }
        }
        catch { unreadable = true; }
    }
    return { tables, unreadable };
}

// One plugin's share: description characters (unless `hooksOnly`, the core's, whose copies derive-state counts), the literal text its
// SessionStart and SubagentStart hooks inject, and whether any injection is computed (a `node` launch with args, an unreadable file).
function pluginShare(row: PluginRow, hooksOnly: boolean): { chars: number; subagent: number; unknown: boolean }
{
    const home = row.installPath;
    if (home === '' || !fs.existsSync(home)) return { chars: 0, subagent: 0, unknown: true };
    const files = hooksOnly ? [] : [
        ...fs.existsSync(path.join(home, 'skills')) ? names(path.join(home, 'skills')).map((n) => path.join(home, 'skills', n, 'SKILL.md')) : [],
        ...markdown(path.join(home, 'commands'), true), ...markdown(path.join(home, 'agents'), false),
    ];
    let chars = 0;
    for (const f of files)
    {
        const fm = frontmatter(read(f));
        if (fm['disable-model-invocation'] !== 'true') chars += (fm.description ?? '').length;
    }
    let subagent = 0;
    const found = hookTables(home);
    let unknown = found.unreadable;
    for (const events of found.tables)
        for (const event of ['SessionStart', 'SubagentStart'])
            for (const group of Array.isArray(events[event]) ? events[event] as { hooks?: { type?: string; command?: string }[] }[] : [])
                for (const hook of group.hooks ?? [])
                {
                    const command = (hook.command ?? '').trim();
                    if (command === '') continue;
                    const literal = /^(?:echo|printf)\s+(["'])([\s\S]*)\1$/.exec(command)?.[2];
                    const file = /^cat\s+"?\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)"?$/.exec(command)?.[1];
                    const size = literal !== undefined ? literal.length : file !== undefined ? (read(path.join(home, file)) ?? '').length : null;
                    if (size === null) { unknown = true; continue; }
                    chars += size;
                    if (event === 'SubagentStart') subagent += size;
                }
    return { chars, subagent, unknown };
}

function pluginFloor(ctx: Ctx): string
{
    const listing = ctx.plugins();
    if (listing === null) return 'plugin floor: plugin CLI unavailable - skipped';
    const core = ctx.core();
    const enabled = listing.filter((r) => r.enabled);
    const entries = enabled.filter((r) => core.key !== '' && r.market === core.key).map((r) => r.id);
    const account = path.join(ctx.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const settings = [account, path.join('.claude', 'settings.json'), path.join('.claude', 'settings.local.json')]
        .filter((f) => fs.existsSync(path.isAbsolute(f) ? f : path.join(ctx.root, f))).flatMap((f) => ['--settings', f]);
    const got = ctx.go(ctx.script('scripts/derive-state.js', '--floor', '--plugins', entries.join(','), '--skills-dir', path.join('.claude', 'skills'), '--agents-dir', path.join('.claude', 'agents'), ...settings));
    if (got.why || got.status !== 0) return `plugin floor: unavailable - ${got.why || got.err.trim().split(/\r?\n/)[0] || `exit ${got.status}`}`;
    let stack: { chars?: number; entries?: string[] };
    try { stack = JSON.parse(got.out); } catch { return 'plugin floor: unavailable - the stack count printed no JSON'; }
    const covered = new Set(stack.entries ?? []);
    let chars = stack.chars ?? 0;
    let subagent = 0;
    const unknown: string[] = [];
    // The core's descriptions are in the stack count; its hooks are not (status.md:197-199).
    const seen = new Set<string>();
    for (const row of enabled.filter((r) => !seen.has(r.name) && seen.add(r.name)))
    {
        const share = pluginShare(row, covered.has(row.name));
        chars += share.chars;
        subagent += share.subagent;
        if (share.unknown) unknown.push(row.name);
    }
    const named = unknown.length ? ` (a computed or unreadable injection, counted as unknown: ${unknown.join(', ')})` : '';
    return `plugin floor: ${chars} chars (~${tokens(chars)}k tokens) across ${enabled.length} enabled plugins - ${subagent} of it per SUBAGENT as well${named}`;
}

export const floorBundle = (ctx: Ctx): string[] => [alwaysOn(ctx.root), pluginFloor(ctx)];
