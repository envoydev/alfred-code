// THE MCP VERSION PINS - resolved deliberately, never during an install.
//
// Until Phase 6 the installer asked npm and PyPI for `latest` on every run and wrote the answer
// into .mcp.json, so two installs a week apart silently ran different server code from the same
// stack release. A plugin entry is static JSON in the marketplace, so there is no install-time step
// to ask in - and that is the better contract anyway: a pin moves when someone commits a move.
//
//   node scripts/refresh-mcp-pins.mts            # report what would change, write nothing
//   node scripts/refresh-mcp-pins.mts --write    # resolve and write meta/mcp-pins.json and meta/mcp-tools.json
//   node scripts/refresh-mcp-pins.mts --write --only mobile-control   # resolve the named npm rows alone
//
// `--only <name>[,<name>]` resolves and lists the named servers and keeps every other pin, tool list and the
// `refreshed` day as committed - how a server joins the catalog without moving the others. A uvx (PyPI) row is
// refused there: its pin must not be newer than the shared cut-off, which only a whole refresh moves.
//
// AN NPM ROW'S OWN DAY (audit 2026-10-14, PL4). An npx package pins only its top version, and its dependencies' caret
// ranges float, so its launcher holds npm to `npm_config_before=<day>T23:59:59Z` - npx honours it for the whole tree
// (measured on npm 11.6.1). The shared `refreshed` day cannot serve there: an --only pin is newer than it, and npm
// refuses an exact version published after `before` (ETARGET). So every npm row the run checked carries its own
// `refreshed` (today), and a row it kept or could not reach keeps the day it had.
//
// Offline or a dead registry is NOT a failure: the row keeps the pin it had, and the report says
// which ones could not be checked. A row that never resolved carries `null`, which the generator
// reads as 'ship unpinned' - the same fallback the installer had.
//
// THE SERENA GATE (R7). The record's add-back line launches serena with its own upstream `claude-code` context, and
// meta/tool-adapters.json's serena row lists the tools that context turns off (`off`) and records the upstream file's
// sha256 (`upstream`), so the table lists what that server serves. A later serena could change the context, so a
// navigation bump goes through only when the new release's claude-code.yml hashes the same; otherwise the pin stays, the
// report says REFUSED and the run exits 1 - re-check the row's `off` list against the new context, record its hash,
// and refresh again.
//
// THE TOOL LISTS (M31). --write also records each pinned server's tool names in meta/mcp-tools.json, which the adapter
// table folds in - the known server types' tools. The stack ships no server since 2026-10-24, so no check holds a
// shipped spelling to a list any more. A server this machine cannot list keeps its committed list (NOT CHECKED).
// A navigation tool absent from the committed list prints '!! navigation: new tool <name>': the claude-code.yml
// hash proves the context file, not that serena added no editing tool.
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import * as client from '../stack/skills/capture-preferences/scripts/mcp-client.mts';

interface PackageSpec { registry: 'npm' | 'pypi'; package: string; spelling: string }
interface Advisories { checked?: string; critical: number; high: number; total: number }
// One server's row of meta/mcp-pins.json.
interface PinRow { package: string; registry: string; spelling: string; version: string | null; refreshed?: string | undefined; advisories?: Advisories | undefined }
interface PinsFile { note?: string; refreshed: string | null; pins: Record<string, PinRow> }
interface ServerTools { version: string | null; tools: string[] }
interface ReleaseFile { yanked?: boolean; requires_python?: string | null }
// The part of PyPI's `/pypi/<package>/json` this file reads.
interface PypiJson { info?: { version: string }; releases?: Record<string, ReleaseFile[]> }
type Gate = { ok: true; note?: string } | { ok: false; why: string };
// The seams `main` takes, each defaulting to the real thing.
interface Deps
{
    npmLatest: (pkg: string) => string | null;
    pypiLatest: (pkg: string, python?: string) => string | null;
    upstreamContext: (version: string) => string | null;
    listTools: (name: string, row: Pick<PinRow, 'version'> | null | undefined, options?: { cutoff?: string }) => Promise<string[] | null>;
    npmAudit: (pkg: string, version: string, before: string) => Advisories | null;
    log: (line: string) => void;
    pinsFile: string;
    toolsFile: string;
    adaptersFile: string;
    today: () => string;
}

const require = createRequire(import.meta.url);

