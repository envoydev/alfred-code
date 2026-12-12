// The registrations 2.10.0's copy route wrote, rebuilt from the record of how it shipped (stack/mcp/shipped-mcps.json): the
// rows the retire suites plant in an older install, for the update to tell the stack's own from the user's.
import assert from 'node:assert';
import * as mcp from '../scripts/install/mcp.mts';
import SHIPPED from '../stack/mcp/shipped-mcps.json' with { type: 'json' };

// A registration as the CLI, the account file and `.mcp.json` hold it.
export interface McpEntry { type?: string; command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string> }

// The values 2.10.0's copy route filled each template's tokens with.
const SHIPPED_TOKENS: Readonly<Record<string, string>> = { SERENA_HOME: '.alfred/serena/home', ROOT_BOOT: SHIPPED.rootBoot, UV_PYTHON: '3.13', UV_EXCLUDE_FLAG: '--exclude-newer',
    UV_EXCLUDE_NEWER: '2026-10-20T23:59:59Z', SERENA_PIN: '@2.1.0', SERENA_CONTEXT: '.claude/navigation-context.yml', SERENA_PROJECT_FLAG: '--project-from-cwd',
    SERENA_PROJECT_DIR: '', MEMORY_BACKEND: 'sqlite_vec', MEMORY_DB_PATH: '~/.alfred-memory/memory.db', MEMORY_PIN: '==12.1.1', PW_PIN: '@0.0.83' };

/**
 * A copy-route row exactly as 2.10.0 registered it.
 * @param name - A shipped server's name, a browser engine's `<engine>-control` included; any other name fails the case.
 * @returns The registration as the CLI stored it.
 */
export function shippedRow(name: string): McpEntry
{
    const engine = (/^(chrome|msedge|firefox|webkit)-control$/.exec(name) || [])[1];
    const copy: Record<string, { args: string }> = SHIPPED.copy;
    const row = copy[name];
    assert.ok(engine !== undefined || row !== undefined, `${name} is a shipped server`);
    const args = engine ? mcp.pwArgsFor(SHIPPED.copy.browser.args, engine) : row?.args;
    const tokens = engine ? { ...SHIPPED_TOKENS, [`BROWSER_DIR_${engine.toUpperCase()}`]: `.alfred/${engine}-control` } : SHIPPED_TOKENS;
    return mcp.wantFor(mcp.expectShape({ name, args, remotes: SHIPPED.remotes, tokens }));
}
