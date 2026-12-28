// awareness-probes.mts - the `claude` probes: the CLI run from the project root, the key a project path is compared by, and the plugin listing checked against the settings.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { ClaudeProbe, PluginRow } from './awareness-types.mts';
import { PLUGIN_LIST_TIMEOUT_MS } from './awareness-source-constants.mts';
import { statOf } from './awareness-io.mts';
import { crossCheckPlugins, pluginRowsOf } from './awareness-listings.mts';
import { settingsPluginState } from './awareness-routing.mts';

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

// A project path as the listing's `projectPath` is compared: a Windows drive path case-blind, separators and a trailing
// one folded (`c:\WINDOWS\...` and `C:/Windows/.../` are one folder - the file system says so), a POSIX one through
// realpath and case-exact. Audit 2026-10-11 SD07, session 5e550100: a case-exact compare dropped the project's own row
// and the refresh wrote that drop into the always-on rule. A copy of the installer's plugins-routes.mts projectKey (this script
// ships without the installer); path-key.test.mts runs one table through both.
// listing-key: a drive-letter path case-folded, any other path its real path with its case kept - the plugin listing's own compare (bug 5 of the complexity audit, Task 5's probe).
export function projectKey(p: unknown, platform: string = process.platform): string
{
    const s = String(p);
    const real = (native: boolean) => { try { return native ? fs.realpathSync.native(s) : fs.realpathSync(s); } catch { return null; } };
    if (/^[A-Za-z]:[\\/]/.test(s)) return path.win32.resolve(platform === 'win32' ? real(true) || real(false) || s : s).replace(/\\/g, '/').toLowerCase();
    return (real(false) || path.resolve(s)).split(path.sep).join('/');
}

export function parsePluginList(out: string, projectRoot: string, { platform = process.platform }: { platform?: string } = {}): PluginRow[]
{
    return pluginRowsOf(out, projectKey(projectRoot, platform), (p) => projectKey(p, platform));
}

// The plugin probe, parsed, checked against the settings, and the Plugins line it gives - one home, read by the
// inventory and by --verify, so the rule and its check say the same thing.
export function probePlugins(projectRoot: string)
{
    const probe = claude(['plugin', 'list', '--json'], PLUGIN_LIST_TIMEOUT_MS, projectRoot);
    const parsed = probe.ok ? parsePluginList(probe.out, projectRoot) : [];
    const checked = probe.ok ? crossCheckPlugins(parsed, settingsPluginState(projectRoot)) : { rows: [], flags: [] };
    return { probe, parsed, checked, line: checked.rows.map((p) => `${p.name} (${p.state})`).join(', ') || 'none' };
}
