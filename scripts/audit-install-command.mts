#!/usr/bin/env node
// THE INSTALL AUDIT - a read-only pass over an install's OWN agent config: what the stack or the user
// wired into this project (.mcp.json, the project settings files, AGENTS.md / CLAUDE.md), never the project's
// code. Advisory: it prints rows, fixes nothing and always exits 0 - /alfred-code:validate pastes
// the table and asks at most once.
//
//   node scripts/audit-install.js [<projectRoot>] [--json]
//
// A plugin-route install writes no .mcp.json and no hook wiring of its own; its servers and hooks
// are GENERATED into the marketplace, pinned and timed out there, and the lint holds them. What is
// left to audit is what a person, or the copy route, put into the project.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import jsonFile from './install/json-file.js';
import { SECRET_SHAPE, PEM_PRIVATE } from './credential-shapes.mts';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { parseJson } = jsonFile;
const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./audit-install.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

interface Row
{
    severity: string;
    where: string;
    finding: string;
    fix: string;
}
interface Server
{
    command?: unknown;
    args?: unknown;
}
interface HookEntry
{
    type?: unknown;
    timeout?: unknown;
    command?: unknown;
}
interface HookGroup
{
    hooks?: unknown;
}
interface Config
{
    mcpServers?: Record<string, Server | null>;
    permissions?: { allow?: unknown[] };
    hooks?: Record<string, unknown>;
}

