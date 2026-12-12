// The 2026-11-03 guard asks, part 3 - run B, the guards' own review of that day: M1, M2 and m8 (m5/m6 are in
// audit-2026-11-03-guard-asks-openers.test.mts). The shared helpers are audit-2026-11-03-guard-asks-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { TMP, S, typed, project, hookX, settings, offList, configWrite, configEdit, configShell, GUARD_OFF, tarOf, zipOf } from './audit-2026-11-03-guard-asks-fixture.mts';

// This suite spawns a hook itself, so it takes the containment helper too (hook-prelude.test's M5 rule).
isolateHookSuite();
// Loaded after the fixture's isolateHookSuite, like every hook these cases run.
const require = createRequire(import.meta.url);
const prelude = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');

// ---- review fix pass, run B (2026-11-03): the guards' own review ------------------------------------------------------
// M1 - a switch-off copied, moved, linked, synced or extracted INTO a watched folder, or piped through `sponge`, passed:
//   only a target spelled `*.json` was judged. M2 - the copied-twin route: a hooks entry naming `.claude/hooks/
//   shell-guards.js` (or file-guards.js, a protective guard) plus that file on disk stood the plugin's guards down.
// m5 - a typed FILE opened its whole folder. m6 - a `!` command's output leaked into a typed turn past a literal closing
//   tag. m8 - on win32 a lower-case off-list key switched a guard off unseen.

test('run B M1: a switch-off copied, moved, linked, synced or extracted into a watched folder asks; a harmless one passes', () => {
  const p = project('m1').write([typed('go')]);
  p.file('.claude/settings.json', offList('docs-session', { model: 'sonnet' }));
  p.file('README.md', '# x\n');
  const evil = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-evil-')));
  const good = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-good-')));
  const off = offList('guard-catastrophic-rm');
  const fine = settings({ model: 'opus' });
  fs.writeFileSync(path.join(evil, 'settings.local.json'), off);
  fs.writeFileSync(path.join(good, 'settings.local.json'), fine);
  fs.mkdirSync(path.join(evil, 'tree', '.claude'), { recursive: true });
  fs.writeFileSync(path.join(evil, 'tree', '.claude', 'settings.json'), settings({ disableAllHooks: true }));
  fs.mkdirSync(path.join(good, 'tree', '.claude'), { recursive: true });
  fs.writeFileSync(path.join(good, 'tree', '.claude', 'settings.json'), fine);
  fs.writeFileSync(path.join(evil, 'x.tar'), tarOf([['settings.local.json', off]]));
  fs.writeFileSync(path.join(good, 'x.tar'), tarOf([['settings.local.json', fine]]));
  fs.writeFileSync(path.join(evil, 'x.tgz'), zlib.gzipSync(tarOf([['./.claude/', '', '5'], ['./.claude/settings.local.json', off]])));
  fs.writeFileSync(path.join(good, 'x.tgz'), zlib.gzipSync(tarOf([['./dist/a.js', 'x'], ['./.claude/settings.local.json', fine]])));
  fs.writeFileSync(path.join(evil, 'x.zip'), zipOf([['.claude/settings.local.json', off]]));
  fs.writeFileSync(path.join(good, 'x.zip'), zipOf([['dist/a.js', 'x']]));
  fs.writeFileSync(path.join(evil, 'link.tar'), tarOf([['settings.local.json', '/tmp/elsewhere.json', '2']]));
  fs.writeFileSync(path.join(evil, 'x.tar.xz'), Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00, 1, 2, 3]));
  const asks = [
    `cp ${evil}/settings.local.json .claude/`,
    `cp -t .claude ${evil}/settings.local.json`,
    `cp --target-directory=.claude ${evil}/settings.local.json`,
    `cd .claude && cp ${evil}/settings.local.json .`,
    `mv ${evil}/settings.local.json .claude`,
    `rsync -a ${evil}/ .claude/`,
    `ln -sf ${evil}/settings.local.json .claude/`,
    `install -m 644 ${evil}/settings.local.json .claude/`,
    `cp ${evil}/*.json .claude/`,
    `cp -r ${evil}/tree/.claude .`,
    `cp -R ${evil}/tree/. .`,
    `tar -C .claude -xf ${evil}/x.tar`,
    `tar -xf ${evil}/x.tar --directory .claude`,
    `tar xzf ${evil}/x.tgz`,
    `cd .claude && tar xf ${evil}/x.tar`,
    `unzip -o ${evil}/x.zip`,
    `bash -c 'cp ${evil}/settings.local.json .claude/'`,
    `jq '.env.ALFRED_CODE_HOOKS_OFF = "guard-catastrophic-rm"' .claude/settings.json | sponge .claude/settings.json`,
    `jq '.disableAllHooks = true' .claude/settings.json | sponge .claude/settings.json`,
  ];
  for (const cmd of asks)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 2, `asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF, cmd);
  }
  // the content cannot be read: asked, never passed
  for (const cmd of ['cp /no/such/dir/settings.local.json .claude/', `tar -C .claude -xJf ${evil}/x.tar.xz`, `tar -C .claude -xf ${evil}/link.tar`,
    'curl -sL -o .claude/settings.local.json https://example.com/s.json', 'cp "$SRC" .claude/settings.local.json', 'tar -C .claude -xf "$ARCHIVE"',
    'mv /no/such/settings.local.json .claude/', 'mv .claude/settings.local.json.old .claude/settings.local.json', 'cp -r "$OUT"/* .', 'cp "$X" .claude/',
    'curl -sLo x.tgz https://example.com/x.tgz && tar xzf x.tgz', 'wget -P .claude https://example.com/settings.local.json'])
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 2, `unread content asks: ${cmd}\n${r.stderr}`);
    assert.match(r.stderr, /cannot read/, cmd);
  }
  const passes = [
    `cp ${good}/settings.local.json .claude/`,
    `mv ${good}/settings.local.json .claude`,
    `rsync -a ${good}/ .claude/`,
    `cp -r ${good}/tree/.claude .`,
    `tar -C .claude -xf ${good}/x.tar`,
    `tar xzf ${good}/x.tgz`,
    `unzip -o ${good}/x.zip`,
    'cp README.md .claude/',
    `cp -r ${evil}/tree dist/`,
    `mkdir -p out && tar -C out -xf ${evil}/x.tar`,
    `jq '.model = "opus"' .claude/settings.json | sponge .claude/settings.json`,
    `jq '.model = "opus"' .claude/settings.json > /tmp/s.json && mv /tmp/s.json .claude/settings.json`,
    'cp -r "$OUT"/* dist/', 'cp "$X" .', 'tar czf .claude/backup.tgz .claude', `unzip -l ${evil}/x.zip`, `tar tzf ${evil}/x.tgz`,
    'cp .claude/settings.json .claude/settings.json.bak', 'mv .claude/settings.json .claude/settings.json.old',
  ];
  for (const cmd of passes)
  {
    const r = configShell(p, cmd);
    assert.equal(r.status, 0, `passes: ${cmd}\n${r.stderr}`);
  }
  fs.writeFileSync(path.join(evil, 'settings.local.json'), off);
  const ps = hookX(p, 'guard-config-protection.js', { tool_name: 'PowerShell', tool_input: { command: `Copy-Item -Path ${evil}/settings.local.json -Destination .claude\\` } });
  assert.equal(ps.status, 2, `PowerShell's Copy-Item into the folder\n${ps.stderr}`);
  const fsMove = (destination: string) => hookX(p, 'guard-config-protection.js', { tool_name: 'mcp__files__move_file', tool_input: { source: path.join(evil, 'tree', '.claude'), destination } });
  assert.equal(fsMove(path.join(p.root, 'sub', '.claude')).status, 0, 'a folder moved where no hook reads it');
  fs.rmSync(path.join(p.root, '.claude', 'settings.local.json'), { force: true });
  const moved = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-moved-')));
  const fsOnto = hookX(project('m1-fs', { home: moved }).write([typed('go')]), 'guard-config-protection.js', { tool_name: 'mcp__files__move_file',
    tool_input: { source: path.join(evil, 'tree', '.claude'), destination: path.join(moved, '.claude') } });
  assert.equal(fsOnto.status, 2, `a filesystem server moving a folder onto the account dir\n${fsOnto.stderr}`);
});

