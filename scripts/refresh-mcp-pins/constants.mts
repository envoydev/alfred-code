// The named values of the pin refresh (scripts/refresh-mcp-pins/).
import type { PackageSpec } from './types.mts';

export const GENERATED_BY = 'refresh-mcp-pins';
export const FLAG = { write: '--write', only: '--only' } as const;

export const NPM = 'npm';
export const NAVIGATION = 'alfred-navigation';
export const DOCUMENTATION = 'alfred-documentation';
// The pinned servers.
export const PACKAGES: Record<string, PackageSpec> = {
    'browser':    { registry: 'npm',  package: '@playwright/mcp',       spelling: '@<v>' },
    [NAVIGATION]: { registry: 'pypi', package: 'serena-agent',          spelling: '@<v>' },
    // The memory pin is spelled '==<v>' INSIDE the extras brackets ('mcp-memory-service[sqlite]==<v>'),
    // not '@<v>' like the others, which have no extras suffix to sit next to.
    'alfred-memory': { registry: 'pypi', package: 'mcp-memory-service', spelling: '==<v>' },
    'windows-control': { registry: 'pypi', package: 'windows-mcp',      spelling: '==<v>' },
    'macos-control':   { registry: 'pypi', package: 'macos-mcp',        spelling: '==<v>' },
    'mobile-control':  { registry: 'npm',  package: 'appium-mcp',       spelling: '@<v>' },
};
export const NPM_SERVERS: readonly string[] = Object.keys(PACKAGES).filter((name) => PACKAGES[name]?.registry === NPM);
// The servers with a tool list: every pinned package plus the hosted documentation server (no version).
export const TOOL_SERVERS: readonly string[] = [...Object.keys(PACKAGES), DOCUMENTATION];
export const DOCUMENTATION_URL = 'https://mcp.context7.com/mcp';

// The Python a server's pin is resolved against (the launchers' own until 2.10.1 retired them): 3.13, and a server whose
// pinned release needs a newer one its own minor.
export const PYTHON = '3.13';
export const SERVER_PYTHON: Record<string, string> = { 'windows-control': '3.14' };

export const DAY = /^\d{4}-\d{2}-\d{2}$/;
// A cut-off is its day's last second, in RFC 3339 (docs.astral.sh/uv/concepts/resolution).
export const END_OF_DAY = 'T23:59:59Z';
export const FINAL_RELEASE = /^[0-9]+(\.[0-9]+)*$/;
export const PYTHON_CLAUSE = /^(~=|==|!=|>=|<=|>|<)\s*([0-9][0-9.]*)(\.\*)?$/;
export const PURE_WHEEL = /-py3-none-any\.whl$/;
export const SERENA_TOOL = /^[a-z][a-z0-9_]*$/;
export const DESKTOP_TOOL = /@mcp\.tool\(\s*name\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g;

export const CONTEXT_IN_WHEEL = 'serena/resources/config/contexts/claude-code.yml';
export const UPSTREAM_LINE = /^serena-agent (\S+) claude-code\.yml sha256 ([0-9a-f]{64})$/;
export const ADAPTER_ROW = "meta/tool-adapters.json's serena row";
export const HASH_SHOWN = 12;

export const NPM_FETCH_TIMEOUT_MS = '15000';
export const REGISTRY_TIMEOUT_MS = 30_000;
export const REGISTRY_SECONDS = '20';
export const REGISTRY_BYTES = 32 * 1024 * 1024;
export const WHEEL_TIMEOUT_MS = 150_000;
export const WHEEL_SECONDS = '120';
export const AUDIT_TIMEOUT_MS = 180_000;
export const SERENA_TIMEOUT_MS = 600_000;
export const STDIO_TIMEOUT_MS = 240_000;
export const HTTP_TIMEOUT_MS = 30_000;

export const PINS_NOTE = 'The MCP runtime versions the generated plugin entries pin to, and (refreshed) the day that is the uvx servers\' dependency cut-off: each starts with --exclude-newer <refreshed>T23:59:59Z, so the whole tree is fixed, not only the top package. An npm row carries its own refreshed day, the npx servers\' cut-off (npm_config_before=<day>T23:59:59Z), since an --only pin is newer than the shared day. Refreshed deliberately with `node scripts/refresh-mcp-pins.mts --write`, never during an install or by hand - a pin newer than the cut-off would not resolve. A null version ships unpinned.';
export const TOOLS_NOTE = 'Each pinned MCP server\'s tool names at its pin (the hosted documentation server has none), written by `node scripts/refresh-mcp-pins.mts --write`. The adapter table (meta/tool-adapters.json, npm run tool-adapters) folds each list in, so the hooks and the tool preferences capture know each known server type by its tools.';
