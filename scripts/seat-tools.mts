#!/usr/bin/env node
// THE SEATS' TOOL LINES ARE GENERATED (2026-10-14, the user's ruling after the seat-listing probe). The dispatcher lists
// every enabled seat as `- <plugin>:<seat>: <description> (Tools: <tools>)` in every session's first call, the `tools:`
// value verbatim - and 92% of the 44 seats' 21.5K characters there were MCP tool names, each repeating a 41-55
// character `mcp__plugin_<n>_<n>__` prefix. A whole-server grant (`mcp__<server>`, code.claude.com/docs/en/sub-agents)
// is listed as written, never expanded, and `disallowedTools` is not listed at all (measured live on a plugin seat and
// a plugin server, 2026-10-14) - so each seat now grants one `mcp__plugin_<n>_<n>` per server and removes the tools of
// that server it must not hold, which leaves every seat's effective tool set exactly what it was.
//
// meta/seat-tools.json is the one home of what each seat holds, in short form, in the order it is listed:
//   `Read`              a built-in tool
//   `<server>:<tool>`   one tool of a stack MCP server (`alfred-memory:memory_store`)
//   `<server>:*`        every tool of that server, today's and a later pin's
//   `<server>:!<tool>`  ... except this one (only beside `<server>:*`)
// A server named tool by tool is granted whole and every other tool its pinned list holds (meta/mcp-tools.json) is
// removed - so a tool a pin bump adds reaches no such seat until the file names it. The seat file's `tools:` and
// `disallowedTools:` lines are this script's output: `--write` rewrites them, lint check 63 fails on a drift.
//   node scripts/seat-tools.mts            report drift (exit 1 on any)
//   node scripts/seat-tools.mts --write    rewrite the seats' two lines from meta/seat-tools.json
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

interface ServerIntent { tools: string[]; all: boolean; except: string[] }
type Pins = Record<string, { tools?: string[]; version?: unknown } | undefined>;
type Intent = Record<string, unknown[]>;
interface Generated { tools: string; disallowed: string; errors: string[] }
interface Lines { tools: string; disallowed: string }
interface DriftOptions { intent?: Intent; pins?: Pins; dir?: string }

const require = createRequire(import.meta.url);

const ROOT = path.join(import.meta.dirname, '..');
const AGENTS_DIR = path.join(ROOT, 'stack', 'agents');
export const INTENT_FILE = path.join(ROOT, 'meta', 'seat-tools.json');
const TOOLS_FILE = path.join(ROOT, 'meta', 'mcp-tools.json');

// A browser engine's plugin serves the one pinned browser server (lint-mcp-tools.mts judges it the same way).
export const roleOf = (server: string): string => (/^(?:chrome|msedge|firefox|webkit)-control$/.test(server) ? 'browser' : server);
const grantOf = (server: string): string => `mcp__plugin_${server}_${server}`;
const toolOf = (server: string, tool: string): string => `${grantOf(server)}__${tool}`;

// THE ONE LIFT of the 2.10.1 ruling (the user, 2026-12-10, 'Read-only grant'): a seat may hold serena's navigation tools,
// the tools of `jobs.navigation` in meta/tool-adapters.json, as exact names in the registered-name spelling, `mcp__<server>__<tool>`, the spelling of a
// server the user registered under its own name. The grant is a no-op where serena is absent or registered otherwise.
// Serena is never granted whole, and no other server or serena tool is.
export const REGISTERED_SERVER = 'serena';
const ADAPTERS_FILE = path.join(ROOT, 'meta', 'tool-adapters.json');
const registeredToolOf = (tool: string): string => `mcp__${REGISTERED_SERVER}__${tool}`;
export function navigationTools(file: string = ADAPTERS_FILE): string[]
{
    const adapters = JSON.parse(fs.readFileSync(file, 'utf8')) as { types?: Record<string, { jobs?: Record<string, string[]> } | undefined> };
    return adapters.types?.[REGISTERED_SERVER]?.jobs?.navigation ?? [];
}
export const navigationGrants = (file?: string): string[] => navigationTools(file).map(registeredToolOf);

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as { servers?: Pins; seats?: Intent };
const loadPins = (): Pins => (readJson(TOOLS_FILE).servers || {});
export const loadIntent = (): Intent => (readJson(INTENT_FILE).seats || {});

