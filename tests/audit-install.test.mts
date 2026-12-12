// THE INSTALL AUDITS ITS OWN AGENT CONFIG - what the stack or the user wired into a project, never
// the project's code. Advisory: rows, no fixes, exit 0.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { audit } from '../scripts/audit-install/effects.mts';

const roots: string[] = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
function project(files: Record<string, unknown>): string
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
    roots.push(root);
    for (const [rel, body] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), typeof body === 'string' ? body : JSON.stringify(body));
    }
    return root;
}
const finds = (root: string): string[] => audit(root).map((r) => r.finding);
const npx = (...args: string[]) => ({ command: 'npx', args });
// Built at run time so this file never holds a credential-shaped literal itself.
const TOKEN = ['ghp', '0123456789abcdefghij0123456789abcdef'].join('_');

test('a clean install yields no rows', () =>
{
    const root = project({
        '.mcp.json': { mcpServers: {
            'playwright-chrome': npx('-y', '@playwright/mcp@0.0.82', '--browser', 'chrome'),
            serena: { command: 'uvx', args: ['--from', 'serena-agent@1.7.0', 'serena', 'start-mcp-server'] },
            memory: { command: 'uvx', args: ['--with', 'numpy', '--from', 'mcp-memory-service[sqlite]==11.13.0', 'memory'] },
            'angular-cli': npx('-y', '@angular/cli', 'mcp'),
            sentry: { type: 'http', url: 'https://mcp.sentry.dev/mcp/${SENTRY_SLUG}', headers: { Authorization: 'Sentry-Bearer ${SENTRY_ACCESS_TOKEN}' } },
        } },
        '.claude/settings.json': { permissions: { allow: ['Bash(npm test:*)'] },
            hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node x.js', timeout: 10 }] }] } },
    });
    assert.deepStrictEqual(audit(root), []);
});

test('an unpinned launch is one row per server, whatever the launcher spelling; angular-cli is the named exception', () =>
{
    const root = project({ '.mcp.json': { mcpServers: {
        a: npx('-y', 'some-mcp@latest'),
        b: npx('-y', 'other-mcp'),
        c: npx('-y', '@scope/pkg'),
        d: { command: 'cmd', args: ['/c', 'npx', '-y', 'win-mcp@latest'] },
        e: { command: 'uvx', args: ['--from', 'serena-agent', 'serena'] },
        f: { command: 'uvx', args: ['--with', 'numpy', 'tool-mcp'] },
        pinnedByFlag: npx('-y', '-p', 'pkg-mcp@1.2.3', 'pkg-bin'),
        'angular-cli': npx('-y', '@angular/cli', 'mcp'),
    } } });
    assert.deepStrictEqual(finds(root), ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => `mcp server ${n} launches an unpinned package`));
});

test('pnpm launches a package only through dlx, and a joined --package= names the package', () =>
{
    const root = project({ '.mcp.json': { mcpServers: {
        a: { command: 'pnpm', args: ['dlx', 'some-mcp'] },
        b: { command: 'pnpm', args: ['exec', 'local-bin'] },
        c: npx('-y', '--package=joined-mcp', 'joined-bin'),
        pinnedDlx: { command: 'pnpm', args: ['dlx', 'some-mcp@1.0.0'] },
        pinnedJoined: npx('-y', '--package=joined-mcp@2.0.0', 'joined-bin'),
    } } });
    assert.deepStrictEqual(finds(root), ['a', 'c'].map((n) => `mcp server ${n} launches an unpinned package`));
});

test('a PEM private key header is a credential row that names the file only', () =>
{
    // Built at run time, like TOKEN.
    const pem = ['-----BEGIN', 'RSA', 'PRIVATE', 'KEY-----'].join(' ');
    const rows = audit(project({ 'AGENTS.md': `${pem}\nabc\n` }));
    assert.deepStrictEqual(rows.map((r) => r.finding), ['AGENTS.md holds a credential-shaped literal']);
    assert.ok(!JSON.stringify(rows).includes(pem), 'a row echoed the key it found');
});

