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

// One other plugin's share: description characters, the literal hook text, and whether any injection is computed.
function pluginShare(row: PluginRow): { chars: number; subagent: number; unknown: boolean }
{
    const home = row.installPath;
    if (home === '' || !fs.existsSync(home)) return { chars: 0, subagent: 0, unknown: true };
    const files = [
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
    let unknown = false;
    const config = read(path.join(home, 'hooks', 'hooks.json'));
    if (config !== null)
    {
        let events: Record<string, { hooks?: { type?: string; command?: string }[] }[]> = {};
        try { events = (JSON.parse(config) as { hooks?: typeof events }).hooks ?? {}; } catch { unknown = true; }
        for (const event of ['SessionStart', 'SubagentStart'])
            for (const group of events[event] ?? [])
                for (const hook of group.hooks ?? [])
                {
                    const command = (hook.command ?? '').trim();
                    const literal = /^(?:echo|printf)\s+(["'])([\s\S]*)\1$/.exec(command)?.[2];
                    const file = /^cat\s+"?\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)"?$/.exec(command)?.[1];
                    const size = literal !== undefined ? literal.length : file !== undefined ? (read(path.join(home, file)) ?? '').length : null;
                    if (size === null) { unknown = true; continue; }
                    chars += size;
                    if (event === 'SubagentStart') subagent += size;
                }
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
    for (const row of enabled.filter((r) => !covered.has(r.name)))
    {
        const share = pluginShare(row);
        chars += share.chars;
        subagent += share.subagent;
        if (share.unknown) unknown.push(row.name);
    }
    const named = unknown.length ? ` (a computed or unreadable injection, counted as unknown: ${unknown.join(', ')})` : '';
    return `plugin floor: ${chars} chars (~${tokens(chars)}k tokens) across ${enabled.length} enabled plugins - ${subagent} of it per SUBAGENT as well${named}`;
}

export const floorBundle = (ctx: Ctx): string[] => [alwaysOn(ctx.root), pluginFloor(ctx)];