// One seat's intent, parsed: built-ins in order, and per server either the named tools or `*` with its exceptions.
export function parseIntent(seat: string, tokens: unknown[])
{
    const order: { builtin?: string; server?: string }[] = [];
    const servers = new Map<string, ServerIntent>();
    const errors: string[] = [];
    for (const raw of tokens)
    {
        const token = String(raw).trim();
        const at = token.indexOf(':');
        if (at < 0) { order.push({ builtin: token }); continue; }
        const server = token.slice(0, at);
        const tool = token.slice(at + 1);
        if (!servers.has(server)) { servers.set(server, { tools: [], all: false, except: [] }); order.push({ server }); }
        const s = servers.get(server) as ServerIntent;
        if (tool === '*') s.all = true;
        else if (tool.startsWith('!')) s.except.push(tool.slice(1));
        else s.tools.push(tool);
    }
    for (const [server, s] of servers)
    {
        if (s.all && s.tools.length) errors.push(`${seat}: ${server} is granted whole (*) and tool by tool - name one or the other`);
        if (!s.all && s.except.length) errors.push(`${seat}: ${server}:!${s.except[0]} needs ${server}:* beside it`);
    }
    return { order, servers, errors };
}

// The two frontmatter lines a seat's intent produces, plus what kept it from producing them.
export function generate(seat: string, tokens: unknown[], pins: Pins = loadPins()): Generated
{
    const { order, servers, errors } = parseIntent(seat, tokens);
    const tools: string[] = [];
    const disallowed: string[] = [];
    for (const item of order)
    {
        if (item.builtin) { tools.push(item.builtin); continue; }
        const server = item.server as string;
        const s = servers.get(server) as ServerIntent;
        if (server === REGISTERED_SERVER)
        {
            const navigation = navigationTools();
            if (s.all || s.except.length) { errors.push(`${seat}: ${server} is never granted whole - name its navigation tools one by one`); continue; }
            for (const tool of s.tools)
                if (navigation.includes(tool)) tools.push(registeredToolOf(tool));
                else errors.push(`${seat}: ${server}:${tool} is not a navigation tool of ${server} (meta/tool-adapters.json jobs.navigation) - a seat holds those only`);
            continue;
        }
        const pinnedRow = pins[roleOf(server)];
        const pinned = pinnedRow && pinnedRow.tools;
        if (!Array.isArray(pinned)) { errors.push(`${seat}: ${server} has no pinned tool list in meta/mcp-tools.json, so its other tools cannot be removed - run node scripts/refresh-mcp-pins.mts --write`); continue; }
        for (const tool of [...s.tools, ...s.except])
            if (!pinned.includes(tool)) errors.push(`${seat}: ${server} has no tool '${tool}' at its pin (meta/mcp-tools.json)`);
        tools.push(grantOf(server));
        const removed = s.all ? s.except : pinned.filter((t) => !s.tools.includes(t));
        for (const tool of removed) disallowed.push(toolOf(server, tool));
    }
    return { tools: tools.join(', '), disallowed: disallowed.join(', '), errors };
}

