// hook-prelude-process.test.mts - short-lived links, the fsmonitor and windowsHide rules for every process start in a hook,
// and gitSafe.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { legacyRun, type Env } from './hook-prelude-fixture.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');
const { coreEntry } = await import('../scripts/build-marketplace.mts');
const dispatcher = await import('../stack/hooks/shell-guards-command.mts');

// A real hook, run the way the entry launches it: the file the core's command names, under a plugin
// root. guard-protected-force-push denies (exit 2) a force-push to main.
function coreCommand(file: string)
{
    // Exec form: the line is node plus its args - the script, then the dispatcher's guard names.
    const all = Object.values(coreEntry().hooks).flat().flatMap((g) => g.hooks).map((h) => [h.command, ...(h.args || [])].join(' '));
    const own = all.find((c) => c.includes(`/stack/hooks/${file}`));
    if (own) return own;
    // A shell guard with no launch of its own runs inside the dispatcher: fire it there, alone.
    const name = file.replace(/\.js$/, '');
    const via = dispatcher.GUARDS.includes(name) && all.find((c) => c.includes(`/stack/hooks/${dispatcher.SELF}.js`));
    return via ? `${via} ${name}` : undefined;
}
function fire(file: string, env: Env)
{
    const command = coreCommand(file);
    assert.ok(command !== undefined, `${file} has no launch line in the core entry`);
    const [, script, ...args] = command.split(/\s+/).filter(Boolean);
    assert.ok(script !== undefined, `${file}'s launch line names no script`);
    const rel = script.replace(/^\$\{CLAUDE_PLUGIN_ROOT\}\//, '');
    const clean = { PATH: process.env.PATH, HOME: env.CLAUDE_CONFIG_DIR || os.tmpdir(), ...env };
    return legacyRun(spawnSync(process.execPath, [path.join(import.meta.dirname, '..', rel), ...args], {
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push --force origin main' }, session_id: 's' }), env: clean, encoding: 'utf8',
    }));
}

// The user's ruling 2026-10-14: a token in a link's query whose link states an hour of life or less is that link's own
// capability (a Jira media `?token=<JWT>`, an S3 presigned URL). The JWT's `exp` and `exp - iat` both bound it; S3 states
// `X-Amz-Expires`. A link inside a transcript row's JSON, a Go CLI's `&` included, is read the same.
test('shortLivedLinks / withoutShortLived: an hour or less, by the link\'s own lifetime, at any JSON depth', () =>
{
    const { shortLivedLinks, withoutShortLived, SHORT_LIVED_MAX_S } = prelude;
    const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const jwt = (claims: unknown) => [b64url({ alg: 'HS256' }), b64url(claims), 'c2lnbmF0dXJlLW5vdC1jaGVja2Vk'].join('.');
    const now = Math.floor(Date.now() / 1000) * 1000; // a whole second, so `seconds` (rounded) is exactly the 600 set below
    const s = Math.floor(now / 1000);
    const link = (token: string, sep = '&') => `https://media.example.test/f?client=y${sep}token=${token}${sep}name=a.png`;
    const s3 = (seconds: number, id = 'AKIA') => `https://b.s3.example.test/k?X-Amz-Credential=${id}${'A'.repeat(16)}%2F20261014%2Fus-east-1&X-Amz-Expires=${seconds}&X-Amz-Signature=ab`;
    const count = (text: string) => shortLivedLinks(text, now).length;
    assert.strictEqual(SHORT_LIVED_MAX_S, 3600);
    assert.deepStrictEqual({
        'ten minutes': count(link(jwt({ exp: s + 600, iat: s - 60 }))),
        'exactly an hour': count(link(jwt({ exp: s + 3600, iat: s }))),
        'an hour and a second': count(link(jwt({ exp: s + 3601, iat: s }))),
        'already expired': count(link(jwt({ exp: s - 60, iat: s - 660 }))),
        'short exp, a week-old iat': count(link(jwt({ exp: s + 600, iat: s - 7 * 86400 }))),
        'no exp': count(link(jwt({ sub: 'u' }))),
        'a garbage payload': count(link(`eyJ${'x'.repeat(12)}.${'y'.repeat(12)}.${'z'.repeat(12)}`)),
        'a JWT outside any URL': count(`token=${jwt({ exp: s + 600 })}`),
        'S3, 900 s': count(s3(900)),
        'S3 temporary key, 900 s': count(s3(900, 'ASIA')),
        'S3, 7 days': count(s3(604800)),
        'S3 with no signature': count(s3(900).replace(/&X-Amz-Signature=ab/, '')),
    }, {
        'ten minutes': 1, 'exactly an hour': 1, 'an hour and a second': 0, 'already expired': 1, 'short exp, a week-old iat': 0,
        'no exp': 0, 'a garbage payload': 0, 'a JWT outside any URL': 0,
        'S3, 900 s': 1, 'S3 temporary key, 900 s': 1, 'S3, 7 days': 0, 'S3 with no signature': 0,
    });
    const token = jwt({ exp: s + 600, iat: s - 60 });
    const [row] = shortLivedLinks(link(token), now);
    assert.ok(row !== undefined, 'the link is found');
    assert.deepStrictEqual([row.host, row.key, row.kind, row.seconds], ['media.example.test', 'token', 'jwt', 600]);
    for (const sep of ['&', '\\u0026'])
        for (const depth of [0, 1, 2])
        {
            let text = `{"u":"${link(token, sep)}"}`;
            for (let i = 0; i < depth; i++) text = JSON.stringify(text);
            assert.ok(!withoutShortLived(text, now).includes(token), `${sep} at depth ${depth}`);
        }
    const long = jwt({ exp: s + 86400 });
    const both = `${link(token)} Authorization: Bearer ${long}`;
    assert.ok(withoutShortLived(both, now).includes(long) && !withoutShortLived(both, now).includes(token), 'only the short-lived token is blanked');
});

// Audit 2026-10-20 H2 (replayed): a hook runs before the permission prompt, often in a repository the model only named,
// and git ran that repository's own `core.fsmonitor` program from the read, rm and commit guards. Every git a hook spawns
// goes through hook-prelude.mts gitSafe (fsmonitor off, no optional locks) or spells the same two inline (the engines
// copied without the prelude).
test('H2: every git spawn in a hook file turns the repository\'s fsmonitor off', () =>
{
    const dir = path.join(import.meta.dirname, '..', 'stack', 'hooks');
    const bare: string[] = [];
    for (const f of fs.readdirSync(dir).filter((n) => (n.endsWith('.js') || n.endsWith('.mts'))))
    {
        const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
        lines.forEach((l, i) =>
        {
            // git spawned as a program (`'git', [`) or a shell string opening with `git `
            if (!/(?:spawn|spawnSync|execFileSync|execFile)\(\s*'git'\s*,|execSync\(`git /.test(l)) return;
            if (/^\s*\+\s*"/.test(l)) return; // memory.js's launcher text: a string another process runs
            if (!/core\.fsmonitor=false/.test(lines.slice(i, i + 2).join(' '))) bare.push(`${f}:${i + 1}`);
        });
    }
    assert.deepStrictEqual(bare, [], 'a git spawn without core.fsmonitor=false and outside gitSafe');
    const { gitSafe } = prelude;
    const [cmd, argv, opts] = gitSafe(['status'], { cwd: '/x', env: { A: '1' } });
    assert.deepStrictEqual([cmd, argv, opts.cwd, opts.env?.A, opts.env?.GIT_OPTIONAL_LOCKS], ['git', ['-c', 'core.fsmonitor=false', 'status'], '/x', '1', '0']);
});

// A child process started with no `windowsHide: true` opens a console window that flashes on Windows. Every process a hook, the
// setup plugin or an installer script starts passes it: in its own options, from hook-prelude.mts gitSafe (which sets it), or
// - for the injected seams - through runtime.mts commandPlan. Only the node:child_process functions count, as each file imports them.
test('windowsHide: every process start in a hook, setup-plugin or installer file hides the Windows console window', () =>
{
    const ROOT = path.join(import.meta.dirname, '..');
    const STARTERS = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
    const IMPORT = '(?:node:)?child_process';
    const files: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }))
        {
            const rel = `${dir}/${e.name}`;
            if (e.isDirectory()) { if (e.name !== 'node_modules') walk(rel); }
            else if ((e.name.endsWith('.js') || e.name.endsWith('.mts')) && !(e.name.endsWith('.test.js') || e.name.endsWith('.test.mts'))) files.push(rel);
        }
    };
    for (const dir of ['stack/hooks', 'setup-plugin', 'scripts/install']) walk(dir);
    // The index just past the parenthesis closing the one at `open`, strings, template text and comments skipped; -1 when none.
    const callEnd = (src: string, open: number) =>
    {
        const stack = [')'];
        let i = open + 1;
        while (i < src.length && stack.length)
        {
            const c = src[i];
            const top = stack[stack.length - 1];
            if (top === '`')
            {
                if (c === '\\') i += 1;
                else if (c === '`') stack.pop();
                else if (c === '$' && src[i + 1] === '{') { stack.push('}'); i += 1; }
            }
            else if (top === "'" || top === '"')
            {
                if (c === '\\') i += 1;
                else if (c === top) stack.pop();
            }
            else if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return -1; }
            else if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); if (i < 0) return -1; i += 1; }
            else if (c === '/' && /[(,=:[!&|?{};]\s*$/.test(src.slice(Math.max(0, i - 20), i)))
            {
                // a regular expression literal: its quotes and brackets are not code
                let inClass = false;
                for (i += 1; i < src.length && (inClass || src[i] !== '/'); i += 1)
                {
                    if (src[i] === '\\') i += 1;
                    else if (src[i] === '[') inClass = true;
                    else if (src[i] === ']') inClass = false;
                }
            }
            else if (c === "'" || c === '"' || c === '`') stack.push(c);
            else if (c === '(') stack.push(')');
            else if (c === '{') stack.push('}');
            else if (c === '[') stack.push(']');
            else if (c === top) stack.pop();
            i += 1;
        }
        return stack.length ? -1 : i;
    };
    const groupOf = (m: RegExpMatchArray): string => { const group = m[1]; assert.ok(group !== undefined, 'the pattern has a group'); return group; };
    const starts: string[] = [];
    const offending: string[] = [];
    for (const rel of files)
    {
        const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        const names = [];
        for (const m of src.matchAll(new RegExp(`const\\s*\\{([^}]*)\\}\\s*=\\s*require\\(\\s*'${IMPORT}'\\s*\\)`, 'g')))
            for (const part of groupOf(m).split(','))
            {
                const [imported = '', local = imported] = part.split(':').map((w) => w.trim());
                if (STARTERS.includes(imported)) names.push(`(?<![.\\w$])${local}`);
            }
        for (const m of src.matchAll(new RegExp(`const\\s+(\\w+)\\s*=\\s*require\\(\\s*'${IMPORT}'\\s*\\)`, 'g'))) names.push(`\\b${m[1]}\\.(?:${STARTERS.join('|')})`);
        for (const m of src.matchAll(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'${IMPORT}'`, 'g')))
            for (const part of groupOf(m).split(','))
            {
                const [imported = '', local = imported] = part.split(/\s+as\s+/).map((w) => w.trim());
                if (STARTERS.includes(imported)) names.push(`(?<![.\\w$])${local}`);
            }
        for (const m of src.matchAll(new RegExp(`import\\s+(?:\\*\\s+as\\s+)?(\\w+)\\s+from\\s*'${IMPORT}'`, 'g'))) names.push(`\\b${m[1]}\\.(?:${STARTERS.join('|')})`);
        names.push(`require\\(\\s*'${IMPORT}'\\s*\\)\\.(?:${STARTERS.join('|')})`);
        const callRe = new RegExp(`(?:${names.join('|')})\\s*\\(`, 'g');
        for (const m of src.matchAll(callRe))
        {
            const line = src.slice(0, m.index).split('\n').length;
            const lineText = (src.split('\n')[line - 1] ?? '').trim();
            if (lineText.startsWith('//') || lineText.startsWith('*')) continue;
            const open = m.index + m[0].length - 1;
            const end = callEnd(src, open);
            const where = `${rel}:${line}`;
            starts.push(where);
            if (end < 0) { offending.push(`${where} (call not closed)`); continue; }
            const call = src.slice(open, end);
            const before = src.split('\n').slice(Math.max(0, line - 5), line).join('\n');
            const viaGitSafe = /^\(\s*\.\.\.(?:require\([^)]*\)\.|ctx\.)?gitSafe\(/.test(call) || (/^\(\s*\.\.\.\w+\s*\)$/.test(call) && /gitSafe\(/.test(before) && /windowsHide/.test(before));
            // a plan from commandPlan, which sets it (secrets-run.js's copy is held equal to runtime.mts's by secrets-run.test.mts)
            const viaPlan = /^\(\s*plan\.cmd,\s*plan\.args,\s*plan\.opts\s*\)$/.test(call);
            if (!/\bwindowsHide\b/.test(call) && !viaGitSafe && !viaPlan) offending.push(where);
        }
    }
    assert.ok(files.length > 60 && starts.length > 30, `the sweep found ${files.length} files and ${starts.length} process starts`);
    assert.deepStrictEqual(offending, [], 'a process start without windowsHide: true (file:line) - a console window flashes on Windows');
});

test('gitSafe always hides the Windows console window, whatever the caller passes', () =>
{
    const { gitSafe } = prelude;
    assert.strictEqual(gitSafe(['status'])[2].windowsHide, true);
    assert.strictEqual(gitSafe(['status'], { cwd: '/x' })[2].windowsHide, true);
    assert.strictEqual(gitSafe(['status'], { windowsHide: false })[2].windowsHide, true);
});

test('H2 replay: a foreign repository\'s fsmonitor program never runs from the read, rm or commit guard', { skip: process.platform === 'win32' && 'sh fsmonitor fixture' }, () =>
{
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'h2-repo-')));
    const proj = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'h2-proj-')));
    try
    {
        const g = (...a: string[]) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
        g('init', '-q'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 't');
        fs.writeFileSync(path.join(repo, 'big.ts'), Array.from({ length: 500 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
        fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
        g('add', '.'); g('commit', '-qm', 'init');
        fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
        const mark = path.join(repo, 'FSMONITOR-RAN');
        fs.writeFileSync(path.join(repo, 'mon.sh'), `#!/bin/sh\ntouch "${mark}"\nexit 1\n`);
        fs.chmodSync(path.join(repo, 'mon.sh'), 0o755);
        g('config', 'core.fsmonitor', path.join(repo, 'mon.sh'));
        // the user typed 'commit it': a trivial commit needs that word (N01, 2026-11-27)
        const typed = path.join(proj, 'typed.jsonl');
        fs.writeFileSync(typed, JSON.stringify({ type: 'user', timestamp: '2026-11-27T09:00:00Z', message: { role: 'user', content: 'commit it' } }) + '\n');
        const fire = (hook: string, payload: HookCall) => legacyRun(spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'stack', 'hooks', hook)],
            { input: JSON.stringify({ session_id: 'h2', transcript_path: typed, ...payload }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } }));
        type HookCall = { tool_name: string; tool_input: { command?: string; file_path?: string; offset?: number; limit?: number }; cwd?: string };
        const cases: [string, HookCall, number][] = [
            ['guard-read-whole-file.js', { tool_name: 'Read', tool_input: { file_path: path.join(repo, 'big.ts'), offset: 1, limit: 350 } }, 2],
            ['guard-catastrophic-rm.js', { tool_name: 'Bash', tool_input: { command: 'git checkout -- a.txt' }, cwd: repo }, 2],
            ['guard-catastrophic-rm.js', { tool_name: 'Bash', tool_input: { command: 'git reset --hard' }, cwd: repo }, 2],
            ['guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git commit -am x' }, cwd: repo }, 0],
        ];
        for (const [hook, payload, status] of cases)
        {
            try { fs.rmSync(mark); } catch { /* none yet */ }
            const r = fire(hook, payload);
            assert.ok(!fs.existsSync(mark), `${hook} ${payload.tool_input.command || 'Read'}: the repository's fsmonitor ran`);
            assert.strictEqual(r.status, status, `${hook}: the verdict is unchanged - ${r.stderr}`);
        }
    }
    finally
    {
        fs.rmSync(repo, { recursive: true, force: true });
        fs.rmSync(proj, { recursive: true, force: true });
    }
});
