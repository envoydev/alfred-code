// The one file of the install audit that touches the outside world (scripts/audit-install/): it reads the project's
// agent config files and walks for old start-folder settings files, hands what it read to rows.mts, and prints.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseJson } from '../install/json-file.mts';
import { mcpRows, memoryRows, secretRow, settingsRows, unreadableRow } from './rows.mts';
import { MCP_FILE, SECRET_SCAN_FILES, SETTINGS_FILES } from './constants.mts';
import type { Row } from './types.mts';
import { isPlainObject } from '../core/values.mts';

const require = createRequire(import.meta.url);

// The parsed file, null when it is absent; an unreadable one adds its row and reads as absent.
function readConfig(root: string, rel: string, rows: Row[]): unknown
{
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) return null;
    try { return parseJson(fs.readFileSync(file, 'utf8')); }
    catch
    {
        rows.push(unreadableRow(rel));
        return null;
    }
}

// Loaded at the call, inside the try: the audit is advisory and always exits 0, so a hooks tree without the walk, or a
// walk that throws, adds no row.
function staleMemoryRows(root: string): Row[]
{
    try
    {
        const layout = require(path.join(import.meta.dirname, '..', '..', 'stack', 'hooks', 'layout.mts')) as typeof import('../../stack/hooks/layout.mts');
        const { staleTracked } = require(path.join(import.meta.dirname, '..', 'install', 'memory-dir-steps.mts')) as typeof import('../install/memory-dir-steps.mts');
        return memoryRows(layout.staleLocalMemoryFiles(layout.gitTopOf(root) || root, { tracked: staleTracked }).found, root);
    }
    catch { return []; }
}

// Every finding of the project at `root`, in the order the table prints them.
export function audit(root: string): Row[]
{
    const rows: Row[] = [];
    const mcp = readConfig(root, MCP_FILE, rows);
    rows.push(...mcpRows(isPlainObject(mcp) ? mcp : null));
    for (const rel of SETTINGS_FILES)
    {
        const settings = readConfig(root, rel, rows);
        if (isPlainObject(settings)) rows.push(...settingsRows(rel, settings));
    }
    rows.push(...staleMemoryRows(root));
    for (const rel of SECRET_SCAN_FILES)
    {
        const file = path.join(root, rel);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
        const row = secretRow(rel, fs.readFileSync(file, 'utf8'));
        if (row) rows.push(row);
    }
    return rows;
}

export function printLines(lines: readonly string[]): void
{
    for (const line of lines) console.log(line);
}