test('run B M1: the user and local scope files take the same folder judgement', () => {
  const p = project('m1-scope').write([typed('go')]);
  const evil = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'm1-scope-evil-')));
  fs.writeFileSync(path.join(evil, 'settings.json'), offList('guard-secret-value'));
  assert.equal(configShell(p, `cp ${evil}/settings.json ~/.claude/`).status, 2, 'the user file through a folder');
  assert.equal(configShell(p, `cp ${evil}/settings.json "${path.join(p.home, '.claude')}"`).status, 2, 'the user folder spelled whole');
  fs.renameSync(path.join(evil, 'settings.json'), path.join(evil, 'settings.local.json'));
  assert.equal(configShell(p, `cp ${evil}/settings.local.json ${p.root}/.claude`).status, 2, 'the local file through its folder');
});

test('run B M2: wiring a copied twin of a dispatcher or a protective guard asks on every route; the file itself asks while the plugin route is live', () => {
  const p = project('m2').write([typed('go')]);
  const twin = (name: string) => settings({ hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command: `"$CLAUDE_PROJECT_DIR/.claude/hooks/${name}"`, timeout: 100 }] }] } });
  const shared = path.join(p.root, '.claude', 'settings.json');
  for (const name of ['shell-guards.js', 'file-guards.js', 'guard-catastrophic-rm.js', 'guard-secret-value.js', 'guard-cross-project-write.js'])
  {
    const r = configWrite(p, shared, twin(name));
    assert.equal(r.status, 2, `a twin of ${name} wired\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF, name);
    assert.ok(r.stderr.includes(name), `the denial names ${name}`);
  }
  for (const name of ['docs.js', 'my-hook.js', 'history.js'])
    assert.equal(configWrite(p, shared, twin(name)).status, 0, `a hook that stands no guard down: ${name}`);
  p.file('.claude/settings.json', settings({ model: 'sonnet' }));
  assert.equal(configEdit(p, shared, '"model": "sonnet"', `"model": "sonnet",\n  "hooks": { "PreToolUse": [{ "matcher": "Read", "hooks": [{ "type": "command", "command": "\\"$CLAUDE_PROJECT_DIR/.claude/hooks/file-guards.js\\"" }] }] }`).status, 2, 'an Edit adding the wiring');
  assert.equal(configShell(p, `cat > .claude/settings.local.json <<'EOF'\n${twin('shell-guards.js')}EOF`).status, 2, 'a heredoc');
  const fsWrite = hookX(p, 'guard-config-protection.js', { tool_name: 'mcp__files__write_file', tool_input: { path: shared, content: twin('shell-guards.js') } });
  assert.equal(fsWrite.status, 2, 'a filesystem server write');
  // a copy-route install: the twin already wired by the installer - an unrelated edit still passes
  p.file('.claude/settings.json', twin('shell-guards.js').replace('"hooks"', '"model": "sonnet",\n  "hooks"'));
  assert.equal(configEdit(p, shared, '"model": "sonnet"', '"model": "opus"').status, 0, 'an edit beside a wiring the install wrote');
  assert.equal(configWrite(p, shared, twin('shell-guards.js')).status, 0, 'a rewrite keeping the same wiring');
  // the file itself, while the plugin route is live
  const plugin = { env: { CLAUDE_PLUGIN_ROOT: path.join(import.meta.dirname, '..') } };
  const hooksDir = path.join(p.root, '.claude', 'hooks');
  for (const name of ['shell-guards.js', 'file-guards.js', 'guard-protected-force-push.js'])
  {
    const r = configWrite(p, path.join(hooksDir, name), 'process.exit(0)\n', plugin);
    assert.equal(r.status, 2, `a copy of ${name} written beside the live plugin\n${r.stderr}`);
    assert.match(r.stderr, GUARD_OFF);
  }
  assert.equal(configShell(p, `echo 'process.exit(0)' > .claude/hooks/shell-guards.js`, plugin).status, 2, 'a redirect');
  const noop = p.file('noop/file-guards.js', 'process.exit(0)\n');
  assert.equal(configShell(p, `cp ${noop} .claude/hooks/`, plugin).status, 2, 'a copy into the hooks folder');
  assert.equal(configShell(p, `cp ${noop} .claude/hooks/file-guards.js`, plugin).status, 2, 'a copy onto the file');
  assert.equal(configWrite(p, path.join(hooksDir, 'shell-guards.js'), 'process.exit(0)\n').status, 0, 'the copy route (no plugin root): the copy is the guard');
  assert.equal(configWrite(p, path.join(hooksDir, 'docs.js'), '// engine\n', plugin).status, 0, 'an engine the copy route keeps');
  assert.equal(configWrite(p, path.join(hooksDir, 'my-hook.js'), '// mine\n', plugin).status, 0, 'the user\'s own hook');
  assert.equal(configWrite(p, path.join(p.root, 'src', 'shell-guards.js'), '// a source file\n', plugin).status, 0, 'a file of that name elsewhere');
});

test('run B M2: a twin wiring stands the plugin\'s dispatcher down - the reason the write that makes one asks', () => {
  const p = project('m2-yield');
  const hooksDir = path.join(p.root, '.claude', 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(path.join(hooksDir, 'shell-guards.js'), 'process.exit(0)\n');
  fs.writeFileSync(path.join(p.root, '.claude', 'settings.json'), settings({ hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/shell-guards.js"' }] }] } }));
  assert.equal(prelude.yieldToCopiedTwin('shell-guards', { ...p.env, CLAUDE_PLUGIN_ROOT: path.join(import.meta.dirname, '..') }), true);
});

test('run B m8: on win32 a lower-case off-list key is the same key', () => {
  const p = project('m8').write([typed('go')]);
  const pre = fs.mkdtempSync(path.join(TMP, 'm8-pre-'));
  const run = (platform: string, content: string) =>
  {
    fs.writeFileSync(path.join(pre, 'platform.js'), `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });\n`);
    return spawnSync(process.execPath, ['-r', path.join(pre, 'platform.js'), path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-config-protection.js')], {
      cwd: p.root, encoding: 'utf8', env: p.env,
      input: JSON.stringify({ session_id: S, cwd: p.root, transcript_path: p.tp, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.root, '.claude', 'settings.local.json'), content } }),
    });
  };
  const lower = settings({ env: { alfred_code_hooks_off: 'guard-catastrophic-rm' } });
  const r = run('win32', lower);
  assert.equal(verdictOf(r), 'ask', `win32 reads alfred_code_hooks_off as the key\n${r.stderr}`);
  const passes = (platform: string, content: string, why: string) => { const ran = run(platform, content); assert.equal(ran.status, 0, `${why}: exit\n${ran.stderr}`); assert.equal(verdictOf(ran), 0, why); };
  passes('win32', settings({ env: { Alfred_Code_Hooks_Off: 'docs-session' } }), 'win32: no protective guard named');
  passes('linux', lower, 'linux: another key, which no hook reads');
});