// The Python a server's pin is resolved against (the launchers' own until 2.10.1 retired them): 3.13, and a server whose
// pinned release needs a newer one its own minor. The dependency cut-off is the pins file's own `refreshed` day, spelled
// as that day's last second in RFC 3339 (docs.astral.sh/uv/concepts/resolution); '' for a missing or malformed day.
const PYTHON = '3.13';
const SERVER_PYTHON: Record<string, string> = { 'windows-control': '3.14' };
const pythonFor = (server: string): string => SERVER_PYTHON[server] || PYTHON;
const excludeNewerOf = (refreshed: unknown): string => (/^\d{4}-\d{2}-\d{2}$/.test(String(refreshed || '')) ? `${refreshed}T23:59:59Z` : '');

const REPO = path.join(import.meta.dirname, '..');
const PINS = path.join(REPO, 'meta', 'mcp-pins.json');
const TOOLS = path.join(REPO, 'meta', 'mcp-tools.json');
const ADAPTERS = path.join(REPO, 'meta', 'tool-adapters.json');
const CONTEXT_IN_WHEEL = 'serena/resources/config/contexts/claude-code.yml';
export const UPSTREAM_LINE = /^serena-agent (\S+) claude-code\.yml sha256 ([0-9a-f]{64})$/;

// registry: how to ask, and the spelling the pin takes inside the server's own command line.
export const PACKAGES: Record<string, PackageSpec> = {
    'browser':    { registry: 'npm',  package: '@playwright/mcp',       spelling: '@<v>' },
    'alfred-navigation': { registry: 'pypi', package: 'serena-agent',   spelling: '@<v>' },
    // The memory pin is spelled '==<v>' INSIDE the extras brackets ('mcp-memory-service[sqlite]==<v>'),
    // not '@<v>' like the others, which have no extras suffix to sit next to.
    'alfred-memory': { registry: 'pypi', package: 'mcp-memory-service', spelling: '==<v>' },
    'windows-control': { registry: 'pypi', package: 'windows-mcp',      spelling: '==<v>' },
    'macos-control':   { registry: 'pypi', package: 'macos-mcp',        spelling: '==<v>' },
    'mobile-control':  { registry: 'npm',  package: 'appium-mcp',       spelling: '@<v>' },
};

function npmLatest(pkg: string): string | null
{
    try
    {
        const out = rt.execCommand('npm', ['view', pkg, 'version'],
            { encoding: 'utf8', timeout: 30000, env: { ...process.env, npm_config_fetch_timeout: '15000' } });
        return out.trim() || null;
    }
    catch { return null; }
}