test('a wide shell allow, a hook with no timeout, a hook splicing tool input and a credential literal are one row each', () =>
{
    const root = project({
        '.claude/settings.json': {
            permissions: { allow: ['Bash(*)', 'PowerShell', 'Bash(git status)'] },
            hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node y.js' }] }],
                PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'sh -c "echo ${tool_input}"', timeout: 10 }] }] },
        },
        'CLAUDE.md': `token: ${TOKEN}\n`,
    });
    const rows = audit(root);
    assert.deepStrictEqual(rows.map((r) => r.finding).sort(), [
        'CLAUDE.md holds a credential-shaped literal',
        'a hook command interpolates tool input into a shell string: sh -c "echo ${tool_input}"',
        'a hook wiring has no timeout (600s default): node y.js',
        'permissions.allow holds an unrestricted shell grant: Bash(*)',
        'permissions.allow holds an unrestricted shell grant: PowerShell',
    ]);
    assert.ok(!JSON.stringify(rows).includes(TOKEN), 'a row echoed the credential it found');
});

// R12: the add-back line a retirement prints is the stack's own advice, so obeying it must not earn
// a high row here. Every npx / uvx line names a version - the last one the stack pinned - except the
// audit's own named exception, which must match the ng the workspace resolves.
test('every retired server\'s add-back line launches a pinned package, so obeying it audits clean', () =>
{
    const rows = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'retired-plugins.json'), 'utf8')).plugins;
    const servers: Record<string, { command: string; args: string[] }> = {};
    for (const row of rows)
    {
        const words = String(row.addBack || '').split(/\s+/);
        const cut = words.indexOf('--');
        const launcher = words[cut + 1] ?? '';
        if (cut < 0 || !['npx', 'uvx'].includes(launcher)) continue;
        servers[row.name] = { command: launcher, args: words.slice(cut + 2) };
    }
    assert.ok(Object.keys(servers).length >= 3, `too few npx / uvx add-back lines parsed: ${Object.keys(servers)}`);
    assert.deepStrictEqual(finds(project({ '.mcp.json': { mcpServers: servers } })), []);
});

const WIN = process.platform === 'win32';
test('R171: the install audit names an old start-folder settings.local.json', () =>
{
    const mem = path.join(os.tmpdir(), 'r171-audit-mem');
    const root = project({ 'packages/api/.claude/settings.local.json': { autoMemoryDirectory: mem } });
    execFileSync('git', ['init', '-q', root]);
    // On Windows Claude Code keeps settings.local.json in the start folder, so that file is the live one: no row there.
    if (WIN) return assert.ok(!audit(root).some((r) => /sets autoMemoryDirectory/.test(r.finding)), JSON.stringify(audit(root)));
    const row = audit(root).find((r) => r.where === 'packages/api/.claude/settings.local.json');
    assert.ok(row, JSON.stringify(audit(root)));
    assert.strictEqual(row.severity, 'medium');
    assert.match(row.finding, /sets autoMemoryDirectory, which Claude Code 2\.1\.211\+ reads only while \.claude\/settings\.local\.json sets none/);
    assert.strictEqual(row.fix, 'move the key into .claude/settings.local.json');
    const clean = project({ 'a.txt': 'x' });
    execFileSync('git', ['init', '-q', clean]);
    assert.ok(!audit(clean).some((r) => /sets autoMemoryDirectory/.test(r.finding)), 'no sub-folder file, no row');
});

