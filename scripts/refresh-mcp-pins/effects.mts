// The one file of the pin refresh that touches the outside world: the registries, the servers it lists and the committed files.
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as client from '../../stack/skills/capture-preferences/scripts/mcp-client.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { AUDIT_TIMEOUT_MS, CONTEXT_IN_WHEEL, DESKTOP_TOOL, DOCUMENTATION, DOCUMENTATION_URL, HTTP_TIMEOUT_MS, NAVIGATION, NPM_FETCH_TIMEOUT_MS, PACKAGES, PURE_WHEEL, PYTHON, REGISTRY_BYTES, REGISTRY_SECONDS, REGISTRY_TIMEOUT_MS, SERENA_TIMEOUT_MS, SERENA_TOOL, STDIO_TIMEOUT_MS, WHEEL_SECONDS, WHEEL_TIMEOUT_MS } from './constants.mts';
import type { Advisories, Deps, FileTexts, PinRow, PinsFile, PypiJson, PypiRelease, ToolLists, WantsFile } from './types.mts';
import { newestFor } from './versions.mts';
import { zipEntries } from './zip.mts';

const npmEnv = (): NodeJS.ProcessEnv => ({ ...process.env, npm_config_fetch_timeout: NPM_FETCH_TIMEOUT_MS });

function npmLatest(pkg: string): string | null
{
    try { return rt.execCommand('npm', ['view', pkg, 'version'], { encoding: 'utf8', timeout: REGISTRY_TIMEOUT_MS, env: npmEnv() }).trim() || null; }
    catch { return null; }
}

/**
 * An npm row's whole tree, audited at its pin and the cut-off it launches with - report only, never a refusal (appium-mcp
 * 1.97.1 resolves 20 critical advisories its upstream pins, and no newer release exists to move to). Null when npm cannot
 * resolve or audit the tree. Audit 2026-10-21 mcps T1-3 (ruling M-A2).
 */
function npmAudit(pkg: string, version: string, before: string): Advisories | null
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-audit-'));
    try
    {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'pin-audit', private: true, dependencies: { [pkg]: version } }));
        const options = { cwd: dir, encoding: 'utf8' as const, timeout: AUDIT_TIMEOUT_MS, env: npmEnv() };
        const lock = rt.spawnCommand('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', `--before=${before}`], options);
        if (lock.status !== 0) return null;
        // `npm audit` exits non-zero whenever it finds one, so the JSON is read whatever the status
        const found: Record<string, number | undefined> = JSON.parse(rt.spawnCommand('npm', ['audit', '--json'], options).stdout || '{}').metadata.vulnerabilities;
        return { critical: found.critical || 0, high: found.high || 0, total: found.total || 0 };
    }
    catch { return null; }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const pypiJson = (rest: string): unknown => JSON.parse(rt.execCommand('curl', ['-fsSL', '--max-time', REGISTRY_SECONDS, `https://pypi.org/pypi/${rest}/json`],
    { encoding: 'utf8', timeout: REGISTRY_TIMEOUT_MS, maxBuffer: REGISTRY_BYTES }));

function pypiLatest(pkg: string, python = PYTHON): string | null
{
    try { return newestFor(pypiJson(pkg) as PypiJson, python); }
    catch { return null; }
}

// The wanted files of a release's py3 wheel, or null where it has none or it cannot be read.
function wheelFiles(pkg: string, version: string | null | undefined, want: WantsFile): FileTexts | null
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-wheel-'));
    try
    {
        const release = pypiJson(`${pkg}/${version}`) as PypiRelease;
        const wheel = (release.urls || []).find((file) => file.packagetype === 'bdist_wheel' && PURE_WHEEL.test(file.filename));
        if (!wheel) return null;
        const file = path.join(dir, wheel.filename);
        rt.execCommand('curl', ['-fsSL', '--max-time', WHEEL_SECONDS, '-o', file, wheel.url], { timeout: WHEEL_TIMEOUT_MS });
        return zipEntries(fs.readFileSync(file), want);
    }
    catch { return null; }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** serena-agent's own claude-code.yml at a version, or null when it cannot be read. */
const upstreamContext = (version: string): string | null => wheelFiles('serena-agent', version, (name) => name === CONTEXT_IN_WHEEL)?.[CONTEXT_IN_WHEEL] ?? null;

