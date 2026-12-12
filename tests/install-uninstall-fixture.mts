// TEST HELPER (not shipped): the hash helpers, the suite temp folder and the stub claude binaries the install-uninstall-*.test.mts suites share.
// R10 UNINSTALL - `alfred-code.js uninstall` removes exactly what the ledger says the stack manages in this project, and nothing else.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as libraryModule from '../scripts/install/library.mts';
import * as stampModule from '../scripts/install/stamp-command.mts';

export const { hashItem } = libraryModule;
export const { entryHash } = stampModule;
// The hash of a file the test has just written, which the check asserts is there.
export function hashOf(file: string): string
{
    const hash = hashItem(file);
    assert.ok(hash !== null, `${file} has a hash`);
    return hash;
}

export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-uninstall-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
export const put = (file: string, body: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };

// End to end through the Node seed and a recording `claude`: install on the default plugin route, the
// user adds their own hook, server and key, then uninstall.
export const LISTING = JSON.stringify([
    { id: 'alfred-code@envoydev', scope: 'project', version: '2.0.0', enabled: true },
    { id: 'alfred-navigation@envoydev', scope: 'project', version: '2.0.0', enabled: true },
]);

// AN EARLIER RELEASE'S REGISTRATIONS. Up to 2.10.0 the MCP copy route registered the stack's servers at local and user
// scope in the ACCOUNT file and recorded each in the stamp's `managed-mcp:` ledger (`<scope>:<name>=<hash>`). No server
// ships since 2.10.1, but an install that never ran the update since still holds them: uninstall removes a local one the
// ledger records at its hash, keeps one changed since and the user's own, and prints a user-scope one's remove command.
// The stub below keeps `claude mcp remove` in the account file the way the CLI does (local: the project's own row, user:
// the top level).
export const MCP_STUB = path.join(TMP, 'mcp-stub.js');
put(MCP_STUB, `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
let data = {};
try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
const [verb, ...rest] = process.argv.slice(3);
const holder = (scope) => (scope === 'user' ? data : ((data.projects ||= {})[process.cwd()] ||= {}));
if (verb === 'remove')
{
    const scope = rest[rest.indexOf('-s') + 1];
    const servers = holder(scope).mcpServers || {};
    if (!servers[rest[0]]) { process.stderr.write('No MCP server named ' + rest[0] + '\\n'); process.exit(1); }
    delete servers[rest[0]];
}
else process.exit(1);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(data, null, 2));
`);
export const RECORDING_CLAUDE = ['printf \'%s\\n\' "$*" >> "$CLAUDE_STUB_LOG"',
    'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then cat "$CLAUDE_STUB_PLUGINS"; fi',
    `if [ "$1" = "mcp" ]; then exec "${process.execPath}" "${MCP_STUB}" "$@"; fi`, 'exit 0'].join('\n');
// The parts of the account file these tests read: the user-scope servers and, per project, the local-scope ones.
export interface ServerHolder { mcpServers?: Record<string, unknown> }
export interface Account extends ServerHolder { projects?: Record<string, ServerHolder> }
export const accountFileOf = (repo: string): string => path.join(path.dirname(repo), 'acct', '.claude.json');
export const accountOf = (repo: string): Account => { try { return JSON.parse(fs.readFileSync(accountFileOf(repo), 'utf8')); } catch { return {}; } };
export const SERVER = (name: string) => ({ type: 'stdio', command: 'node', args: ['-e', `/* ${name} */`] });
// Lays an earlier release's registrations over the install the seed just made: `ledgered` the stack wrote (in the account
// file and the ledger, `changed` edited since), `own` the user's (the account file alone).
export function olderRegistrations(repo: string, { scope = 'local', ledgered = [], changed = [], own = [] }: { scope?: string; ledgered?: string[]; changed?: string[]; own?: string[] })
{
    const account = accountOf(repo);
    const holder = scope === 'user' ? account : ((account.projects ||= {})[fs.realpathSync(repo)] ||= {});
    const servers = (holder.mcpServers ||= {});
    const rows: string[] = [];
    for (const name of [...ledgered, ...changed])
    {
        servers[name] = SERVER(name);
        rows.push(`${scope}:${name}=${entryHash(SERVER(name))}`);
        if (changed.includes(name)) servers[name] = { ...SERVER(name), args: ['mine.js'] };
    }
    for (const name of own) servers[name] = { command: 'node', args: [`${name}.js`] };
    fs.mkdirSync(path.dirname(accountFileOf(repo)), { recursive: true });
    fs.writeFileSync(accountFileOf(repo), JSON.stringify(account, null, 2));
    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stampFile, fs.readFileSync(stampFile, 'utf8').replace(/^managed-mcp:.*$/m, `managed-mcp: ${rows.join(',')}`));
}

// The CLI replaces an account file it cannot parse at its first call, keeping the old one as
// `backups/.claude.json.corrupted.<ms>` (measured on 2.1.284). This stub does the same - the call that meets it prints the
// CLI's notice and none of its own answer - and otherwise answers as the recording stub.
export const REPLACING_STUB = path.join(TMP, 'replacing-stub.js');
put(REPLACING_STUB, `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
if (['plugin', 'mcp'].includes(process.argv[2]))
{
    try { JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err)
    {
        if (err.code !== 'ENOENT')
        {
            const dir = path.join(path.dirname(file), 'backups');
            fs.mkdirSync(dir, { recursive: true });
            fs.renameSync(file, path.join(dir, '.claude.json.corrupted.' + Date.now()));
            fs.writeFileSync(file, '{}');
            process.stderr.write('Claude configuration file at ' + file + ' is corrupted\\nThe corrupted file has already been backed up.\\n');
            process.exit(1);
        }
    }
}
`);
