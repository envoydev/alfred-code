// The two floor lines under the rules table: what the install always sends (the pathless rules and the project instructions), and
// what the enabled plugins add - the stack's own share counted by `derive-state.js --floor`, every other enabled plugin by its
// skill, command and agent descriptions plus the literal text its SessionStart and SubagentStart hooks inject.
import path from 'node:path';
import { exists, read, sizeOf } from './effects.mts';
import { frontmatter } from './markdown.mts';
import { failure } from './text.mts';
import type { Ctx, HookTable, PluginRow } from './types.mts';
import { accountDir } from '../core/account-dir.mts';
import { isDirectory, sortedNamesIn } from '../core/disk-reads.mts';

const tokens = (chars: number): string => (chars / 4000).toFixed(1);

function alwaysOn(root: string): string
{
    const dir = path.join(root, '.claude', 'rules');
    const rules = sortedNamesIn(dir).filter((f) => /^alfred-.*\.md$/.test(f)).map((f) => path.join(dir, f));
    const files = [...rules, ...['AGENTS.md', path.join('.claude', 'AGENTS.md'), 'CLAUDE.md', path.join('.claude', 'CLAUDE.md')].map((f) => path.join(root, f))];
    const bytes = files.reduce((n, f) => n + sizeOf(f), 0);
    return `always-on floor: ${bytes} chars (~${tokens(bytes)}k tokens) across ${rules.length} pathless rules + project instructions - re-sent on every message and prepended to every subagent dispatch`;
}

const markdown = (dir: string, deep: boolean): string[] => sortedNamesIn(dir).flatMap((n) =>
{
    const file = path.join(dir, n);
    if (isDirectory(file)) return deep ? markdown(file, true) : [];
    return n.endsWith('.md') && exists(file) ? [file] : [];
});

// The hook table of a plugin: `hooks/hooks.json`, and the `hooks` key of `.claude-plugin/plugin.json` (an inline table, or a path to one).
function hookTables(home: string): { tables: HookTable[]; unreadable: boolean }
{
    const tables: HookTable[] = [];
    let unreadable = false;
    const take = (value: unknown): void =>
    {
        const table = value && typeof value === 'object' && (value as { hooks?: unknown }).hooks && typeof (value as { hooks?: unknown }).hooks === 'object' ? (value as { hooks: object }).hooks : value;
        if (table && typeof table === 'object') tables.push(table as HookTable);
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
    if (home === '' || !exists(home)) return { chars: 0, subagent: 0, unknown: true };
    const files = hooksOnly ? [] : [
        ...sortedNamesIn(path.join(home, 'skills')).map((n) => path.join(home, 'skills', n, 'SKILL.md')),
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
            for (const group of Array.isArray(events[event]) ? events[event] : [])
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
    const account = path.join(accountDir(ctx.env), 'settings.json');
    const settings = [account, path.join('.claude', 'settings.json'), path.join('.claude', 'settings.local.json')]
        .filter((f) => exists(path.isAbsolute(f) ? f : path.join(ctx.root, f))).flatMap((f) => ['--settings', f]);
    const got = ctx.go(ctx.script('scripts/derive-state.js', '--floor', '--plugins', entries.join(','), '--skills-dir', path.join('.claude', 'skills'), '--agents-dir', path.join('.claude', 'agents'), ...settings));
    if (got.why || got.status !== 0) return `plugin floor: unavailable - ${got.why || failure(got)}`;
    let stack: { chars?: number; entries?: string[] };
    try { stack = JSON.parse(got.out); } catch { return 'plugin floor: unavailable - the stack count printed no JSON'; }
    const covered = new Set(stack.entries ?? []);
    let chars = stack.chars ?? 0;
    let subagent = 0;
    const unknown: string[] = [];
    // The core's descriptions are in the stack count; its hooks are not.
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
