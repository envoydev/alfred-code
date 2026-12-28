// What the output masker reads for a command: every word it is given, and the folders its `cd` steps lead to.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
isolateHookSuite({ ownTmp: true });

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-secret-value.js');
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'masker-folders-')));
test.after(() => fs.rmSync(top, { recursive: true, force: true }));
// made up at run time, with no credential name and no credential shape: only the named file says what it is
const value = (n: number | string) => ['quiet', 'value', n].join('-');
const SET = (v: string) => `<set (${v.length} chars)>`;
let seq = 0;
// a project and a home side by side, the files given relative to each
function fixture(project: Record<string, string>, home: Record<string, string> = {}) {
  const root = path.join(top, `f${++seq}`);
  const [dir, house] = [path.join(root, 'proj'), path.join(root, 'home')];
  for (const [base, files] of [[dir, { '.alfred/install.json': '{}', ...project }], [house, { '.keep': '', ...home }]] as const) {
    for (const [rel, text] of Object.entries(files)) { const p = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  }
  return { dir, house };
}
function run(at: { dir: string, house: string }, payload: object, nodeArgs: string[] = []) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: at.dir, HOME: at.house, USERPROFILE: at.house, CLAUDE_CONFIG_DIR: path.join(at.house, '.claude') };
  return spawnSync(process.execPath, [...nodeArgs, HOOK], { input: JSON.stringify({ session_id: 'mf', cwd: at.dir, ...payload }), encoding: 'utf8', cwd: at.dir, env });
}
// what the model gets of a command's printed output: the masker's replacement, or the output as printed
function shown(at: { dir: string, house: string }, command: string, stdout: string, nodeArgs: string[] = []): string {
  const r = run(at, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false } }, nodeArgs);
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput.stdout : stdout;
}
const env = (n: number | string) => `PLAIN_NAME=${value(n)}\n`;
const masked = (n: number | string) => `PLAIN_NAME=${SET(value(n))}\n`;

test('a shell reader that cannot load withholds the output of a command that moves the shell', () => {
  const at = fixture({ '.env': env(1), 'deep/.env': env(2) });
  const preload = path.join(top, 'no-reader.cjs');
  fs.writeFileSync(preload, "const M = require('node:module'); const load = M._load;\nM._load = function (id, ...rest) { if (/shell-writes\\.mts$/.test(String(id))) throw new Error('not installed'); return load.call(this, id, ...rest); };\n");
  for (const command of ['cd deep && cat .env', 'pushd deep; cat .env', 'Set-Location deep; Get-Content .env']) {
    assert.match(shown(at, command, env(2), ['--require', preload]), /output withheld: the masker failed/, command);
  }
  assert.strictEqual(shown(at, 'cat .env', env(1), ['--require', preload]), masked(1), 'a command that stays put is masked as before');
});

test('a file named after very many other words is still masked', () => {
  const at = fixture({ 'deep/.env': env(3) });
  const words = Array.from({ length: 400 }, (_, i) => `n${i}.txt`).join(' ');
  assert.strictEqual(shown(at, `cat ${words} deep/.env`, env(3)), masked(3));
});

test('a background call that names a credential file after very many words is refused', () => {
  const at = fixture({ 'deep/.env': `API_KEY=${value(4)}\n` });
  const words = Array.from({ length: 100 }, (_, i) => `n${i}.txt`).join(' ');
  const r = legacyBlock(run(at, { hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: `cat ${words} deep/.env`, run_in_background: true } }));
  assert.strictEqual(r.status, 2, 'the call is refused');
  assert.match(r.stderr, /names a credential file \(\.env\)/);
});

test('a folder reached through steps the text spells out is followed', () => {
  const at = fixture({ 'deep/.env': env(5), '.git/HEAD': 'ref: refs/heads/main\n' }, { 'deep/.env': env(6), 'other/.env': env(7) });
  for (const [command, n] of [
    ['cd ~ && cd deep && cat .env', 6],
    ['cd && cd deep && cat .env', 6],
    ['D=deep; cd "$D" && cat .env', 5],
    ["bash -c 'cd deep && cat .env'", 5],
    ["cd ~ && bash -c 'cd other && cat .env'", 7],
    ['cd -- ~/other && cat .env', 7],
    ['cd "$(git rev-parse --show-toplevel)/deep" && cat .env', 5],
  ] as const) assert.strictEqual(shown(at, command, env(n)), masked(n), command);
});