// One MCP exchange, initialize then tools/list, through the client the tools capture ships with; the names, or null on any
// failure or the timeout. The pinned servers start through the installer's own Windows-safe spawn.
async function stdioTools(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<string[] | null>
{
    const listed = await client.listStdio(command, args, { env, timeoutMs: STDIO_TIMEOUT_MS, spawn: (bin, argv, options) => rt.spawnCommandAsync(bin, argv, options) as ChildProcessWithoutNullStreams });
    return listed.ok ? listed.tools.map((tool) => tool.name) : null;
}

async function httpTools(url: string): Promise<string[] | null>
{
    const listed = await client.listHttp(url, { timeoutMs: HTTP_TIMEOUT_MS });
    return listed.ok ? listed.tools.map((tool) => tool.name) : null;
}

// serena's own full list, printed by its command line.
function serenaTools(version: string | null | undefined, cut: readonly string[], scratch: string): string[] | null
{
    const printed = rt.execCommand('uvx', ['--python', PYTHON, ...cut, '--from', `serena-agent@${version}`, 'serena', 'tools', 'list', '--all', '-q'],
        { encoding: 'utf8', timeout: SERENA_TIMEOUT_MS, env: { ...process.env, SERENA_HOME: path.join(scratch, 'home') } });
    const names = printed.split('\n').map((line) => line.trim()).filter((line) => SERENA_TOOL.test(line));
    return names.length ? names : null;
}

// The desktop servers run only on their own OS, so their `@mcp.tool(name=...)` names are read from the wheel.
function desktopTools(name: string, version: string | null | undefined): string[] | null
{
    const spec = PACKAGES[name];
    const sources = spec ? wheelFiles(spec.package, version, (file) => file.endsWith('.py')) : null;
    const names = new Set(Object.values(sources ?? {}).flatMap((text) => [...text.matchAll(DESKTOP_TOOL)].flatMap((match) => match[1] ?? [])));
    return names.size ? [...names] : null;
}

/**
 * One pinned server's tool names, at the pin and the release cut-off, or null where this machine cannot list it.
 * The browser starts with every optional capability on. mobile-control's tools/list needs no device: its session tool connects
 * only when called; its appium_ai is left out - it registers only with AI_VISION_ENABLED=true and a vision API key, which the
 * stack never sets.
 */
async function listTools(name: string, row: Pick<PinRow, 'version'> | null | undefined, { cutoff = '' }: { cutoff?: string } = {}): Promise<string[] | null>
{
    const version = row?.version;
    const cut = cutoff ? ['--exclude-newer', cutoff] : [];
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-tools-'));
    try
    {
        switch (name)
        {
            case NAVIGATION: return serenaTools(version, cut, scratch);
            case 'alfred-memory':
                return await stdioTools('uvx', ['--python', PYTHON, ...cut, '--with', 'numpy', '--from', `mcp-memory-service[sqlite]==${version}`, 'memory', 'server'],
                    { ...process.env, MCP_MEMORY_STORAGE_BACKEND: 'sqlite_vec', MCP_MEMORY_SQLITE_PATH: path.join(scratch, 'memory.db') });
            case 'browser':
                return await stdioTools('npx', ['-y', `@playwright/mcp@${version}`, '--caps', 'vision,pdf,devtools', '--headless', '--isolated', '--output-dir', scratch]);
            case DOCUMENTATION: return await httpTools(DOCUMENTATION_URL);
            case 'mobile-control':
                return await stdioTools('npx', ['-y', `appium-mcp@${version}`], { ...process.env, NO_UI: 'true', ALLOW_REMOTE_APP_URLS: 'false',
                    SCREENSHOTS_DIR: scratch, PAGE_SOURCES_DIR: scratch, AI_VISION_ENABLED: 'false' });
            case 'windows-control':
            case 'macos-control': return desktopTools(name, version);
            default: return null;
        }
    }
    catch { return null; }
    finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

/** The committed pins; an unreadable file reads as none. */
export function readPins(file: string): PinsFile
{
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { return { note: '', refreshed: null, pins: {} }; }
}

/** The committed tool lists; an unreadable file reads as none. */
export function readToolLists(file: string): ToolLists
{
    try { return (JSON.parse(fs.readFileSync(file, 'utf8')) as { servers?: ToolLists } | null)?.servers || {}; }
    catch { return {}; }
}

/** The navigation adapter row's `upstream` record, '' where the file or the field cannot be read. */
export function readUpstreamRecord(adaptersFile: string): string
{
    try { return String((JSON.parse(fs.readFileSync(adaptersFile, 'utf8')) as { types?: { serena?: { upstream?: unknown } } }).types?.serena?.upstream || ''); }
    catch { return ''; }
}

export const writeJson = (file: string, value: unknown): void => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

/** The real calls, for what the caller of `main` hands no seam for. */
export const REAL_CALLS: Pick<Deps, 'npmLatest' | 'npmAudit' | 'pypiLatest' | 'upstreamContext' | 'listTools'> = { npmLatest, npmAudit, pypiLatest, upstreamContext, listTools };