// Unpinned on purpose: it must match the ng the workspace itself resolves. The stack stopped
// shipping it in 2.0.0, and the add-back line the retirement prints registers it unpinned.
const UNPINNED_OK = new Set(['angular-cli']);
const LAUNCHERS = new Set(['npx', 'uvx', 'bunx', 'pnpm']);
// The flag that names the package outright, per launcher; else the first positional is it.
const PACKAGE_FLAGS: Record<string, string[]> = { npx: ['-p', '--package'], uvx: ['--from'], bunx: ['-p', '--package'], pnpm: [] };
// Flags whose VALUE is not the package - `uvx --with numpy --from pkg==1 bin` launches pkg.
const VALUE_FLAGS = new Set(['--with', '--python', '-p', '--package', '--from', '--index-url', '--exclude-newer']);
const WIDE_SHELL = /^(Bash|PowerShell)(\((\*|:\*|\*:\*)\))?$/;
const SPLICES_INPUT = /\$\{?(tool_input|file_path|command)\b/i;

function readJson(root: string, rel: string, rows: Row[]): Config | null
{
    const p = path.join(root, rel);
    if (!fs.existsSync(p)) return null;
    try { return parseJson(fs.readFileSync(p, 'utf8')); }
    catch
    {
        rows.push({ severity: 'medium', where: rel, finding: `${rel} is unreadable`, fix: 'repair the JSON by hand' });
        return null;
    }
}

// The package a stdio server launches, or null when the command is no package launcher.
function launchedPackage(server: Server): string | null
{
    let command = String(server.command || '');
    let args = ((server.args || []) as unknown[]).map(String);
    // The Windows copy route spells npx through cmd: `cmd /c npx -y <pkg>`.
    if (/^cmd(\.exe)?$/i.test(command) && /^\/c$/i.test(args[0] || '')) { command = args[1] || ''; args = args.slice(2); }
    const tool = path.basename(command).replace(/\.(cmd|exe)$/i, '');
    if (!LAUNCHERS.has(tool)) return null;
    if (tool === 'pnpm')
    {
        if (args[0] !== 'dlx') return null;
        args = args.slice(1);
    }
    for (const flag of PACKAGE_FLAGS[tool] ?? [])
    {
        const i = args.indexOf(flag);
        if (i >= 0 && args[i + 1]) return args[i + 1] as string;
        const joined = args.find((a) => a.startsWith(`${flag}=`));
        if (joined) return joined.slice(flag.length + 1);
    }
    for (let i = 0; i < args.length; i++)
    {
        const arg = args[i] as string;
        if (VALUE_FLAGS.has(arg)) { i++; continue; }
        if (!arg.startsWith('-')) return arg;
    }
    return null;
}

// '@1.2.3' / '@v2' after the package name, or a PEP 508 '==1.2'. A dist-tag ('@latest', '@next')
// names no version, so it is as unpinned as no suffix at all.
function isPinned(spec: string): boolean
{
    const bare = spec.replace(/^@/, '');
    const at = bare.lastIndexOf('@');
    if (at > 0 && /\d/.test(bare.slice(at + 1))) return true;
    return /==\s*\d/.test(bare);
}

export function audit(root: string): Row[]
{
    const rows: Row[] = [];
    const mcp = readJson(root, '.mcp.json', rows);
    for (const [name, server] of Object.entries((mcp && mcp.mcpServers) || {}))
    {
        if (UNPINNED_OK.has(name)) continue;
        if (server && server.args !== undefined && !Array.isArray(server.args))
        {
            rows.push({ severity: 'medium', where: '.mcp.json', finding: `.mcp.json: mcp server ${name} has an unreadable shape (args is not a list)`, fix: 'repair the entry by hand' });
            continue;
        }
        const pkg = launchedPackage(server || {});
        if (pkg && !isPinned(pkg))
            rows.push({ severity: 'high', where: '.mcp.json', finding: `mcp server ${name} launches an unpinned package`, fix: 'pin it to a version, or re-run the stack update' });
    }
    for (const rel of ['.claude/settings.json', '.claude/settings.local.json'])
    {
        const s = readJson(root, rel, rows);
        if (!s) continue;
        for (const grant of (s.permissions && s.permissions.allow) || [])
        {
            if (WIDE_SHELL.test(String(grant)))
                rows.push({ severity: 'high', where: rel, finding: `permissions.allow holds an unrestricted shell grant: ${grant}`, fix: 'narrow it to the commands actually needed' });
        }
        for (const groups of Object.values(s.hooks || {}))
        {
            for (const group of (Array.isArray(groups) ? groups : []) as (HookGroup | null)[])
            {
                if (group && group.hooks !== undefined && !Array.isArray(group.hooks))
                {
                    rows.push({ severity: 'medium', where: rel, finding: `${rel}: a hook group has an unreadable shape (hooks is not a list)`, fix: 'repair the wiring by hand' });
                    continue;
                }
                for (const entry of ((group && group.hooks) || []) as unknown[])
                {
                    if (!entry || typeof entry !== 'object')
                    {
                        rows.push({ severity: 'medium', where: rel, finding: `${rel}: a hook entry has an unreadable shape (not an object)`, fix: 'repair the wiring by hand' });
                        continue;
                    }
                    const h = entry as HookEntry;
                    if (h.type !== 'command') continue;
                    if (!h.timeout)
                        rows.push({ severity: 'medium', where: rel, finding: `a hook wiring has no timeout (600s default): ${String(h.command)}`, fix: 'add "timeout": 10' });
                    if (SPLICES_INPUT.test(String(h.command)))
                        rows.push({ severity: 'high', where: rel, finding: `a hook command interpolates tool input into a shell string: ${String(h.command)}`, fix: 'read the payload from stdin inside the script' });
                }
            }
        }
    }
    // R171: an old start-folder settings.local.json that sets autoMemoryDirectory (Claude Code 2.1.211+ keeps the file at
    // the repository root); a walk that throws adds no row.
    try
    {
        const layout = require(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'layout.js')) as typeof import('../stack/hooks/layout.js');
        const rel = (p: string): string => path.relative(root, p).split(path.sep).join('/');
        const { staleTracked } = require(path.join(import.meta.dirname, 'install', 'memory-dir.mts')) as typeof import('./install/memory-dir.mts');
        // @ts-expect-error - layout.js infers `tracked` as `() => boolean` from its default; type it `(file: string) => boolean` there to remove this
        for (const x of layout.staleLocalMemoryFiles(layout.gitTopOf(root) || root, { tracked: staleTracked }).found)
            rows.push(x.rootSets
                ? { severity: 'medium', where: rel(x.file), finding: `${rel(x.file)} sets autoMemoryDirectory, which Claude Code 2.1.211+ ignores while ${rel(x.rootFile)} sets its own`, fix: `remove the key from ${rel(x.file)}` }
                : { severity: 'medium', where: rel(x.file), finding: `${rel(x.file)} sets autoMemoryDirectory, which Claude Code 2.1.211+ reads only while ${rel(x.rootFile)} sets none and the write guard never trusts`, fix: `move the key into ${rel(x.rootFile)}` });
    }
    catch { /* no row */ }
    for (const rel of ['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md', '.mcp.json', '.claude/settings.json'])
    {
        const p = path.join(root, rel);
        if (!fs.existsSync(p)) continue;
        const text = fs.readFileSync(p, 'utf8');
        // The row names the FILE only: echoing the match would leak the credential into the report.
        if (SECRET_SHAPE.test(text) || PEM_PRIVATE.test(text))
            rows.push({ severity: 'high', where: rel, finding: `${rel} holds a credential-shaped literal`, fix: 'move it to the account settings env and rotate it' });
    }
    return rows;
}

// A pipe inside a cell would split the markdown row.
const cell = (s: unknown): string => String(s).replace(/\|/g, '\\|');

if (IS_MAIN)
{
    const argv = process.argv.slice(2);
    const rows = audit(path.resolve(argv.find((a) => !a.startsWith('--')) || '.'));
    if (argv.includes('--json')) console.log(JSON.stringify(rows, null, 2));
    else if (!rows.length) console.log('install audit: nothing to report');
    else
    {
        console.log('| Severity | Where | Finding | Fix |\n|---|---|---|---|');
        for (const r of rows) console.log(`| ${cell(r.severity)} | ${cell(r.where)} | ${cell(r.finding)} | ${cell(r.fix)} |`);
    }
}
