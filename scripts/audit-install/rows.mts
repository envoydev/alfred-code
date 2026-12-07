// The rows of the install audit, built from what effects.mts read, and the text the command prints (scripts/audit-install/).
import path from 'node:path';
import { SECRET_SHAPE, PEM_PRIVATE } from '../credential-shapes.mts';
import { launchedPackage, isPinned } from './launch.mts';
import { CELL_PIPE, COMMAND_HOOK, DEFAULT_ROOT, ESCAPED_PIPE, FLAG, JSON_INDENT, MCP_FILE, NOTHING_TO_REPORT, SEVERITY, SPLICES_INPUT, TABLE_HEAD, UNPINNED_OK, WIDE_SHELL } from './constants.mts';
import type { AuditArgs, JsonObject, Row, StaleMemoryFile } from './types.mts';

export const isJsonObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
// Object.entries and Object.values of anything else give no entry a row is built from.
const entriesOf = (value: unknown): object => (typeof value === 'object' && value !== null ? value : {});

export const unreadableRow = (rel: string): Row => ({ severity: SEVERITY.medium, where: rel, finding: `${rel} is unreadable`, fix: 'repair the JSON by hand' });

export function mcpRows(mcp: JsonObject | null): Row[]
{
    const rows: Row[] = [];
    for (const [name, entry] of Object.entries(entriesOf(mcp && mcp.mcpServers)))
    {
        if (UNPINNED_OK.has(name)) continue;
        const server = isJsonObject(entry) ? entry : {};
        if (server.args !== undefined && !Array.isArray(server.args))
        {
            rows.push({ severity: SEVERITY.medium, where: MCP_FILE, finding: `${MCP_FILE}: mcp server ${name} has an unreadable shape (args is not a list)`, fix: 'repair the entry by hand' });
            continue;
        }
        const pkg = launchedPackage(server);
        if (pkg && !isPinned(pkg))
            rows.push({ severity: SEVERITY.high, where: MCP_FILE, finding: `mcp server ${name} launches an unpinned package`, fix: 'pin it to a version, or re-run the stack update' });
    }
    return rows;
}

// The grants and the hook wiring of one settings file.
export function settingsRows(rel: string, settings: JsonObject): Row[]
{
    const rows: Row[] = [];
    const allow = isJsonObject(settings.permissions) ? settings.permissions.allow : undefined;
    if (allow && !Array.isArray(allow))
        rows.push({ severity: SEVERITY.medium, where: rel, finding: `${rel}: permissions.allow has an unreadable shape (not a list)`, fix: 'repair the entry by hand' });
    for (const grant of Array.isArray(allow) ? allow : [])
    {
        if (WIDE_SHELL.test(String(grant)))
            rows.push({ severity: SEVERITY.high, where: rel, finding: `permissions.allow holds an unrestricted shell grant: ${String(grant)}`, fix: 'narrow it to the commands actually needed' });
    }
    for (const groups of Object.values(entriesOf(settings.hooks)))
    {
        for (const group of Array.isArray(groups) ? groups : [])
        {
            const hooks: unknown = isJsonObject(group) ? group.hooks : undefined;
            if (hooks !== undefined && !Array.isArray(hooks))
            {
                rows.push({ severity: SEVERITY.medium, where: rel, finding: `${rel}: a hook group has an unreadable shape (hooks is not a list)`, fix: 'repair the wiring by hand' });
                continue;
            }
            for (const entry of Array.isArray(hooks) ? hooks : [])
            {
                if (typeof entry !== 'object' || entry === null)
                {
                    rows.push({ severity: SEVERITY.medium, where: rel, finding: `${rel}: a hook entry has an unreadable shape (not an object)`, fix: 'repair the wiring by hand' });
                    continue;
                }
                if (!isJsonObject(entry) || entry.type !== COMMAND_HOOK) continue;
                if (!entry.timeout)
                    rows.push({ severity: SEVERITY.medium, where: rel, finding: `a hook wiring has no timeout (600s default): ${String(entry.command)}`, fix: 'add "timeout": 10' });
                if (SPLICES_INPUT.test(String(entry.command)))
                    rows.push({ severity: SEVERITY.high, where: rel, finding: `a hook command interpolates tool input into a shell string: ${String(entry.command)}`, fix: 'read the payload from stdin inside the script' });
            }
        }
    }
    return rows;
}

const relativeTo = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/');

// R171: an old start-folder settings.local.json that sets autoMemoryDirectory (Claude Code 2.1.211+ keeps the file at
// the repository root).
export function memoryRows(found: readonly StaleMemoryFile[], root: string): Row[]
{
    return found.map((stale) =>
    {
        const file = relativeTo(root, stale.file);
        const rootFile = relativeTo(root, stale.rootFile);
        return stale.rootSets
            ? { severity: SEVERITY.medium, where: file, finding: `${file} sets autoMemoryDirectory, which Claude Code 2.1.211+ ignores while ${rootFile} sets its own`, fix: `remove the key from ${file}` }
            : { severity: SEVERITY.medium, where: file, finding: `${file} sets autoMemoryDirectory, which Claude Code 2.1.211+ reads only while ${rootFile} sets none and the write guard never trusts`, fix: `move the key into ${rootFile}` };
    });
}

// The row names the FILE only: echoing the match would leak the credential into the report.
export const secretRow = (rel: string, text: string): Row | null => (SECRET_SHAPE.test(text) || PEM_PRIVATE.test(text)
    ? { severity: SEVERITY.high, where: rel, finding: `${rel} holds a credential-shaped literal`, fix: 'move it to the account settings env and rotate it' }
    : null);

export const parseArgs = (argv: readonly string[]): AuditArgs => ({ root: argv.find((arg) => !arg.startsWith(FLAG.prefix)) || DEFAULT_ROOT, asJson: argv.includes(FLAG.json) });

const cell = (text: string): string => text.replace(CELL_PIPE, ESCAPED_PIPE);

// The lines the command prints: the rows as JSON, the all-clear, or a markdown table.
export function reportLines(rows: readonly Row[], asJson: boolean): string[]
{
    if (asJson) return [JSON.stringify(rows, null, JSON_INDENT)];
    if (!rows.length) return [NOTHING_TO_REPORT];
    return [TABLE_HEAD, ...rows.map((row) => `| ${cell(row.severity)} | ${cell(row.where)} | ${cell(row.finding)} | ${cell(row.fix)} |`)];
}