test('a folder that cannot be told from the text is looked for in the project', () => {
  const at = fixture({ 'a/b/.env': env(8), 'c/keys/id_rsa': '-', 'c/config/.env.local': env(9), 'node_modules/x/.keep': '' });
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && cat .env', env(8)), masked(8));
  assert.strictEqual(shown(at, 'cd "$(cat where.txt)" && cat config/.env.local', env(9)), masked(9));
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && cat .env*', env(9)), masked(9));
});

test('more files of one name than the masker reads withholds the output, with the reason', () => {
  const at = fixture(Object.fromEntries(Array.from({ length: 210 }, (_, i) => [`p${i}/.env`, env(100 + i)])));
  assert.match(shown(at, 'cd "$ELSEWHERE" && cat .env', env(100)), /output withheld: .*cd .*folder/);
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && npm test', 'all good\n'), 'all good\n', 'no credential file is named');
  assert.strictEqual(shown(at, 'cd p1 && cat .env', env(101)), masked(101), 'a folder the text names is read alone');
});

// a call of the shell route before it runs, where no masker follows it
function refused(at: { dir: string, house: string }, command: string, tool = 'Bash'): boolean {
  const r = run(at, { hook_event_name: 'PreToolUse', tool_name: tool, permission_mode: 'default', tool_input: { command, ...(tool === 'Bash' ? { run_in_background: true } : {}) } });
  assert.notStrictEqual(r.status, 1, r.stderr.slice(0, 300));
  return legacyBlock(r).status === 2;
}

test('a word the reader throws on withholds the output', () => {
  const at = fixture({ '.env': env(10) });
  const preload = path.join(top, 'throwing-reader.cjs');
  fs.writeFileSync(preload, "const M = require('node:module'); const load = M._load;\nM._load = function (id, ...rest) { const out = load.call(this, id, ...rest); if (!/shell-writes\\.mts$/.test(String(id))) return out;\n  return { ...out, nativePath: (p) => { if (String(p).includes('unreadable')) throw new Error('no'); return out.nativePath(p); } }; };\n");
  assert.match(shown(at, 'cat unreadable.txt .env', env(10), ['--require', preload]), /output withheld: the masker failed/);
});

test('a heredoc body that no shell runs is data, and one a shell runs is read', () => {
  const at = fixture({ '.env': env(1001), 'deep/.env': env(11), ...Object.fromEntries(Array.from({ length: 210 }, (_, i) => [`p${i}/.env`, env(1000 + i)])) });
  for (const command of ['cat <<EOF > setup.sh\ncd build\nEOF\ncat .env', "cat <<'EOF' > setup.sh\ncd build\nEOF\ncat .env"]) assert.strictEqual(shown(at, command, env(1001)), masked(1001), command);
  for (const command of ['bash <<EOF\ncd deep && cat .env\nEOF', 'ssh host bash <<EOF\ncd deep && cat .env\nEOF', 'cat <<EOF | sh\ncd deep && cat .env\nEOF', 'cat <<EOF\n$(cd deep && cat .env)\nEOF']) assert.strictEqual(shown(at, command, env(11)), masked(11), command);
});