// Audit 2026-10-21 mcps T1-3 (ruling M-A2): an npm row's whole tree, audited at its pin and the cut-off it launches
// with - report only, never a refusal (appium-mcp 1.97.1 resolves 20 critical advisories its upstream pins, and no newer
// release exists to move to). --write records the count on the row as `advisories`, which the
// mobile launcher named until 2.10.1. Null when npm cannot resolve or audit the tree.
export function npmAudit(pkg: string, version: string, before: string): Advisories | null
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-audit-'));
    try
    {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'pin-audit', private: true, dependencies: { [pkg]: version } }));
        const opts = { cwd: dir, encoding: 'utf8' as const, timeout: 180000, env: { ...process.env, npm_config_fetch_timeout: '15000' } };
        const lock = rt.spawnCommand('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', `--before=${before}`], opts);
        if (lock.status !== 0) return null;
        // `npm audit` exits non-zero whenever it finds one, so the JSON is read whatever the status
        const v: Record<string, number | undefined> = JSON.parse(rt.spawnCommand('npm', ['audit', '--json'], opts).stdout || '{}').metadata.vulnerabilities;
        return { critical: v.critical || 0, high: v.high || 0, total: v.total || 0 };
    }
    catch { return null; }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Does a `requires_python` specifier admit this Python? `x.y` against the clauses PyPI carries (>=, >,
// <, <=, ==, !=, ~=, a trailing .* on == / !=). A clause it cannot read admits - the launch says so.
const vparts = (v: unknown): number[] => String(v).split('.').map((n) => Number.parseInt(n, 10) || 0);
function vcmp(a: unknown, b: unknown): number
{
    const x = vparts(a);
    const y = vparts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
}
export function admits(spec: string | null | undefined, python: string): boolean
{
    for (const clause of String(spec || '').split(',').map((c) => c.trim()).filter(Boolean))
    {
        const m = /^(~=|==|!=|>=|<=|>|<)\s*([0-9][0-9.]*)(\.\*)?$/.exec(clause);
        if (!m) continue;
        const [, op = '', want = '', star] = m;
        const head = star ? vparts(python).slice(0, vparts(want).length).join('.') : python;
        const c = vcmp(head, want);
        const table: Record<string, boolean> = { '>=': c >= 0, '>': c > 0, '<=': c <= 0, '<': c < 0, '==': c === 0, '!=': c !== 0,
            '~=': c >= 0 && vcmp(vparts(python).slice(0, vparts(want).length - 1).join('.'), vparts(want).slice(0, -1).join('.')) === 0 };
        if (!table[op]) return false;
    }
    return true;
}

// The newest FINAL release, not yanked, that the server's pinned Python can install - each uvx server
// starts on the interpreter pythonFor names for it (3.14 for windows-control, 3.13 for the rest),
// so a pin past its floor fails at launch. null when no release qualifies: the row keeps its committed pin.
export function newestFor(json: PypiJson | null | undefined, python: string): string | null
{
    const releases = (json && json.releases) || {};
    const ok = Object.entries(releases)
        .filter(([v]) => /^[0-9]+(\.[0-9]+)*$/.test(v))
        .filter(([, files]) => files.length && files.every((f) => !f.yanked) && admits(files[0]?.requires_python, python))
        .map(([v]) => v)
        .sort(vcmp);
    return ok.at(-1) ?? null;
}

function pypiLatest(pkg: string, python = PYTHON): string | null
{
    try
    {
        const out = rt.execCommand('curl', ['-fsSL', '--max-time', '20', `https://pypi.org/pypi/${pkg}/json`],
            { encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
        return newestFor(JSON.parse(out), python);
    }
    catch { return null; }
}

// An npm row's own cut-off day (the header): `{ refreshed }` from `row` when it holds a day, else nothing. A PyPI row has none.
const ownDay = (spec: PackageSpec, row: { refreshed?: string | undefined } | null | undefined): { refreshed?: string | undefined } => (spec.registry === 'npm' && row && /^\d{4}-\d{2}-\d{2}$/.test(String(row.refreshed || '')) ? { refreshed: row.refreshed } : {});

export function readPins(file = PINS): PinsFile
{
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { return { note: '', refreshed: null, pins: {} }; }
}

// --- a wheel's files, read straight from PyPI (no pip, no unzip) ------------------------------------------
// A wheel is a zip: the central directory at its end names each entry, its method (0 stored, 8 deflated), sizes
// and local header. Enough for a py3 wheel; zip64 archives are not read (a wheel past 4GB is not one of ours).
export function zipEntries(buf: Buffer, want: (name: string) => boolean): Record<string, string>
{
    let end = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
    if (end < 0) return {};
    const count = buf.readUInt16LE(end + 10);
    let at = buf.readUInt32LE(end + 16);
    const out: Record<string, string> = {};
    for (let n = 0; n < count && buf.readUInt32LE(at) === 0x02014b50; n += 1)
    {
        const method = buf.readUInt16LE(at + 10);
        const size = buf.readUInt32LE(at + 20);
        const nameLen = buf.readUInt16LE(at + 28);
        const extra = buf.readUInt16LE(at + 30);
        const comment = buf.readUInt16LE(at + 32);
        const local = buf.readUInt32LE(at + 42);
        const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
        at += 46 + nameLen + extra + comment;
        if (!want(name)) continue;
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + size);
        out[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    }
    return out;
}

function wheelFiles(pkg: string, version: string | null | undefined, want: (name: string) => boolean): Record<string, string> | null
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-wheel-'));
    try
    {
        const meta: { urls?: { packagetype: string; filename: string; url: string }[] } = JSON.parse(rt.execCommand('curl', ['-fsSL', '--max-time', '20', `https://pypi.org/pypi/${pkg}/${version}/json`],
            { encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024 }));
        const wheel = (meta.urls || []).find((u) => u.packagetype === 'bdist_wheel' && /-py3-none-any\.whl$/.test(u.filename));
        if (!wheel) return null;
        const file = path.join(dir, wheel.filename);
        rt.execCommand('curl', ['-fsSL', '--max-time', '120', '-o', file, wheel.url], { timeout: 150000 });
        return zipEntries(fs.readFileSync(file), want);
    }
    catch { return null; }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// serena-agent's own claude-code.yml at a version, or null when it cannot be read.
function upstreamContext(version: string): string | null
{
    const files = wheelFiles('serena-agent', version, (name) => name === CONTEXT_IN_WHEEL);
    return files && typeof files[CONTEXT_IN_WHEEL] === 'string' ? files[CONTEXT_IN_WHEEL] : null;
}

const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

// R7: may the navigation pin move from `was` to `now`? Only when the new release's claude-code.yml is the file the
// serena adapter row's `off` list was checked against (its `upstream` field's sha256).
export function serenaGate({ was, now, adaptersFile = ADAPTERS, fetch = upstreamContext }: { was: string | null; now: string | null; adaptersFile?: string; fetch?: (version: string) => string | null }): Gate
{
    if (!now || now === was) return { ok: true };
    let recorded: RegExpExecArray | null = null;
    try { recorded = UPSTREAM_LINE.exec(String(((JSON.parse(fs.readFileSync(adaptersFile, 'utf8')).types || {}).serena || {}).upstream || '')); } catch { /* unreadable: no record */ }
    const rel = "meta/tool-adapters.json's serena row";
    if (!recorded) return { ok: false, why: `${rel} records no upstream sha256 (its 'upstream': 'serena-agent <v> claude-code.yml sha256 <hex>' field)` };
    const text = fetch(now);
    if (typeof text !== 'string') return { ok: false, why: `serena-agent ${now}'s claude-code.yml could not be read - nothing checked it against ${rel}` };
    const [, recordedVersion = '', recordedHash = ''] = recorded;
    const hash = sha256(text);
    if (hash === recordedHash) return { ok: true, note: `its claude-code.yml is unchanged since ${recordedVersion}` };
    return { ok: false, why: `serena-agent ${now}'s claude-code.yml is not the one ${rel} was checked against (${recordedVersion}, sha256 ${recordedHash.slice(0, 12)}; now ${hash.slice(0, 12)}) - re-check its off list against it, record the new upstream field, and refresh again` };
}

// --- the tool lists ----------------------------------------------------------------------------------------
// One MCP exchange, initialize then tools/list, through the client the tools capture ships with
// (stack/skills/capture-preferences/scripts/mcp-client.mts); the names, or null on any failure or the timeout. The
// pinned servers start through the installer's own Windows-safe spawn.
function stdioTools(command: string, args: string[], { env = process.env, timeoutMs = 240000 }: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<string[] | null>
{
    return client.listStdio(command, args, { env, timeoutMs, spawn: (bin, argv, opts) => rt.spawnCommandAsync(bin, argv, opts) as ChildProcessWithoutNullStreams }).then((r) => (r.ok ? r.tools.map((t) => t.name) : null));
}

function httpTools(url: string): Promise<string[] | null>
{
    return client.listHttp(url, { timeoutMs: 30000 }).then((r) => (r.ok ? r.tools.map((t) => t.name) : null));
}

const DESKTOP_TOOL = /@mcp\.tool\(\s*name\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g;

// Each pinned server's tool names, at the pin and the release cut-off: serena's own full list, the stdio servers'
// tools/list (the browser with every optional capability on), the hosted documentation server's tools/list, and
// the desktop servers' `@mcp.tool(name=...)` names read from the wheel - they run only on their own OS. mobile-control's
// tools/list needs no device: its session tool connects only when called. appium_ai is left out - it registers only
// with AI_VISION_ENABLED=true and a vision API key, which the stack never sets.
export async function listTools(name: string, row: Pick<PinRow, 'version'> | null | undefined, { cutoff = '' }: { cutoff?: string } = {}): Promise<string[] | null>
{
    const v = row && row.version;
    const cut = cutoff ? ['--exclude-newer', cutoff] : [];
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-tools-'));
    try
    {
        if (name === 'alfred-navigation')
        {
            const out = rt.execCommand('uvx', ['--python', PYTHON, ...cut, '--from', `serena-agent@${v}`, 'serena', 'tools', 'list', '--all', '-q'],
                { encoding: 'utf8', timeout: 600000, env: { ...process.env, SERENA_HOME: path.join(scratch, 'home') } });
            const names = out.split('\n').map((l) => l.trim()).filter((l) => /^[a-z][a-z0-9_]*$/.test(l));
            return names.length ? names : null;
        }
        if (name === 'alfred-memory')
            return await stdioTools('uvx', ['--python', PYTHON, ...cut, '--with', 'numpy', '--from', `mcp-memory-service[sqlite]==${v}`, 'memory', 'server'],
                { env: { ...process.env, MCP_MEMORY_STORAGE_BACKEND: 'sqlite_vec', MCP_MEMORY_SQLITE_PATH: path.join(scratch, 'memory.db') } });
        if (name === 'browser')
            return await stdioTools('npx', ['-y', `@playwright/mcp@${v}`, '--caps', 'vision,pdf,devtools', '--headless', '--isolated', '--output-dir', scratch]);
        if (name === 'alfred-documentation') return await httpTools('https://mcp.context7.com/mcp');
        if (name === 'mobile-control')
            return await stdioTools('npx', ['-y', `appium-mcp@${v}`], { env: { ...process.env, NO_UI: 'true', ALLOW_REMOTE_APP_URLS: 'false',
                SCREENSHOTS_DIR: scratch, PAGE_SOURCES_DIR: scratch, AI_VISION_ENABLED: 'false' } });
        if (name === 'windows-control' || name === 'macos-control')
        {
            const spec = PACKAGES[name];
            const files = spec ? wheelFiles(spec.package, v, (f) => f.endsWith('.py')) : null;
            const names = files ? [...new Set(Object.values(files).flatMap((t) => [...t.matchAll(DESKTOP_TOOL)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]))))] : [];
            return names.length ? names : null;
        }
        return null;
    }
    catch { return null; }
    finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

const NOTE = 'The MCP runtime versions the generated plugin entries pin to, and (refreshed) the day that is the uvx servers\' dependency cut-off: each starts with --exclude-newer <refreshed>T23:59:59Z, so the whole tree is fixed, not only the top package. An npm row carries its own refreshed day, the npx servers\' cut-off (npm_config_before=<day>T23:59:59Z), since an --only pin is newer than the shared day. Refreshed deliberately with `node scripts/refresh-mcp-pins.mts --write`, never during an install or by hand - a pin newer than the cut-off would not resolve. A null version ships unpinned.';

// The servers with a tool list: every pinned package plus the hosted documentation server (no version).
export const TOOL_SERVERS = [...Object.keys(PACKAGES), 'alfred-documentation'];

export async function main(argv: string[], deps: Partial<Deps> = {}): Promise<number>
{
    const d: Deps = {
        npmLatest, pypiLatest, upstreamContext, listTools, npmAudit, log: (l: string) => console.log(l),
        pinsFile: PINS, toolsFile: TOOLS, adaptersFile: ADAPTERS, today: () => new Date().toISOString().slice(0, 10), ...deps,
    };
    const write = argv.includes('--write');
    const at = argv.indexOf('--only');
    const only = at >= 0 ? String(argv[at + 1] || '').split(',').map((n) => n.trim()).filter(Boolean) : null;
    const current = readPins(d.pinsFile);
    if (only)
    {
        const bad = only.filter((n) => !Object.hasOwn(PACKAGES, n) || PACKAGES[n]?.registry !== 'npm');
        if (!only.length || bad.length)
        {
            d.log(`--only takes npm rows of PACKAGES (${Object.keys(PACKAGES).filter((n) => PACKAGES[n]?.registry === 'npm').join(', ')}) - ${bad.join(', ') || 'none named'} refused: a PyPI pin moves with the shared cut-off, so refresh them all`);
            return 1;
        }
    }
    const pins: Record<string, PinRow> = {};
    const report: string[] = [];
    let refused = false;
    for (const [name, spec] of Object.entries(PACKAGES))
    {
        if (only && !only.includes(name))
        {
            const kept = (current.pins && current.pins[name]) || null;
            pins[name] = { package: spec.package, registry: spec.registry, spelling: spec.spelling, version: kept ? kept.version : null, ...ownDay(spec, kept),
                ...(kept && kept.advisories ? { advisories: kept.advisories } : {}) };
            continue;
        }
        const was = (current.pins && current.pins[name] && current.pins[name].version) || null;
        const now = spec.registry === 'npm' ? d.npmLatest(spec.package) : d.pypiLatest(spec.package, pythonFor(name));
        // Unreachable keeps the committed pin: a refresh run on a plane must not unpin the stack.
        let version = now || was;
        if (name === 'alfred-navigation' && now && now !== was)
        {
            const gate = serenaGate({ was, now, adaptersFile: d.adaptersFile, fetch: d.upstreamContext });
            if (!gate.ok) { refused = true; version = was; report.push(`  ${name}: ${was || 'unpinned'} -> ${now} REFUSED - ${gate.why}`); }
            else report.push(`  ${name}: ${was || 'unpinned'} -> ${now} (${gate.note})`);
        }
        else if (!now) report.push(`  ${name}: NOT CHECKED (registry unreachable) - keeping ${was || 'unpinned'}`);
        else if (now === was) report.push(`  ${name}: ${now} (unchanged)`);
        else report.push(`  ${name}: ${was || 'unpinned'} -> ${now}`);
        const had = (current.pins && current.pins[name]) || null;
        const row: PinRow = { package: spec.package, registry: spec.registry, spelling: spec.spelling, version, ...ownDay(spec, now ? { refreshed: d.today() } : had) };
        pins[name] = row;
        if (spec.registry === 'npm' && version)
        {
            const audit = d.npmAudit(spec.package, version, `${row.refreshed || current.refreshed || d.today()}T23:59:59Z`);
            if (audit)
            {
                report.push(`  ${name}: npm audit ${spec.package}@${version}: ${audit.critical} critical, ${audit.high} high of ${audit.total} (report only)`);
                row.advisories = { checked: d.today(), ...audit };
            }
            else
            {
                report.push(`  ${name}: npm audit NOT CHECKED`);
                if (had && had.version === version && had.advisories) row.advisories = had.advisories;
            }
        }
    }
    d.log(report.join('\n'));
    if (!write) { d.log('\nnothing written - re-run with --write to commit these pins'); return refused ? 1 : 0; }
    const refreshed = only && current.refreshed ? current.refreshed : d.today();
    const out = {
        generatedBy: 'refresh-mcp-pins',
        note: NOTE,
        refreshed,
        pins,
    };
    fs.writeFileSync(d.pinsFile, JSON.stringify(out, null, 2) + '\n');
    d.log(`\npins written: ${path.relative(REPO, d.pinsFile)}`);

    let tools: { servers?: Record<string, ServerTools> };
    try { tools = JSON.parse(fs.readFileSync(d.toolsFile, 'utf8')); } catch { tools = {}; }
    const servers = { ...((tools && tools.servers) || {}) };
    const lines: string[] = [];
    for (const name of TOOL_SERVERS.filter((n) => !only || only.includes(n)))
    {
        const row = pins[name] || { version: null };
        const got = await d.listTools(name, row, { cutoff: excludeNewerOf(refreshed) });
        if (name === 'alfred-navigation' && Array.isArray(got) && servers[name])
            for (const t of new Set(got)) if (!servers[name].tools.includes(t)) lines.push(`  !! alfred-navigation: new tool ${t} - an editing tool no house hook sees would go unwatched`);
        if (Array.isArray(got) && got.length) { servers[name] = { version: row.version, tools: [...new Set(got)].sort() }; lines.push(`  tools ${name}: ${got.length}`); }
        else lines.push(`  tools ${name}: NOT CHECKED - keeping ${servers[name] ? `the ${servers[name].version || 'hosted'} list` : 'no list'}`);
    }
    fs.writeFileSync(d.toolsFile, JSON.stringify({
        generatedBy: 'refresh-mcp-pins',
        note: 'Each pinned MCP server\'s tool names at its pin (the hosted documentation server has none), written by `node scripts/refresh-mcp-pins.mts --write`. The adapter table (meta/tool-adapters.json, npm run tool-adapters) folds each list in, so the hooks and the tool preferences capture know each known server type by its tools.',
        servers: Object.fromEntries(Object.entries(servers).sort(([a], [b]) => a.localeCompare(b))),
    }, null, 2) + '\n');
    d.log(`${lines.join('\n')}\ntools written: ${path.relative(REPO, d.toolsFile)}`);
    // The seats remove each server's tools they do not name (scripts/seat-tools.mts), so a list that moved moves their
    // removals: a tool a pin adds lands on that side until meta/seat-tools.json names it (lint check 63). Only the
    // shipped list - a test's own file never rewrites the shipped seats.
    if (path.resolve(d.toolsFile) === path.resolve(TOOLS))
    {
        const { changed, errors } = (require('./seat-tools.mts') as typeof import('./seat-tools.mts')).writeAll();
        d.log([`seats regenerated: ${changed}`, ...errors.map((e) => `  !! seat-tools: ${e}`)].join('\n'));
    }
    return refused ? 1 : 0;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    main(process.argv.slice(2)).then((rc) => process.exit(rc), (err) => { console.error(err); process.exit(1); });
}
