// The sandbox's `claude` as Node source, laid into its bin folder by `layStubs`.

// `account: true` swaps the recording claude stub for one that keeps the account file as the real CLI does: `mcp add`
// writes the registration (its `-e` pairs as env) and says 'already exists' over a held name, `mcp add-json` writes the
// entry it is handed (a stdio one gaining `type`, as the CLI stores it), `mcp remove` deletes it (a
// miss exits 1), `mcp get` prints a held one and exits 1 on a miss - so the ledger each run writes is the one the next reads.
export const ACCOUNT_STUB = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
let data = {};
try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
const [verb, ...rest] = process.argv.slice(3);
// Project scope is the project's .mcp.json, written as the CLI writes it (an add appends the name).
const mcpJson = path.join(process.cwd(), '.mcp.json');
let project = {};
try { project = JSON.parse(fs.readFileSync(mcpJson, 'utf8')); } catch { /* none yet */ }
const holder = (scope) => (scope === 'project' ? project : scope === 'user' ? data : ((data.projects ||= {})[process.cwd()] ||= {}));
const write = (scope) =>
{
    if (scope === 'project') { fs.writeFileSync(mcpJson, JSON.stringify(project, null, 2) + '\\n'); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
};
if (verb === 'add')
{
    let scope = 'local';
    let transport = 'stdio';
    const words = [...rest];
    const at = words.indexOf('--scope');
    if (at >= 0) { scope = words[at + 1]; words.splice(at, 2); }
    if (words[0] === '--transport') { transport = words[1]; words.splice(0, 2); }
    const name = words.shift();
    const env = {};
    while (words[0] === '-e') { const kv = words[1]; env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1); words.splice(0, 2); }
    if (words[0] === '--') words.shift();
    const servers = (holder(scope).mcpServers ||= {});
    if (servers[name]) { process.stderr.write('MCP server ' + name + ' already exists\\n'); process.exit(0); }
    if (transport === 'http')
    {
        servers[name] = { type: 'http', url: words[0] };
        const h = words.indexOf('--header');
        if (h >= 0) { const kv = words[h + 1]; servers[name].headers = { [kv.slice(0, kv.indexOf(':')).trim()]: kv.slice(kv.indexOf(':') + 1).trim() }; }
    }
    else servers[name] = { type: 'stdio', command: words[0], args: words.slice(1), env };
    write(scope);
}
else if (verb === 'add-json')
{
    // \`mcp add-json -s <scope> <name> <json>\`: stored in the CLI's own shape - a stdio entry gains its type - so a suite
    // never meets a CLI that keeps the JSON as sent. CLAUDE_STUB_ADDJSON_FAIL echoes the JSON on stderr and exits 1.
    const words = [...rest];
    let scope = 'local';
    for (const flag of ['-s', '--scope']) { const at = words.indexOf(flag); if (at >= 0) { scope = words[at + 1]; words.splice(at, 2); } }
    const [name, json] = words;
    if (process.env.CLAUDE_STUB_ADDJSON_FAIL) { process.stderr.write('Invalid configuration: ' + json + '\\n'); process.exit(1); }
    let entry;
    try { entry = JSON.parse(json); } catch { process.stderr.write('Invalid JSON\\n'); process.exit(1); }
    const servers = (holder(scope).mcpServers ||= {});
    if (servers[name]) { process.stderr.write('MCP server ' + name + ' already exists in ' + scope + ' config\\n'); process.exit(1); }
    servers[name] = entry.type ? entry : { type: 'stdio', ...entry };
    write(scope);
}
else if (verb === 'remove')
{
    const scope = rest[rest.indexOf('-s') + 1];
    const servers = holder(scope).mcpServers || {};
    if (!servers[rest[0]]) { process.stderr.write('No MCP server named ' + rest[0] + '\\n'); process.exit(1); }
    delete servers[rest[0]];
    write(scope);
}
else if (verb === 'get')
{
    const e = ((holder('local').mcpServers || {})[rest[0]]) || ((data.mcpServers || {})[rest[0]]);
    if (!e) process.exit(1);
    process.stdout.write(rest[0] + ':\\n  Type: stdio\\n  Command: ' + e.command + '\\n  Args: ' + (e.args || []).join(' ') + '\\n');
}
else process.exit(1);
`;

// The recording `claude` as a Node script, the form Windows can start (through its `.cmd` shim). It does what the sh stub
// does: logs its arguments, answers `plugin list` from the fixture file, and with `account` hands `mcp` to the account stub.
export const CLAUDE_STUB = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CLAUDE_STUB_LOG, args.join(' ') + '\\n');
if (args[0] === 'plugin' && args[1] === 'list') { process.stdout.write(fs.readFileSync(process.env.CLAUDE_STUB_PLUGINS)); process.exit(0); }
const account = path.join(__dirname, 'account-stub.js');
if (args[0] === 'mcp' && fs.existsSync(account)) process.exit(spawnSync(process.execPath, [account, ...args], { stdio: 'inherit' }).status ?? 1);
process.exit(0);
`;