test('a heredoc body that a later step runs still adds its folders to look in', () => {
  const at = fixture({ 'deep/.env': env(16) });
  const steps = 'cd deep\ncat .env\nE';
  const code = 'cd deep && cat .env';
  const printed = [
    ...['bash s.sh', './s.sh', '. ./s.sh'].map((then) => `cat > s.sh <<'E'\n${steps}\n${then}`),
    `tee s.sh <<'E'\n${steps}\nbash s.sh`,
    `cat > s.sh <<'E' && chmod +x s.sh && ./s.sh\n${steps}`,
    `python3 - <<'E'\nimport subprocess\nsubprocess.run("${code}", shell=True)\nE`,
    `node - <<'E'\nrequire('child_process').execSync('${code}', { stdio: 'inherit' })\nE`,
    `perl <<'E'\nsystem("${code}");\nE`,
    `cat <<'E' |\n${steps}\nbash`,
    `X=$(cat <<'E'\n${steps}\n)\neval "$X"`,
    `"$BASH" <<'E'\n${steps}`,
  ].filter((command) => shown(at, command, env(16)) !== masked(16));
  assert.deepStrictEqual(printed, []);
});

test('the folders a command moves to leave room for the folders it names', () => {
  const at = fixture({ 'deep/.env': env(17), ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`q${i}/.keep`, ''])) });
  const printed = [7, 13, 14].filter((count) => {
    const moves = Array.from({ length: count }, (_, i) => `(cd q${i} && ls); `).join('');
    return shown(at, `cat > n.txt <<'E'\nnote\nE\n${moves}find ./deep -name .env -exec cat {} +`, env(17)) !== masked(17);
  });
  assert.deepStrictEqual(printed, []);
});

test('where the folders cannot be spelled out, the check of a call reads the cds as written', () => {
  const at = fixture({ 'deep/.env': `API_KEY=${value('kept')}\n` });
  const preload = path.join(top, 'no-spelling.cjs');
  fs.writeFileSync(preload, "const M = require('node:module'); const load = M._load;\nM._load = function (id, ...rest) { const out = load.call(this, id, ...rest); if (!/shell-writes\\.mts$/.test(String(id))) return out;\n  return { ...out, shellVars: (...a) => { if (/spelledCds/.test(new Error().stack)) throw new Error('no'); return out.shellVars(...a); } }; };\n");
  const r = run(at, { hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: 'cd deep && cat .env', run_in_background: true } }, ['--require', preload]);
  assert.strictEqual(legacyBlock(r).status, 2, r.stderr.slice(0, 300));
});

test('the project walk reads 200 files of one name and withholds past them', () => {
  const at = fixture(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`p${i}/.env`, env(2000 + i)])));
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && cat .env', env(2199)), masked(2199));
  fs.mkdirSync(path.join(at.dir, 'one-more'));
  fs.writeFileSync(path.join(at.dir, 'one-more', '.env'), env(9));
  assert.match(shown(at, 'cd "$ELSEWHERE" && cat .env', env(2199)), /output withheld: .*too large to search for the file\. Do not repeat the command/);
});

test('a folder nobody can enter is passed over, and one that can be entered and not listed withholds', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const at = fixture({ 'deep/.env': env(12), 'shut/x': '', 'blind/x': '' });
  fs.chmodSync(path.join(at.dir, 'shut'), 0o000);
  try {
    assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && cat .env', env(12)), masked(12));
    fs.chmodSync(path.join(at.dir, 'blind'), 0o111);
    assert.match(shown(at, 'cd "$ELSEWHERE" && cat .env', env(12)), /output withheld: /);
  } finally {
    for (const d of ['shut', 'blind']) fs.chmodSync(path.join(at.dir, d), 0o755);
  }
});

test('a credential name written before the unknown folder, or holding a blank, is looked for', () => {
  const at = fixture({ 'deep/.env': env(13), 'my dir/.env.local': env(14) });
  assert.strictEqual(shown(at, 'F=.env; cd "$ELSEWHERE" && cat "$F"', env(13)), masked(13));
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && cat "my dir/.env.local"', env(14)), masked(14));
});

test('a script nested past the depth that is read withholds the output of a command that moves the shell', () => {
  const at = fixture({ 'deep/.env': env(15) });
  const handed = (script: string) => `bash -c '${script.replace(/'/g, "'\\''")}'`;
  assert.match(shown(at, handed(handed(handed(handed('cd deep && cat .env')))), env(15)), /output withheld: /);
  assert.strictEqual(shown(at, handed(handed(handed('cd deep && cat .env'))), env(15)), masked(15));
});

