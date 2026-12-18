// awareness-probes.mts - the `claude` probes: the live MCP list, the plugin list and the check of one against the settings.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { ClaudeProbe, ListedPlugin, McpRow, PluginRow, PluginSetting, PluginState } from './awareness-types.mts';
import { statOf } from './awareness-io.mts';
import { settingsPluginState } from './awareness-routing.mts';

// ---------------------------------------------------------------- the CLI probes

// Run from the project root: `plugin list` reports `enabled` for the directory it runs in, and `mcp list` reads that
// directory's project scope - a run with `--project` elsewhere would otherwise read the caller's folder.
export function claude(args: string[], timeoutMs: number, cwd?: string): ClaudeProbe
{
    const r = spawnSync(`claude ${args.join(' ')}`, { shell: true, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, ...(cwd && statOf(cwd) ? { cwd } : {}) });
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') return { ok: false, reason: `timed out at ${Math.round(timeoutMs / 1000)}s` };
    if (r.signal) return { ok: false, reason: `killed (${r.signal})` };
    const out = `${r.stdout || ''}`;
    if (r.error || r.status === 127 || (!out.trim() && /not found|not recognized/i.test(`${r.stderr || ''}`))) return { ok: false, reason: 'CLI absent' };
    if (r.status !== 0 && !out.trim()) return { ok: false, reason: `exit ${r.status}` };
    return { ok: true, out };
}

// Order matters: the CLI's failure row reads `Failed to connect`, so a connected-first test would
// report a dead server as live - the one claim in this block nothing downstream can catch.
const mcpState = (s: string): string => (/fail|error|refus|timed out/i.test(s) ? 'failed'
    : /disabl/i.test(s) ? 'disabled'
        : /connect/i.test(s) ? 'connected'
            : (s.replace(/[^\x20-\x7E]/g, '').trim() || 'unknown'));

// `claude mcp list` prints `<name>: <target> - <state>`. The name may carry spaces (a connector
// reaching the session from the account or the harness), and those rows are the whole reason the
// file alone is not the inventory - a run that read `.mcp.json` only wrote 'no issue-tracker
// connector is registered' while 41 of that connector's tools were live in the same session.
export function parseMcpList(out: string): McpRow[]
{
    const rows: McpRow[] = [];
    for (const line of out.split(/\r?\n/))
    {
        const t = line.trim();
        if (!t || /^Checking MCP server/i.test(t)) continue;
        const m = /^(\S.*?):[ \t]+(.*)$/.exec(t);
        if (!m) continue;
        const rest = m[2] as string;
        const dash = rest.lastIndexOf(' - ');
        rows.push({ name: (m[1] as string).trim(), state: mcpState(dash > -1 ? rest.slice(dash + 3) : '') });
    }
    return rows;
}

// A project path as the listing's `projectPath` is compared: a Windows drive path case-blind, separators and a trailing
// one folded (`c:\WINDOWS\...` and `C:/Windows/.../` are one folder - the file system says so), a POSIX one through
// realpath and case-exact. Audit 2026-10-11 SD07, session 5e550100: a case-exact compare dropped the project's own row
// and the refresh wrote that drop into the always-on rule. A copy of the installer's plugins-command.mts projectKey (this script
// ships without the installer); path-key.test.mts runs one table through both.
// listing-key: a drive-letter path case-folded, any other path its real path with its case kept - the plugin listing's own compare (bug 5 of the complexity audit, Task 5's probe).
export function projectKey(p: unknown, platform: string = process.platform): string
{
    const s = String(p);
    const real = (native: boolean) => { try { return native ? fs.realpathSync.native(s) : fs.realpathSync(s); } catch { return null; } };
    if (/^[A-Za-z]:[\\/]/.test(s)) return path.win32.resolve(platform === 'win32' ? real(true) || real(false) || s : s).replace(/\\/g, '/').toLowerCase();
    return (real(false) || path.resolve(s)).split(path.sep).join('/');
}
// The install scopes, narrowest first: a plugin at several is decided by its narrowest row here, as enabledPlugins
// precedence decides it (local over project over user). A row naming no scope ranks by its projectPath.
const SCOPES = ['local', 'project', 'user', 'managed'];
const scopeRank = (row: PluginState): number => (row.scope && SCOPES.includes(row.scope) ? SCOPES.indexOf(row.scope) : (row.projectPath ? 1 : 2));
// `enabled` is a boolean on every CLI that prints --json; anything else is no answer, never 'enabled' (5e550022: the
// first row that passed the path filter decided, and a non-false value read as enabled).
const stateOf = (enabled: unknown): string => (enabled === true ? 'enabled' : enabled === false ? 'disabled' : 'unclear');

