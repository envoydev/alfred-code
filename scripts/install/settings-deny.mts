// The seat deny rows and the MCP deny list.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, stringifyLike } from './json-file.mts';
import { BRAND } from './brand.mts';
import type { Log, Report, Settings } from './settings-types.mts';
import { readSettings, putFile } from './settings-files.mts';
import { isPlainObject } from '../core/values.mts';

// The seat an `Agent(<core>:<seat>)` deny row names, else undefined.
export const seatOfDenyRow = (entry: unknown): string | undefined => (new RegExp(`^Agent\\(${BRAND.core}:([A-Za-z0-9_-]+)\\)$`).exec(String(entry)) || [])[1];
// Takes out of `permissions.deny`, in place, each `Agent(<core>:<seat>)` row whose seat is one of `seatNames`, said in one
// line per file. Any other row - another plugin's, a seat this release never shipped, a rule of the user's - is left as it is.
// `tidy`: a list or a `permissions` object this left empty goes too (the team's settings.json, where the stack made it).
export function removeSeatDenies(permissions: unknown, seatNames: string[], label: string, log: Log, { tidy = false, report = null }: { tidy?: boolean, report?: Report | null } = {}): boolean
{
    if (!isPlainObject(permissions) || !Array.isArray(permissions.deny) || !seatNames.length) return false;
    const names = new Set<string | undefined>(seatNames);
    const gone: unknown[] = [];
    for (let i = permissions.deny.length - 1; i >= 0; i--)
        if (names.has(seatOfDenyRow(permissions.deny[i]))) gone.unshift(...permissions.deny.splice(i, 1));
    if (!gone.length) return false;
    if (report) for (const row of gone) report.remove('deny', seatOfDenyRow(row));
    log(`  ${label}: agent deny rows removed (a seat is a project copy now, not a plugin item): ${gone.map(seatOfDenyRow).join(', ')}`);
    if (tidy && !permissions.deny.length) delete permissions.deny;
    return true;
}

// The `deniedMcpServers` `{ serverName }` rows of this scope's own settings file (settings.local.json at local scope,
// settings.json at project scope). While the stack shipped MCP servers it wrote them to switch off a server registered
// at a broader scope; the installer now only lifts them. Never rely on one as a block: the lists whose match blocks a
// server are managed settings, user settings and `--settings` (code.claude.com/docs/en/managed-mcp, 'How a server is
// evaluated'). `add` and `lift` are names; only an entry naming exactly `{ serverName: <name> }` is lifted, so a
// row of the user's own shape stays. `why` is the lift's reason in its line. Returns `{ added, lifted }` as written, or null
// when the file could not be read or written, or its list is not a list (said once, nothing changed).
export function applyMcpDeny({ file, add = [], lift = [], why = 'picked again', log = () => {}, note = () => {} }: { file: string, add?: string[], lift?: string[], why?: string, log?: Log, note?: Log }): { added: string[], lifted: string[] } | null
{
    if (!add.length && !lift.length) return { added: [], lifted: [] };
    const label = path.basename(file);
    let data: Settings;
    let fileText;
    try { ({ data, text: fileText } = readSettings(file)); }
    catch (err) { note(`${(err as Error).message} - no deniedMcpServers entry was written there`); return null; }
    const had = data.deniedMcpServers;
    if (had !== undefined && !Array.isArray(had)) { note(`${label}: deniedMcpServers is not a list - left as it is, and no MCP server is switched off through it`); return null; }
    const list = had || [];
    const ours = (row: unknown, name: string): boolean => isPlainObject(row) && Object.keys(row).length === 1 && row.serverName === name;
    const added: string[] = [];
    const lifted: string[] = [];
    const lines: string[] = [];
    for (const name of lift)
    {
        const at = list.findIndex((row) => ours(row, name));
        if (at < 0) continue;
        list.splice(at, 1);
        lifted.push(name);
        lines.push(`  ${label}: deniedMcpServers - ${name} (${why})`);
    }
    let grew = false;
    for (const name of add)
    {
        if (!list.some((row) => ours(row, name))) { list.push({ serverName: name }); grew = true; lines.push(`  ${label}: deniedMcpServers + ${name} (dropped here - its broader-scope registration stays for everyone else)`); }
        added.push(name);
    }
    // A re-run that finds every entry in place writes nothing.
    if (!grew && !lifted.length) return { added, lifted };
    if (list.length) data.deniedMcpServers = list;
    else delete data.deniedMcpServers;
    try
    {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        putFile(file, stringifyLike(data, formatOf(fileText)));
    }
    catch (err) { note(`${label}: deniedMcpServers could not be changed (${(err as Error).message}) - make the file writable; the next run tries again`); return null; }
    for (const line of lines) log(line);
    return { added, lifted };
}