test('the check of a call no masker follows reads the folders the text spells out', () => {
  const keyed = `API_KEY=${value('keyed')}\n`;
  const at = fixture({ 'deep/.env': keyed, '.git/HEAD': 'ref: refs/heads/main\n' }, { 'far/.env': keyed });
  for (const tool of ['Bash', 'PowerShell', 'Monitor']) {
    for (const command of ['D=deep; cd "$D" && cat .env', 'cd ~ && cd far && cat .env', 'cd ~/far && cat .env', 'cd "$PWD/deep" && cat .env', 'cd "$CLAUDE_PROJECT_DIR/deep" && cat .env']) {
      assert.ok(refused(at, command, tool), `${tool}: ${command}`);
    }
    for (const command of ['npm run dev', 'npx vitest --watch', 'docker compose up -d', 'D=deep; cd "$D" && npm run dev', 'cd "$ELSEWHERE" && docker compose up -d']) {
      assert.ok(!refused(at, command, tool), `${tool}: ${command}`);
    }
  }
});

// commands that name a credential file in a word that leads to no file the masker read
const UNREAD: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'a variable or a substitution in the path': ['cat "$D/.env"', 'D=deep; cat "$D/.env"', 'cat "$(git rev-parse --show-toplevel)/deep/.env"', 'cat "$(printf deep)/.env"', 'F=env; cat "deep/.$F" .env.$F'],
  'a glob': ['cd deep && cat .env*', 'cat */.env', 'cat d*/.env', 'cat ./*/.env*'],
  'a loop': ['for d in a deep; do cat "$d/.env"; done', 'while read d; do cat "$d/.env"; done < list'],
  'a folder given to the program': ['git -C deep show HEAD:.env', 'env -C deep cat .env', 'tar -C deep -cf - .env | tar -xOf -'],
  'a file found by a program': ["find . -name '.env*' -exec cat {} +", 'find . -name .env -exec cat {} +', "find . -name '.env*' | xargs cat", 'fd .env -x cat', "fd -H -g '.env*' -X cat", "grep -rh '' --include='.env*' ."],
});

test('a credential file named in a word that leads to no file is looked for in the project', () => {
  for (const at of [fixture({ '.env': env(20), 'deep/.env': env(21), 'a/x': '' }), fixture({ 'deep/.env': env(21), 'a/x': '' })]) {
    for (const [form, commands] of Object.entries(UNREAD)) {
      assert.deepStrictEqual(commands.filter((command) => shown(at, command, env(21)) !== masked(21)), [], form);
    }
  }
});

test('a name with no dot and a glob in the path are looked for', () => {
  const at = fixture({ 'deep/keys/id_rsa': '-', 'deep/certs/site.pem': '-', 'deep/.npmrc': `//r.example/:_authToken=${value(22)}\n` });
  assert.strictEqual(shown(at, 'cat */.npm*', `//r.example/:_authToken=${value(22)}\n`), `//r.example/:_authToken=${SET(value(22))}\n`);
});

// all of the masker's answer, the note on the error stream included
function answered(at: { dir: string, house: string }, command: string, stdout: string): { stdout: string, stderr: string } {
  const r = run(at, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false } });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput : { stdout, stderr: '' };
}