export function parsePluginList(out: string, projectRoot: string, { platform = process.platform }: { platform?: string } = {}): PluginRow[]
{
    const here = projectKey(projectRoot, platform);
    const byName = new Map<string, PluginState>();
    const skipped = new Map<string, number>();
    let rows: ListedPlugin[] | null = null;
    try
    {
        const data = JSON.parse(out);
        rows = Array.isArray(data) ? data : (data && Array.isArray(data.installed) ? data.installed : null);
    }
    catch { rows = null; }
    if (rows)
    {
        for (const e of rows)
        {
            if (!e || typeof e !== 'object') continue;
            const name = String(e.id || e.name || '').split('@')[0];
            if (!name) continue;
            // The listing is machine-global: a row carrying another repo's projectPath is a sibling's.
            if (e.projectPath && projectKey(String(e.projectPath), platform) !== here) { skipped.set(name, (skipped.get(name) || 0) + 1); continue; }
            // `mcpServers` is on the rows of a plugin that declares a server, keyed by server name.
            const servers = e.mcpServers && typeof e.mcpServers === 'object' && !Array.isArray(e.mcpServers) ? Object.keys(e.mcpServers) : null;
            const row = { state: stateOf(e.enabled), enabled: e.enabled, installPath: e.installPath ? String(e.installPath) : null, servers,
                scope: e.scope ? String(e.scope) : null, projectPath: e.projectPath ? String(e.projectPath) : null };
            const prev = byName.get(name);
            if (!prev || scopeRank(row) < scopeRank(prev)) byName.set(name, row);
        }
        for (const [name, row] of byName) row.skipped = skipped.get(name) || 0;
    }
    else
    {
        // An older CLI without --json prints blocks: `❯ <name>@<marketplace>` then `Status: <word>`.
        // It names no installPath, so a plugin-covered inventory cannot be read off it.
        let name: string | null = null;
        for (const line of out.split(/\r?\n/))
        {
            const head = /^\s*\S?\s*([A-Za-z0-9_.-]+)@[A-Za-z0-9_.-]+\s*$/.exec(line);
            if (head) { name = head[1] as string; if (!byName.has(name)) byName.set(name, { state: 'enabled', installPath: null }); continue; }
            const st = /^\s*Status:\s*\S?\s*([A-Za-z]+)/.exec(line);
            if (st && name) byName.set(name, { state: (st[1] as string).toLowerCase(), installPath: null });
        }
    }
    return [...byName].map(([name, row]) => ({ name, ...row })).sort((a, b) => a.name.localeCompare(b.name));
}

// The deciding row per plugin, said: its scope and whose path, and how many other projects' rows were skipped - so a
// state on the Plugins line is a read row, never an inference (5e550022, 5e550100).
export const decidingRow = (p: PluginRow): string => `${p.name}: ${p.state} - row ${p.scope || 'no scope'}${p.projectPath ? ', this project\'s path' : ', no projectPath'}`
    + `${p.skipped ? `; ${p.skipped} other project row(s) skipped` : ''}`;

// The plugin rows checked against what the settings say (local over project over user, `enabledPlugins`), so a
// disagreement prints as one instead of the CLI's word alone: a row whose state the settings contradict, or whose
// `enabled` is no boolean, is `state unclear: CLI <x> / settings <y>`; a plugin THIS project's settings enable that no
// row for this path carries is listed as exactly that (5e550100: csharp-lsp vanished from the rule with no row at all).
// Each one is a FLAG line. No commas inside a state: the Plugins line is comma-separated.
export function crossCheckPlugins(rows: PluginRow[], settings: Map<string, PluginSetting>): { rows: PluginRow[]; flags: string[] }
{
    const flags: string[] = [];
    const out = rows.map((p): PluginRow =>
    {
        const s = settings.get(p.name);
        const said = s ? `${s.on ? 'enabled' : 'disabled'} in ${s.file}` : 'none';
        if (p.state === 'unclear' || (s && p.state !== (s.on ? 'enabled' : 'disabled') && (p.state === 'enabled' || p.state === 'disabled')))
        {
            const cli = p.state === 'unclear' ? `enabled=${JSON.stringify(p.enabled)}` : p.state;
            flags.push(`${p.name}: the CLI row says ${cli}, the settings say ${said} - state unclear, read neither as the answer`);
            return { ...p, state: `state unclear: CLI ${cli} / settings ${said}` };
        }
        return p;
    });
    for (const [name, s] of settings)
    {
        if (!s.on || !s.own || out.some((p) => p.name === name)) continue;
        const where = s.file.startsWith('managed-settings') ? s.file : `.claude/${s.file}`;
        out.push({ name, state: `enabled in ${where} - no CLI row for this path`, installPath: null, servers: null });
        flags.push(`${name}: ${where} enables it, and \`claude plugin list\` has no row for this path - installed for another project only, or not at all`);
    }
    return { rows: out.sort((a, b) => a.name.localeCompare(b.name)), flags };
}

// The plugin probe, parsed, checked against the settings, and the Plugins line it gives - one home, read by the
// inventory and by --verify, so the rule and its check say the same thing.
export function probePlugins(projectRoot: string)
{
    const probe = claude(['plugin', 'list', '--json'], 30000, projectRoot);
    const parsed = probe.ok ? parsePluginList(probe.out, projectRoot) : [];
    const checked = probe.ok ? crossCheckPlugins(parsed, settingsPluginState(projectRoot)) : { rows: [], flags: [] };
    return { probe, parsed, checked, line: checked.rows.map((p) => `${p.name} (${p.state})`).join(', ') || 'none' };
}
// `name (state)` entries of a Plugins line, as a map; a state never holds a comma, so the split is exact.
export const pluginEntries = (line: unknown): Map<string, string> => new Map(String(line).split(/,\s+(?=[^,()]+\s\()/).map((e) => /^(.+?)\s\((.*)\)$/.exec(e.trim())).filter((m): m is RegExpExecArray => m !== null).map((m): [string, string] => [m[1] as string, m[2] as string]));