// What a seat file's two lines GRANT, resolved against the pinned lists: the proof that a rewrite kept every seat's
// tools. An exact name is itself; a whole-server grant (`mcp__x` or `mcp__x__*`) is every pinned tool of x; the
// removals are taken out after.
export function effectiveTools(toolsLine: unknown, disallowedLine: unknown, pins: Pins = loadPins()): Set<string>
{
    const split = (line: unknown): string[] => String(line || '').split(',').map((t) => t.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    const out = new Set<string>();
    for (const t of split(toolsLine))
    {
        const m = /^mcp__plugin_([A-Za-z0-9.-]+)_([A-Za-z0-9.-]+)(?:__(\*))?$/.exec(t);
        const pinnedRow = m && pins[roleOf(m[2] as string)];
        const pinned = pinnedRow && pinnedRow.tools;
        if (m && Array.isArray(pinned)) for (const tool of pinned) out.add(toolOf(m[2] as string, tool));
        else out.add(t);
    }
    for (const t of split(disallowedLine)) out.delete(t);
    return out;
}

const lineRe = (key: string): RegExp => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm');
function frontmatterOf(text: string): string
{
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    return m ? (m[1] as string) : '';
}
export function linesOf(text: string): Lines
{
    const fm = frontmatterOf(text);
    return { tools: (lineRe('tools').exec(fm) || [])[1] || '', disallowed: (lineRe('disallowedTools').exec(fm) || [])[1] || '' };
}

// A seat file with its two lines replaced: `disallowedTools:` sits right after `tools:`, and goes when nothing is removed.
export function rewrite(text: string, want: Lines): string
{
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const end = lines.indexOf('---', 1);
    if (lines[0] !== '---' || end < 0) throw new Error('no frontmatter');
    const head = lines.slice(1, end).filter((l) => !/^disallowedTools:/.test(l));
    const at = head.findIndex((l) => /^tools:/.test(l));
    if (at < 0) throw new Error('no tools: line');
    head.splice(at, 1, `tools: ${want.tools}`, ...(want.disallowed ? [`disallowedTools: ${want.disallowed}`] : []));
    return ['---', ...head, ...lines.slice(end)].join(eol);
}

// Every seat whose file differs from its intent, every seat with no intent row, and every row with no seat.
export function drift({ intent = loadIntent(), pins = loadPins(), dir = AGENTS_DIR }: DriftOptions = {}): string[]
{
    const out: string[] = [];
    const seats = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
    for (const seat of seats)
    {
        if (!intent[seat]) { out.push(`stack/agents/${seat}.md has no row in meta/seat-tools.json - add what it holds there, then run node scripts/seat-tools.mts --write`); continue; }
        const want = generate(seat, intent[seat], pins);
        for (const e of want.errors) out.push(`meta/seat-tools.json: ${e}`);
        if (want.errors.length) continue;
        const have = linesOf(fs.readFileSync(path.join(dir, `${seat}.md`), 'utf8'));
        if (have.tools !== want.tools || have.disallowed !== want.disallowed)
            out.push(`stack/agents/${seat}.md: its tools: / disallowedTools: lines differ from meta/seat-tools.json - the lines are generated: edit the json, then run node scripts/seat-tools.mts --write`);
    }
    for (const seat of Object.keys(intent))
        if (!seats.includes(seat)) out.push(`meta/seat-tools.json names '${seat}', which has no stack/agents/${seat}.md`);
    return out;
}

export function writeAll({ intent = loadIntent(), pins = loadPins(), dir = AGENTS_DIR }: DriftOptions = {})
{
    let changed = 0;
    const errors: string[] = [];
    for (const [seat, tokens] of Object.entries(intent))
    {
        const file = path.join(dir, `${seat}.md`);
        if (!fs.existsSync(file)) { errors.push(`no stack/agents/${seat}.md`); continue; }
        const want = generate(seat, tokens, pins);
        if (want.errors.length) { errors.push(...want.errors); continue; }
        const text = fs.readFileSync(file, 'utf8');
        const next = rewrite(text, want);
        if (next !== text) { fs.writeFileSync(file, next); changed += 1; }
    }
    return { changed, errors };
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    const run = <T,>(fn: () => T): T =>
    {
        try { return fn(); }
        catch (err) { console.error(`seat-tools: meta/seat-tools.json or meta/mcp-tools.json could not be read (${(err as Error).message})`); process.exit(1); }
    };
    if (process.argv.includes('--write'))
    {
        const { changed, errors } = run(writeAll);
        for (const e of errors) console.error(`seat-tools: ${e}`);
        console.log(`seat-tools: ${changed} seat file(s) rewritten`);
        process.exit(errors.length ? 1 : 0);
    }
    const found = run(drift);
    for (const f of found) console.log(f);
    console.log(found.length ? `seat-tools: ${found.length} finding(s)` : 'seat-tools: every seat matches meta/seat-tools.json');
    process.exit(found.length ? 1 : 0);
}