test('past the files that are read, what was read is masked and one line says so', () => {
  const at = fixture(Object.fromEntries(Array.from({ length: 210 }, (_, i) => [`p${String(i).padStart(3, '0')}/.env`, env(3000 + i)])));
  for (const command of ['cat */.env', 'git commit -m "docs: .env"', 'cat "$ELSEWHERE/.env"']) {
    const got = answered(at, command, env(3000));
    assert.strictEqual(got.stdout, masked(3000), command);
    assert.match(got.stderr, /^# credential guard: the search for the credential files this command names stopped at its limit.*\n/m, command);
  }
  assert.strictEqual(answered(at, 'npm test', 'all good\n').stderr, '', 'no credential file is named');
  assert.match(answered(at, 'cd "$ELSEWHERE" && cat .env', env(3000)).stdout, /output withheld: /, 'a lost cd still withholds');
});

test('the check of a call no masker follows looks for a file a word does not lead to', () => {
  const at = fixture({ 'deep/.env': `API_KEY=${value('kept')}\n`, 'a/x': '', 'README.md': 'notes\n' });
  const passed = Object.values(UNREAD).flat().filter((command) => !refused(at, command));
  assert.deepStrictEqual(passed, []);
  for (const tool of ['PowerShell', 'Monitor']) assert.ok(refused(at, 'cat */.env', tool), tool);
  const everyday = ['npm run dev', 'ls *.ts', 'find . -name "*.ts"', 'cat README.md', 'grep -rn ".*" a', "rg '\\.env' a", 'git commit -m "docs: notes on .env"', 'cat "$F"', 'ls */', 'echo "$HOME"', 'cp .env.example .env', 'echo ".env" >> .gitignore', 'mv .env.local .env.bak', 'touch .env'];
  assert.deepStrictEqual(everyday.filter((command) => refused(at, command)), []);
});

test('a glob that only could match a credential file refuses no everyday command', () => {
  const at = fixture({ 'web/credentials.json': JSON.stringify({ client_secret: value('kept') }), 'web/certs/site.key': '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n', 'web/.env': `API_KEY=${value('kept')}\n`, 'src/a.ts': '' });
  const everyday = ['ls *.json', 'ls *.pem', 'ls s*', 'ls c*', 'git add *.json', "git diff -- '*.json'", 'rm -f *.json', 'Remove-Item *.json', 'npx prettier --write *.json', 'npx prettier --write "**/*.json"',
    "find . -name '*.json'", "rg -g '*.json' version", "grep -rn foo --include='*.json' .", 'npx chokidar "**/*.json" -c "npm test"', 'echo "*.json" >> .prettierignore', 'chmod 600 *.key', 'echo "*.pem" >> .gitignore',
    'grep -rn "server.*" src', 'echo ".env*" >> .gitignore', 'ls -la .env*', 'ls *.env', 'git status .env', 'git add .env.example web'];
  for (const tool of ['Bash', 'PowerShell']) assert.deepStrictEqual(everyday.filter((command) => refused(at, command, tool)), [], tool);
});

test('a finder that names no folder has the deeper file looked for', () => {
  const at = fixture({ '.env': env(30), 'deep/.env': env(31) });
  const commands = ["rg -g .env ''", "rg -uu --glob=.env ''", "grep -r '' --include=.env", 'Get-ChildItem -Recurse -Filter .env | Get-Content', 'tar -xOf x.tar .env', 'unzip -p x.zip .env'];
  assert.deepStrictEqual(commands.filter((command) => shown(at, command, env(31)) !== masked(31)), []);
});

test('a brace, a default, a quote, letter case and a shell prefix in the path still name the file', () => {
  const at = fixture({ 'deep/.env': `API_KEY=${value(32)}\n` });
  const commands = ['cat "${D:-deep}/.env"', 'cat "${D%/}/.env"', 'cat "${D#./}/.env"', 'cat {a,deep}/.env', 'cat deep/.env{,.local}', 'bash -lc "cat \\"\\$D/.env\\""',
    'cat "$D/.ENV"', "find . -iname '.ENV' -exec cat {} +", 'cat $env:X\\.env', 'cat %D%\\.env'];
  const out = `API_KEY=${value(32)}\n`;
  assert.deepStrictEqual(commands.filter((command) => shown(at, command, out) !== `API_KEY=${SET(value(32))}\n`), [], 'after the call');
  assert.deepStrictEqual(commands.filter((command) => !refused(at, command)), [], 'before it');
});

test('a command that only lists names starts no search', () => {
  const at = fixture({ 'web/.env': env(33) });
  for (const command of ['ls .env*', 'ls -a */.env', 'git add */.env', 'git status "$D/.env"']) assert.strictEqual(shown(at, command, env(33)), env(33), command);
  assert.strictEqual(shown(at, 'ls */.env && cat */.env', env(33)), masked(33));
});

test('the check says in one line that its search stopped at a limit, and refuses nothing for it', () => {
  // a key file by its name that holds none, so no file of the search refuses the call
  const at = fixture(Object.fromEntries(Array.from({ length: 210 }, (_, i) => [`p${String(i).padStart(3, '0')}/note.pem`, 'not a key\n'])));
  const r = run(at, { hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: 'cat */*.pem', run_in_background: true } });
  assert.strictEqual(legacyBlock(r).status, 0, r.stderr.slice(0, 300));
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /^# credential guard: the search .* stopped at its limit[^\n]*$/);
});