test('R171 review: the audit names a removal when the top sets its own key, and no row for a tracked old file', () =>
{
    const mem = path.join(os.tmpdir(), 'r171-audit-mem');
    const both = project({ 'packages/api/.claude/settings.local.json': { autoMemoryDirectory: mem }, '.claude/settings.local.json': { autoMemoryDirectory: `${mem}2` } });
    execFileSync('git', ['init', '-q', both]);
    if (WIN) return assert.ok(!audit(both).some((r) => /sets autoMemoryDirectory/.test(r.finding)), JSON.stringify(audit(both)));
    const row = audit(both).find((r) => r.where === 'packages/api/.claude/settings.local.json');
    assert.ok(row, JSON.stringify(audit(both)));
    assert.match(row.finding, /sets autoMemoryDirectory, which Claude Code 2\.1\.211\+ ignores while \.claude\/settings\.local\.json sets its own/);
    assert.strictEqual(row.fix, 'remove the key from packages/api/.claude/settings.local.json');
    const tracked = project({ 'packages/api/.claude/settings.local.json': { autoMemoryDirectory: mem } });
    execFileSync('git', ['init', '-q', tracked]);
    execFileSync('git', ['add', '-f', 'packages/api/.claude/settings.local.json'], { cwd: tracked });
    assert.ok(!audit(tracked).some((r) => /sets autoMemoryDirectory/.test(r.finding)), 'a tracked old file is the repository\'s');
});

test('garbage JSON is one unreadable row, an absent file is none', () =>
{
    assert.deepStrictEqual(finds(project({ '.mcp.json': '{nope' })), ['.mcp.json is unreadable']);
    assert.deepStrictEqual(audit(project({})), []);
});

test('a config of the wrong shape is one row, never a crash (audit F8)', () =>
{
    const root = project({
        '.mcp.json': { mcpServers: { a: { command: 'npx', args: '-y pkg' }, b: null } },
        '.claude/settings.json': { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: 'nope' }, { hooks: [null, { type: 'command', command: 'x', timeout: 5 }] }] } },
    });
    const script = path.join(import.meta.dirname, '..', 'scripts', 'audit-install.js');
    const out = execFileSync(process.execPath, [script, root, '--json'], { encoding: 'utf8' });
    const found = (JSON.parse(out) as { finding: string }[]).map((r) => r.finding);
    assert.deepStrictEqual(found, ['.mcp.json: mcp server a has an unreadable shape (args is not a list)', '.claude/settings.json: a hook group has an unreadable shape (hooks is not a list)', '.claude/settings.json: a hook entry has an unreadable shape (not an object)']);
});

// AI-V1 (audit 2026-12-04): a scan file that is a folder crashed the audit with EISDIR.
test('a folder named like a scanned file gives no row and no crash, the CLI included', () =>
{
    const root = project({});
    for (const rel of ['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']) fs.mkdirSync(path.join(root, rel), { recursive: true });
    assert.deepStrictEqual(audit(root), []);
    const script = path.join(import.meta.dirname, '..', 'scripts', 'audit-install.js');
    assert.strictEqual(execFileSync(process.execPath, [script, root], { encoding: 'utf8' }).trim(), 'install audit: nothing to report');
});

test('a permissions.allow that is no list is one row, never a crash or a skipped grant', () =>
{
    assert.deepStrictEqual(finds(project({ '.claude/settings.json': { permissions: { allow: { a: 'Bash(*)' } } } })), ['.claude/settings.json: permissions.allow has an unreadable shape (not a list)']);
    assert.deepStrictEqual(finds(project({ '.claude/settings.local.json': { permissions: { allow: 'Bash(*)' } } })), ['.claude/settings.local.json: permissions.allow has an unreadable shape (not a list)']);
});

test('the CLI prints a table or the all-clear, --json prints the rows, and it always exits 0', () =>
{
    const script = path.join(import.meta.dirname, '..', 'scripts', 'audit-install.js');
    const run = (root: string, ...flags: string[]): string => execFileSync(process.execPath, [script, root, ...flags], { encoding: 'utf8' });
    assert.strictEqual(run(project({})).trim(), 'install audit: nothing to report');
    const dirty = project({ '.mcp.json': { mcpServers: { a: npx('-y', 'x-mcp@latest') } } });
    assert.match(run(dirty), /^\| Severity \| Where \| Finding \| Fix \|\n\|---\|---\|---\|---\|\n\| high \| \.mcp\.json \| mcp server a launches an unpinned package \|/);
    assert.deepStrictEqual((JSON.parse(run(dirty, '--json')) as { severity: string }[]).map((r) => r.severity), ['high']);
});