test('a search its time stops masks what it read, adds its line and withholds nothing', () => {
  const at = fixture({ 'a-slow/x': '', 'z/deep/.env': env(34) });
  const preload = path.join(top, 'slow-folder.cjs');
  fs.writeFileSync(preload, "const fs = require('node:fs'); const list = fs.readdirSync;\nfs.readdirSync = (dir, ...rest) => { if (String(dir).endsWith('a-slow')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200); return list(dir, ...rest); };\n");
  for (const command of ['grep -rn ".env" z', 'cat .env*', 'tar -czf x.tgz --exclude=.env .', 'cat */.env']) {
    const r = run(at, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'all good\n', stderr: '', interrupted: false, isImage: false } }, ['--require', preload]);
    const got = JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput;
    assert.strictEqual(got.stdout, 'all good\n', command);
    assert.match(got.stderr, /stopped at its limit/, command);
  }
});

// commands that name a dotenv and print none of its values: they leave it out, list it, search for the word or load it
const PRINTS_NOTHING: readonly string[] = Object.freeze(['tar --exclude .env -czf x.tgz .', 'tar --exclude=.env -czf x.tgz .', 'rsync -a --exclude .env . host:/srv/', "zip -r x.zip . -x '*.env'",
  "find . -name '.env*'", "find . -name '.env*' | wc -l", "/usr/bin/find . -name '.env*' | sort | head", 'fd .env', 'grep -rn ".env" .', 'rg .env', 'rg -g "*.ts" .env src', 'git grep -n .env', '. ./.env', 'source ./.env && npm start',
  'docker build --secret id=e,src=.env .', 'docker run -v ./src:/src --env-file .env x', 'node --env-file-if-exists=.env server', 'npx dotenv -e .env -- node server', 'npx dotenv -e .env -- npm run build --prefix src', "find . -name '.env*' | xargs grep -l .env"]);

test('a command that names a dotenv and prints none of it is not refused for a deeper one', () => {
  const at = fixture({ 'web/.env': `API_KEY=${value(35)}\n`, 'src/a.ts': '' });
  for (const tool of ['Bash', 'PowerShell']) assert.deepStrictEqual(PRINTS_NOTHING.filter((command) => refused(at, command, tool)), [], tool);
  const printing = ["find . -name '.env*' -exec cat {} +", "find . -name '.env*' | xargs cat", "find . -name '.env*' | while read f; do cat \"$f\"; done", "cat $(find . -name '.env*')", 'fd .env -x cat', "rg -g .env ''", "grep -r '' --include=.env",
    'grep -e KEY -r . --include=.env', 'tar -xOf x.tar .env', "git grep -h '' -- '*.env'", "/usr/bin/find . -name '.env' -exec cat {} +", 'env -C web cat ./.env'];
  assert.deepStrictEqual(printing.filter((command) => !refused(at, command)), []);
});

test('a brace word longer than any path is not expanded by the search', async () => {
  const { unledNames } = await import('../stack/hooks/guard-secret-value-named.mts');
  const { guardSecretValueState } = await import('../stack/hooks/guard-secret-value-state.mts');
  guardSecretValueState.nativePath = (p: unknown) => String(p);
  guardSecretValueState.HOME = top;
  const word = `${'{a,b}/'.repeat(40000)}.env`;
  const started = Date.now();
  unledNames([word], 'cat', [top], new Set(), () => false);
  assert.ok(Date.now() - started < 1500, `${Date.now() - started} ms`);
});
