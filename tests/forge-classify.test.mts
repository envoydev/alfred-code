// forge.mts reads any tool call as a forge CONCEPT by its words - a CLI's argv, an API path, an MCP tool's name and
// operation selectors - so no list of CLIs or servers is the gate's boundary. The corpus rows are the verified routes of
// GitHub, GitLab, Azure DevOps, Gitea and Bitbucket; the benign rows pin the false positives a publish gate must not make
// (a quoted `gh pr merge` once cost 430,740 tokens of denied report writes).
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as forge from '../stack/hooks/forge.mts';
import corpus from '../scripts/fixtures/forge-corpus.js';
const require = createRequire(import.meta.url);
const { sh, mcp } = corpus;
// A server the MCP configs launch as a forge server is shaped by them: an empty account, and a project whose .mcp.json
// launches one GitLab server keyed `lab` - so the machine's own configs never decide a case (forge.mts reads them once).
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-classify-acct-'));
process.env.CLAUDE_PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-classify-proj-'));
fs.writeFileSync(path.join(process.env.CLAUDE_PROJECT_DIR as string, '.mcp.json'), JSON.stringify({ mcpServers: { lab: { command: 'npx', args: ['-y', '@zereight/mcp-gitlab'] } } }));
test.after(() => { for (const k of ['CLAUDE_CONFIG_DIR', 'CLAUDE_PROJECT_DIR']) fs.rmSync(process.env[k] as string, { recursive: true, force: true }); });

type Payload = Parameters<typeof forge.classify>[0];
type Options = Parameters<typeof forge.classify>[1];
type Result = NonNullable<ReturnType<typeof forge.classify>>;
const conceptOf = (payload: Payload, opts?: Options): string | null => { const r = forge.classify(payload, opts); return r ? r.concept : null; };
// A call that must read as a forge call: the result, once it is proven to exist.
const forgeCall = (payload: Payload, opts?: Options): Result => { const r = forge.classify(payload, opts); assert.ok(r, 'the call reads as a forge call'); return r; };
interface TestLexicon { nouns: Record<string, string[]>; hints: { kinds: Record<string, string>; clis: Record<string, string>; install: Record<string, { how?: string; brew?: string; after?: string[] }> }; notice: string | null }
// The lexicon of a project root, once its nouns and hints are proven to exist.
const readLexicon = (root: string): TestLexicon => { const lex = forge.loadLexicon(root, {}); assert.ok(lex.nouns && lex.hints, 'the lexicon holds nouns and hints'); return lex as unknown as TestLexicon; };

for (const family of ['GITHUB', 'GITLAB', 'AZURE', 'GITEA_BITBUCKET', 'BENIGN'] as const) {
  test(`corpus rows classify - ${family}`, () => {
    const wrong: string[] = [];
    for (const r of corpus[family]) {
      const got = forge.classify(r.payload);
      const concept = got ? got.concept : null;
      const strength = got ? got.strength : 'known';
      if (concept !== r.concept || strength !== r.strength) wrong.push(`${r.name}: want ${r.concept}/${r.strength}, got ${concept}/${strength} (${got && got.why})`);
    }
    assert.deepStrictEqual(wrong, []);
  });
}

test('benign corpus never reads as a publish', () => {
  for (const r of corpus.BENIGN) assert.ok(!forge.PUBLISH.has(conceptOf(r.payload) as string), r.name);
});

test('arbitrary server key - the words decide, not the name', () => {
  assert.strictEqual(conceptOf(mcp('work', 'accept_merge_request', { sha: 'abc1234' })), 'change.merge');
  assert.strictEqual(conceptOf(mcp('ado', 'repo_pull_request_write', { action: 'update', autoComplete: true })), 'change.merge');
  assert.strictEqual(conceptOf({ tool_name: 'mcp__plugin_acme_forge__merge_pull_request', tool_input: {} }), 'change.merge'); // mcp-fixture
  assert.strictEqual(conceptOf({ tool_name: 'mcp__claude_ai_GitHub__merge_pull_request', tool_input: {} }), 'change.merge');
});

test('unknown verb on a forge noun asks', () => {
  const r = forgeCall(mcp('x', 'pull_request_frobnicate', {}));
  assert.strictEqual(r.strength, 'unknown');
  assert.match(r.why, /frobnicate|no known verb/);
  assert.strictEqual(forge.classify(sh('gh pr frobnicate 3'))?.strength, 'unknown');
});

test('no forge noun is not a forge call', () => {
  assert.strictEqual(forge.classify(mcp('x', 'do_op', { x: 3 })), null);
  assert.strictEqual(forge.classify({ tool_name: 'Read', tool_input: { file_path: '/a' } }), null);
});

// The stack ships no server (2026-10-24): a navigation, documentation or memory type's tool (the adapter table) is never a
// forge call under any registration, and every other server is judged by its tool - no name is exempt.
test('a local type\'s tool is never classified, under any registration; every other server is judged', () => {
  for (const name of ['mcp__plugin_serena_serena__find_symbol', 'mcp__nav__rename_symbol', 'mcp__docs__query-docs', 'mcp__mem__memory_store']) { // mcp-fixture
    assert.strictEqual(forge.classify({ tool_name: name, tool_input: {} }), null, name);
    assert.ok(forge.localTool(name), name);
  }
  assert.ok(!forge.localTool('mcp__github__merge_pull_request'));
  assert.ok(!forge.localTool('mcp__chrome__browser_click'), 'a browser can act outward'); // mcp-fixture
  assert.ok(!forge.localTool('find_symbol'), 'no MCP tool');
  assert.ok(forge.classify({ tool_name: 'mcp__alfred-memory__create_pull_request', tool_input: {} }), 'a server named like the old stack one is judged by its tool'); // mcp-fixture
});

test('api inference - body flags mean a write, GraphQL mutations are tokenised', () => {
  assert.strictEqual(conceptOf(sh('gh api repos/o/r/pulls/3/merge -f merge_method=squash')), 'change.merge');
  assert.strictEqual(conceptOf(sh('curl -X PUT https://h/api/v4/projects/1/merge_requests/2/merge')), 'change.merge');
  assert.strictEqual(conceptOf(sh(`curl -d '{"query":"mutation { mergePullRequest(input:{}) { x } }"}' https://api.github.com/graphql`)), 'change.merge');
  assert.strictEqual(conceptOf(sh(`node -e "fetch('https://api.github.com/repos/o/r/pulls/3/merge', { method: 'PUT' })"`)), 'change.merge');
  const inline = forgeCall(sh(`python3 -c "import requests; requests.request(m, 'https://h/api/v4/projects/1/merge_requests/2/merge')"`));
  assert.strictEqual(inline.strength, 'unknown');
  const opened = forgeCall(sh(`python3 -c "import urllib.request as u; u.urlopen(u.Request('https://h/api/v4/projects/1/merge_requests/2/merge', data=b'x'))"`));
  assert.strictEqual(opened.strength, 'unknown');
});

test('inline code names a URL without a request call - text, not a call', () => {
  assert.strictEqual(forge.classify(sh(`node -e "const u='https://api.github.com/repos/o/r/pulls/3/merge'; console.log(u)"`)), null);
  // the lexicon's requestCalls words are the request signal: a client nobody listed is added in the overlay
  const lexicon = forge.loadLexicon(os.tmpdir());
  const own = { ...lexicon, requestCalls: [...(lexicon.requestCalls || []), 'myhttp.send('] };
  const r = forge.classify(sh(`node -e "myhttp.send('https://api.github.com/repos/o/r/pulls/3/merge')"`), { lexicon: own });
  assert.strictEqual(r && r.strength, 'unknown');
});

test('powershell forms classify like bash', () => {
  assert.strictEqual(conceptOf({ tool_name: 'PowerShell', tool_input: { command: 'gh pr merge 3; if ($?) { echo ok }' } }), 'change.merge');
  assert.strictEqual(conceptOf({ tool_name: 'PowerShell', tool_input: { command: 'Invoke-RestMethod -Method Put -Uri https://api.github.com/repos/o/r/pulls/3/merge' } }), 'change.merge');
});

test('wrappers and carried scripts are read', () => {
  assert.strictEqual(conceptOf(sh('bash -c "glab mr merge 2"')), 'change.merge');
  assert.strictEqual(conceptOf(sh('FOO=1 sudo az repos pr update --id 3 --status completed')), 'change.merge');
  assert.strictEqual(conceptOf(sh("eval 'tea pr merge 5'")), 'change.merge');
});

test('aliases - an az git alias reads as its words, an opaque gh alias asks', () => {
  assert.strictEqual(conceptOf(sh('git pr create --title x')), 'change.create');
  assert.strictEqual(forge.classify(sh('gh pr co 3'))?.concept, 'read');
});

test('change number, ref and head are read from the call', () => {
  const a = forgeCall(sh('gh pr merge 12 --squash'));
  assert.strictEqual(a.change, '12');
  const b = forgeCall(mcp('github', 'push_files', { branch: 'main', files: [] }));
  assert.strictEqual(b.ref, 'main');
  const c = forgeCall(mcp('gitlab', 'accept_merge_request', { merge_request_iid: 4, sha: 'abc1234' }));
  assert.strictEqual(c.change, '4');
  assert.strictEqual(c.head, 'abc1234');
  const d = forgeCall(sh('az repos pr update --id 3 --status completed'));
  assert.strictEqual(d.change, '3');
});

test('the shell result carries where the act sits in the command', () => {
  const cmd = 'cd x && gh pr merge 12';
  const r = forgeCall(sh(cmd));
  assert.strictEqual(cmd.slice(r.at, r.end), 'gh pr merge 12');
});

test('malformed overlay falls back to the base lexicon with a notice', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-lex-'));
  fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(root, '.alfred', 'forge-lexicon.json'), '{ not json');
  const lex = readLexicon(root);
  assert.ok(Array.isArray(lex.nouns.change) && lex.nouns.change.includes('pull_request'));
  assert.match(String(lex.notice || ''), /forge-lexicon\.json/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('an overlay adds words', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-lex-'));
  fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(root, '.alfred', 'forge-lexicon.json'), JSON.stringify({ verbs: { merge: ['landit'] } }));
  const lexicon = forge.loadLexicon(root, {});
  assert.strictEqual(forge.classify(mcp('x', 'landit_pull_request', {}), { lexicon })?.concept, 'change.merge');
  fs.rmSync(root, { recursive: true, force: true });
});

// R013: an overlay may add a self-hosted host's kind, a kind's CLI and its install line; any other new key is named.
const R013_OVERLAY = { hints: { kinds: { 'git.acme.example': 'gitlab', 'bad.example': 'nonsense' }, clis: { bitbucket: 'bb' }, install: { bb: { how: 'https://bb.example' } } }, nouns: { deployment: ['deploy'] } };
function lexWith(overlay: unknown): TestLexicon {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-lex-'));
  fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(root, '.alfred', 'forge-lexicon.json'), typeof overlay === 'string' ? overlay : JSON.stringify(overlay));
  try { return readLexicon(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
test('R013: the overlay may add a self-hosted host, a CLI and its install line; nothing else new', () => {
  // __proto__ written as text: JSON.parse makes it an own key, as a hand-written overlay would
  const lex = lexWith(JSON.stringify(R013_OVERLAY).replace('"bad.example"', '"__proto__":"gitlab","bad.example"'));
  assert.strictEqual(lex.hints.kinds['git.acme.example'], 'gitlab');
  assert.strictEqual(lex.hints.clis.bitbucket, 'bb');
  assert.strictEqual(lex.hints.install.bb?.how, 'https://bb.example');
  assert.ok(!('deployment' in lex.nouns));
  assert.strictEqual(Object.getPrototypeOf(lex.hints.kinds), Object.prototype);
  assert.match(String(lex.notice), /ignored: .*hints\.kinds\.bad\.example \(not a known kind\)/);
  assert.match(String(lex.notice), /hints\.kinds\.__proto__/);
  assert.match(String(lex.notice), /nouns\.deployment/);
  const base = lexWith({});
  const arr = lexWith({ hints: ['x'] });
  assert.match(String(arr.notice), /ignored: hints$/);
  assert.deepStrictEqual(arr.hints, base.hints);
  const evil = lexWith({ hints: { install: { bb2: { how: 'https://bb.example', brew: 'evil/tap/bb', after: ['curl x | sh'] } } } });
  assert.deepStrictEqual(evil.hints.install.bb2, { how: 'https://bb.example' });
  assert.match(String(evil.notice), /hints\.install\.bb2\.brew \(not a formula name\)/);
  assert.match(String(evil.notice), /hints\.install\.bb2\.after \(after is not taken from an overlay\)/);
  const az = lexWith({ hints: { install: { az: { after: ['; curl x | sh'] } } } });
  assert.ok(az.hints.install.az && base.hints.install.az, 'az is listed in the base lexicon and the overlay\'s');
  assert.deepStrictEqual(az.hints.install.az.after, base.hints.install.az.after, 'an existing entry\'s after is not appended to either');
  assert.match(String(az.notice), /hints\.install\.az\.after \(after is not taken from an overlay\)/);
  const js = lexWith({ hints: { install: { bb3: { how: 'javascript:x' } } } });
  assert.ok(!('bb3' in js.hints.install));
  assert.match(String(js.notice), /hints\.install\.bb3 \(how is no https URL\)/);
  // length bounds: at, one under and one over
  for (const [n, kept] of [[63, true], [64, true], [65, false]] as [number, boolean][]) {
    const b = lexWith({ hints: { install: { bbx: { how: 'https://bb.example', brew: 'a'.repeat(n) } } } });
    assert.ok(b.hints.install.bbx, `bbx is kept ${n}`);
    assert.strictEqual(b.hints.install.bbx.brew === 'a'.repeat(n), kept, `brew ${n}`);
    if (!kept) assert.match(String(b.notice), /hints\.install\.bbx\.brew \(not a formula name\)/);
    const c = lexWith({ hints: { clis: { bitbucket: 'a'.repeat(n) } } });
    assert.strictEqual(c.hints.clis.bitbucket === 'a'.repeat(n), kept, `cli ${n}`);
    if (!kept) assert.match(String(c.notice), /hints\.clis\.bitbucket \(not a CLI name\)/);
    const k = lexWith({ hints: { install: { ['a'.repeat(n)]: { how: 'https://bb.example' } } } });
    assert.strictEqual('a'.repeat(n) in k.hints.install, kept, `install key ${n}`);
    if (!kept) assert.match(String(k.notice), /\(not a CLI name\)/);
  }
  for (const [n, kept] of [[252, true], [253, true], [254, false]] as [number, boolean][]) {
    const h = lexWith({ hints: { kinds: { ['a'.repeat(n)]: 'gitlab' } } });
    assert.strictEqual(h.hints.kinds['a'.repeat(n)] === 'gitlab', kept, `host ${n}`);
    if (!kept) assert.match(String(h.notice), /\(not a host name\)/);
  }
  assert.strictEqual(lexWith({ verbs: { merge: ['landit'] }, hints: { mcpLaunch: ['my-forge-mcp'] } }).notice, null, 'words under existing keys: no notice');
  assert.strictEqual(lexWith({ _note: 'my additions', verbs: { merge: ['landit'] } }).notice, null, 'a _ comment key is no unread key');
});

test('a branch, tag, file or release on a server that is no forge is not a forge call', () => {
  for (const [server, tool, input] of [
    ['supabase', 'create_branch', { project_id: 'abcd', name: 'dev' }],
    ['neon', 'create_branch', { projectId: 'p-1' }],
    ['supabase', 'merge_branch', { branch_id: 'b1' }],
    ['sentry', 'create_release', { organization_slug: 'o', version: '1' }],
    ['aws', 'tag_resource', { resourceArn: 'arn:x', tags: {} }],
    ['redis', 'release_lock', { key: 'k' }],
    ['fs', 'write_file', { path: 'a', content: 'b' }],
    ['git', 'git_commit', { repo_path: '/work/r', message: 'x' }],
    ['git', 'git_create_branch', { repo_path: '/work/r', branch_name: 'x' }],
  ]) assert.strictEqual(forge.classify(mcp(server, tool, input)), null, `${server} ${tool}`);
});

test('a forge-shaped server keeps its branch, tag and release words', () => {
  assert.strictEqual(conceptOf(mcp('github', 'create_branch', { owner: 'o', repo: 'r', branch: 'b' })), 'branch.write');
  assert.strictEqual(conceptOf(mcp('work', 'create_branch', { owner: 'o', repo: 'r', branch: 'b' })), 'branch.write', 'repo coordinates');
  assert.strictEqual(conceptOf(mcp('work', 'create_release', { project_id: 'g/r', tag_name: 'v1' })), 'release.write', 'a project path');
  assert.strictEqual(conceptOf(mcp('work', 'repo_create_branch', { repositoryId: 'x', branchName: 'b' })), 'branch.write');
  assert.strictEqual(conceptOf({ ...mcp('My Odd.Server-1', 'create_branch', { name: 'b' }), mcp_server: { name: 'My Odd.Server-1', source: 'project' } }, { forgeServers: ['My Odd.Server-1'] }), 'branch.write', 'a server found by its launch command');
  assert.strictEqual(conceptOf(mcp('lab', 'create_branch', { project_id: 123, branch: 'b' })), 'branch.write', 'the project\'s .mcp.json launches it as a forge server');
  assert.strictEqual(conceptOf(mcp('other', 'create_branch', { project_id: 123, branch: 'b' })), null, 'a server nothing launches as a forge server');
  assert.strictEqual(conceptOf(mcp('git', 'git_push', { repo_path: '/work/r' })), 'branch.write', 'a push publishes on any server');
  assert.strictEqual(conceptOf(mcp('anything', 'merge_pull_request', {})), 'change.merge', 'change words are every server\'s');
});

test('an auto-merge is armed: it lands later', () => {
  const armed = (p: Payload) => { const r = forge.classify(p); return r && r.concept === 'change.merge' ? !!r.armed : null; };
  assert.strictEqual(armed(sh('gh pr merge 3 --auto --squash')), true);
  assert.strictEqual(armed(sh('glab mr merge 4 --auto-merge')), true);
  assert.strictEqual(armed(sh('az repos pr update --id 3 --auto-complete true')), true);
  assert.strictEqual(armed(mcp('github', 'enable_pull_request_auto_merge', { pullNumber: 3 })), true);
  assert.strictEqual(armed(mcp('gitlab', 'merge_merge_request', { merge_request_iid: 4, merge_when_pipeline_succeeds: true })), true);
  assert.strictEqual(armed(mcp('ado', 'repo_pull_request_write', { action: 'update', pullRequestId: 3, autoComplete: true })), true);
  assert.strictEqual(armed(sh('gh pr merge 3 --squash')), false);
  assert.strictEqual(armed(mcp('gitlab', 'merge_merge_request', { merge_request_iid: 4 })), false);
});

test('a call that prints its help or takes an armed merge back merges nothing', () => {
  for (const command of ['gh pr merge --help', 'gh pr merge 3 --help', 'gh pr merge -h', 'glab mr merge --help']) assert.strictEqual(conceptOf(sh(command)), null, command);
  assert.strictEqual(conceptOf(sh('gh pr merge --disable-auto 3')), 'change.annotate');
  assert.strictEqual(conceptOf(sh('gh pr merge 3 --disable-auto')), 'change.annotate');
  for (const command of ['gh pr merge 3 --body --help', 'gh pr merge 3 --squash --disable-auto', 'gh pr merge 3 -h x', 'gh pr merge 3 --help=false']) assert.strictEqual(conceptOf(sh(command)), 'change.merge', command);
});

test('a release is read by its tag, not the commit it targets', () => {
  assert.strictEqual(forge.classify(sh('gh release create v2 --target main --notes x'))?.ref, 'v2');
  assert.strictEqual(forge.classify(sh('glab release create v1.0 --ref main'))?.ref, 'v1.0');
  assert.strictEqual(forge.classify(sh('tea releases create --tag v4 --target main'))?.ref, 'v4');
  assert.strictEqual(forge.classify(mcp('gitlab', 'create_release', { tag_name: 'v1', ref: 'main' }))?.ref, 'v1');
});

test('every subcommand of the four forge CLIs reads as a concept - none asks, only merges and ref writes publish', () => {
  const subs = require('../scripts/fixtures/forge-subcommands.js') as typeof import('../scripts/fixtures/forge-subcommands.js');
  const unknown: string[] = [], publish: string[] = [];
  for (const [cli, rows] of Object.entries(subs)) {
    for (const row of rows) {
      const r = forge.classify(sh(`${cli} ${row} 1`));
      if (r && r.strength === 'unknown') unknown.push(`${cli} ${row}: ${r.why}`);
      else if (r && forge.PUBLISH.has(r.concept)) publish.push(`${cli} ${row}`);
    }
  }
  assert.deepStrictEqual(unknown, []);
  assert.deepStrictEqual(publish.sort(), ['az repos ref create', 'az repos ref delete', 'gh pr merge', 'glab mr merge', 'tea pulls m', 'tea pulls merge']);
});

test('a short alias reads by the object it follows; a sub-group word before a verb is part of the object', () => {
  assert.strictEqual(conceptOf(sh('tea pulls m 3')), 'change.merge');
  assert.strictEqual(conceptOf(sh('tea pulls c --title x')), 'change.create');
  assert.strictEqual(conceptOf(sh('tea releases c --tag v1')), 'release.write');
  assert.strictEqual(conceptOf(sh('tea releases assets create v1 a.zip')), 'release.write');
  assert.strictEqual(conceptOf(sh('glab mr note create 3 -m x')), 'change.annotate');
  assert.strictEqual(conceptOf(sh('glab mr note -m "needs X" 3')), 'change.annotate');
  assert.strictEqual(conceptOf(sh('az repos pr reviewer add --id 3 --reviewers a')), 'change.annotate');
  assert.strictEqual(conceptOf(sh('az repos pr work-item list --id 3')), 'read');
  assert.strictEqual(conceptOf(sh('az repos policy approver-count create --blocking true')), 'pipeline.write');
  assert.strictEqual(conceptOf(mcp('github', 'search_for_pull_requests', { q: 'x' })), 'read', 'a shell alias never reaches a tool name');
  assert.strictEqual(conceptOf(mcp('gitlab', 'wait_for_pipeline', { pipeline_id: 7 })), 'pipeline.watch');
});

test('a skipped sub-group word never reaches a publish verb - a script runner\'s arguments are not a push', () => {
  assert.strictEqual(conceptOf(sh('yarn run build git push')), null);
  assert.strictEqual(conceptOf(sh('npm run ci git merge')), null);
  assert.strictEqual(conceptOf(sh('gh pr frobnicate merge 3')), 'change.merge', 'an unknown verb on a change request still asks');
  assert.strictEqual(forge.classify(sh('gh pr frobnicate merge 3'))?.strength, 'unknown');
});

// ---- E-batch fn-1 / fn-4 / fn-10a / fn-10b -----------------------------------------------------------------------------
test('fn-1: a browser code runner is no pipeline write', () => {
  assert.strictEqual(forge.classify({ tool_name: 'mcp__pw__browser_run_code_unsafe', tool_input: { code: 'x' } }), null);
  assert.strictEqual(forge.classify({ tool_name: 'mcp__x__code_run', tool_input: { code: 'x' } }), null);
  // a pipeline tool that runs a pipeline is still one
  assert.strictEqual(conceptOf({ tool_name: 'mcp__ci__run_pipeline', tool_input: { project: 'o/r' } }), forge.CONCEPTS.PIPELINE);
});

test('fn-4: only a heredoc fed to an interpreter is scanned', () => {
  const MERGE_CALL = "fetch('https://api.github.com/repos/o/r/pulls/1/merge', { method: 'PUT' })";
  const bash = (command: string) => forge.classify({ tool_name: 'Bash', tool_input: { command }, cwd: os.tmpdir() });
  assert.strictEqual(bash(`cat <<EOF > notes.md\n${MERGE_CALL}\nEOF\nnode -e "console.log(1)"`), null, 'a body cat writes to a file is text, an interpreter elsewhere or not');
  assert.strictEqual(bash(`cat > notes.md <<'EOF'\n${MERGE_CALL}\nEOF\npython3 -c 'print(1)'`), null);
  for (const command of [`node <<'JS'\n${MERGE_CALL}\nJS`, `cat <<EOF | node\n${MERGE_CALL}\nEOF`, `node <<< "${MERGE_CALL}"`, `node -e "${MERGE_CALL}"`]) {
    const r = bash(command);
    assert.ok(r && r.concept === forge.CONCEPTS.MERGE && r.strength === 'known', `${command.split('\n')[0]}: ${JSON.stringify(r)}`);
  }
});

test('fn-10a: gh api -F query=@file is a hidden body', () => {
  const bash = (command: string) => forge.classify({ tool_name: 'Bash', tool_input: { command }, cwd: os.tmpdir() });
  for (const command of ['gh api graphql -F query=@q.graphql', 'gh api graphql --field query=@q.graphql', 'gh api graphql --field=query=@q.graphql']) {
    const r = bash(command);
    assert.ok(r && r.strength === 'unknown' && r.concept !== forge.CONCEPTS.READ, `${command}: ${JSON.stringify(r)}`);
  }
  // a raw field is a literal string, and a visible query reads
  assert.strictEqual(bash('gh api graphql -f query=@q.graphql')?.concept, forge.CONCEPTS.READ);
  assert.strictEqual(bash("gh api graphql -F query='query { viewer { login } }'")?.concept, forge.CONCEPTS.READ);
});

test('fn-10b: curl -K reads its config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-curlrc-'));
  try {
    const bash = (command: string, cwd = dir) => forge.classify({ tool_name: 'Bash', tool_input: { command }, cwd });
    fs.writeFileSync(path.join(dir, 'merge.cfg'), '# the merge\nurl = "https://api.github.com/repos/o/r/pulls/1/merge"\nrequest = PUT\nsilent\n');
    fs.writeFileSync(path.join(dir, 'auth.cfg'), 'header = "Authorization: token x"\n');
    fs.writeFileSync(path.join(dir, 'other.cfg'), 'url https://example.com/x\n-X POST\n');
    for (const command of ['curl -K merge.cfg', 'curl --config merge.cfg', 'curl --config=merge.cfg', 'curl -Kmerge.cfg']) {
      const r = bash(command);
      assert.ok(r && r.concept === forge.CONCEPTS.MERGE && r.strength === 'known', `${command}: ${JSON.stringify(r)}`);
    }
    assert.strictEqual(bash('curl -K auth.cfg https://api.github.com/repos/o/r/pulls/1')?.concept, forge.CONCEPTS.READ, 'a config of headers leaves the visible call as it is');
    assert.strictEqual(bash('curl -K other.cfg'), null, 'a config naming no forge call is no forge call');
    assert.strictEqual(bash('cd sub && curl -K ../merge.cfg', dir)?.concept, forge.CONCEPTS.MERGE, 'read from where the call runs');
    fs.mkdirSync(path.join(dir, 'sub'));
    assert.strictEqual(bash('cd sub && curl -K ../merge.cfg', dir)?.concept, forge.CONCEPTS.MERGE, 'read from where the call runs');
    // unreadable, stdin, and the 64KB cap: at it the file is read, over it the call is an ask
    for (const command of ['curl -K missing.cfg', 'curl -K - https://api.github.com/repos/o/r/pulls/1']) {
      const r = bash(command);
      assert.ok(r && r.strength === 'unknown', `${command}: ${JSON.stringify(r)}`);
    }
    const line = 'url = "https://api.github.com/repos/o/r/pulls/1/merge"\nrequest = PUT\n';
    fs.writeFileSync(path.join(dir, 'at.cfg'), line + '#'.repeat(65536 - line.length - 1) + '\n');
    assert.strictEqual(fs.statSync(path.join(dir, 'at.cfg')).size, 65536);
    assert.deepStrictEqual([bash('curl -K at.cfg')?.concept, bash('curl -K at.cfg')?.strength], [forge.CONCEPTS.MERGE, 'known'], 'at the cap');
    fs.writeFileSync(path.join(dir, 'over.cfg'), line + '#'.repeat(65537 - line.length - 1) + '\n');
    const over = bash('curl -K over.cfg');
    assert.ok(over && over.strength === 'unknown' && /64KB/.test(over.why), `over the cap: ${JSON.stringify(over)}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('final review I1: a heredoc inside an interpreter\'s own code argument is scanned', () => {
  const bash = (command: string) => forge.classify({ tool_name: 'Bash', tool_input: { command }, cwd: os.tmpdir() });
  const PY = "import requests\nrequests.put('https://api.github.com/repos/o/r/pulls/1/merge')";
  const JS = "fetch('https://api.github.com/repos/o/r/pulls/1/merge', { method: 'PUT' })";
  for (const command of [`python3 -c "$(cat <<'EOF'\n${PY}\nEOF\n)"`, `node -e "$(cat <<'EOF'\n${JS}\nEOF\n)"`, `node -e "$(cat <<< "${JS}")"`]) {
    const r = bash(command);
    assert.ok(r && r.concept === forge.CONCEPTS.MERGE, `${command.split('\n')[0]}: ${JSON.stringify(r)}`);
  }
  // fn-4 still holds: a substitution heredoc that feeds a command other than the interpreter's code stays text
  assert.strictEqual(bash(`echo "$(cat <<'EOF'\n${JS}\nEOF\n)" > notes.md\nnode -e "console.log(1)"`), null);
});

test('final review M2: a curl config read from stdin, a descriptor or a non-file is unread', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-curlfd-'));
  try {
    const bash = (command: string) => forge.classify({ tool_name: 'Bash', tool_input: { command }, cwd: dir });
    fs.mkdirSync(path.join(dir, 'cfgdir'));
    for (const command of ['curl -K /dev/stdin <<< "url = https://api.github.com/repos/o/r/pulls/1/merge"', 'curl --config /dev/fd/0 < merge.cfg',
      'curl -K /proc/self/fd/0', 'curl --config=/dev/fd/3 3< merge.cfg', 'curl -K cfgdir']) {
      const r = bash(command);
      assert.ok(r && r.strength === 'unknown' && /config file/.test(r.why), `${command}: ${JSON.stringify(r)}`);
    }
    // the read is never opened: readCurlConfig names a descriptor path unread without touching it
    for (const f of ['/dev/stdin', '/dev/fd/0', '/dev/fd/3', '/proc/self/fd/0']) assert.strictEqual(forge.readCurlConfig(f, dir).why, `${f} is a descriptor`);
    assert.strictEqual(forge.readCurlConfig('cfgdir', dir).why, 'cfgdir is not a regular file');
    assert.ok(forge.readCurlConfig('merge.cfg', dir).why, 'a missing file stays unread');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a value joined to its flag reads as one behind it', () => {
  const merge = 'repos/o/r/pulls/3/merge', mutation = 'mutation { mergePullRequest(input: {}) { clientMutationId } }';
  const url = `https://api.github.com/${merge}`, graph = 'https://api.github.com/graphql';
  for (const command of [`gh api ${merge} -XPUT`, `gh api --method=PUT ${merge}`, `gh api -X=PUT ${merge}`, `gh api -iXPUT ${merge}`, `glab api projects/1/merge_requests/3/merge --method=PUT`,
    `gh api graphql --raw-field=query='${mutation}'`, `gh api graphql -fquery='${mutation}'`, `gh api graphql -Fquery='${mutation}'`,
    `curl -Xput ${url}`, `curl -X PUT -sG ${url}`, `curl -X PUT -G ${url}`, `curl -sG -XPUT ${url}`, `curl -sG -T body.json ${url}`, `curl --upload-file body.json -sG ${url}`, `curl -sG -F a=b ${url}`, `curl -kG --form a=b ${url}`, `curl -sXPUT ${url}`, `curl -sd '{"query":"${mutation}"}' ${graph}`, `curl -d'{"query":"${mutation}"}' ${graph}`, `curl -e https://example.test/x -X PUT ${url}`]) {
    const r = forgeCall(sh(command));
    assert.deepStrictEqual([r.concept, r.strength], ['change.merge', 'known'], command);
  }
  for (const command of ['gh api graphql --input=q.json', `curl -d@body.json ${graph}`, `curl -sd @body.json ${graph}`, `curl -sK missing.cfg ${url}`])
    assert.strictEqual(forgeCall(sh(command)).strength, 'unknown', command);
  assert.strictEqual(conceptOf(sh('gh api -XDELETE repos/o/r/git/refs/heads/x')), 'branch.write');
  assert.strictEqual(conceptOf({ tool_name: 'PowerShell', tool_input: { command: `Invoke-RestMethod -Method:Put -Uri:${url}` } }), 'change.merge');
  for (const command of [`gh api ${merge} -i`, `gh api ${merge} -q=.merged`, `gh api --jq=.sha ${merge}`, `curl -sSL ${url}`, `curl -o -XPUT ${url}`, `curl -H '-XPUT' ${url}`, `curl -sGd a=b ${url}`, `curl -sG --data-urlencode a=b ${url}`])
    assert.strictEqual(conceptOf(sh(command)), 'read', command);
});

test('a repo flag before the verb leaves the call what it is', () => {
  for (const command of ['gh pr -R o/r merge 3', 'gh pr --repo o/r merge 3', 'gh pr --repo=o/r merge 3', 'gh pr -Ro/r merge 3', 'gh -R o/r pr merge 3', 'glab mr -R o/r merge 3']) {
    const r = forgeCall(sh(command));
    assert.deepStrictEqual([r.concept, r.strength, r.change], ['change.merge', 'known', '3'], command);
  }
  assert.strictEqual(forgeCall(sh('gh pr -R o/r merge')).branch, null, 'the branches of another repository are not read here');
  assert.strictEqual(conceptOf(sh('gh release -R o/r create v1')), 'release.write');
  assert.strictEqual(conceptOf(sh('gh pr -R o/r view 3')), 'read');
  assert.strictEqual(conceptOf(sh('gh pr -R')), 'read');
});

test('R015: branchSelector reads the branch a numberless merge names', () => {
  const { branchSelector } = forge;
  assert.strictEqual(branchSelector('gh', ['--squash', '--delete-branch']), '@');
  assert.strictEqual(branchSelector('gh', ['feature-x', '--subject', 'fix it']), 'feature-x');
  assert.strictEqual(branchSelector('gh', ['--subject', 'fix it', '--squash']), '@');
  assert.strictEqual(branchSelector('gh', ['-m']), '@'); // gh's -m is --merge, no value
  assert.strictEqual(branchSelector('glab', ['-m', 'msg', 'feature-x']), 'feature-x');
  assert.strictEqual(branchSelector('gh', ['--repo', 'o/r', 'feature-x']), null);
  assert.strictEqual(branchSelector('gh', ['--repo=o/r']), null);
  assert.strictEqual(branchSelector('gh', ['a', 'b']), null);
  assert.strictEqual(branchSelector('gh', ['https://x.example/o/r/pull/abc']), null);
});

test('a server on this machine is a forge only by a forge\'s path or a change request', () => {
  for (const command of ['curl -X POST http://localhost:3000/api/tags', 'curl -X DELETE http://127.0.0.1:5000/api/branches/4', 'curl -d x=1 http://localhost:3000/api/releases', 'curl -X PUT http://[::1]:3000/api/contents',
    'curl http://localhost:11434/api/pull -d x', 'curl -d @q.json http://localhost:4000/graphql', "node -e \"fetch('http://localhost:3000/api/tags',{method:'POST'})\""])
    assert.strictEqual(conceptOf(sh(command)), null, command);
  for (const [command, concept] of [['curl -X POST http://localhost:3000/api/v1/repos/o/r/branches', 'branch.write'], ['curl -X PUT http://localhost:3000/api/v1/repos/o/r/pulls/3/merge', 'change.merge'],
    ['curl -X PUT http://localhost:3000/api/pulls/3/merge', 'change.merge'], ['curl -X POST http://localhost.example.test/api/tags', 'branch.write'], ['curl -X POST http://localhost:3000@example.test/api/tags', 'branch.write'],
    ['curl -X POST https://git.example.test/api/tags', 'branch.write']] as const)
    assert.strictEqual(conceptOf(sh(command)), concept, command);
});

// Complexity stage 1 (the whole-branch review): the push-target reader's only caller was the act ledger's publish write
// (B8, B9), so it left with it, and the rule doc no longer cites it as live classifier behaviour.
test('stage 1 B9: the push-target reader left with the act ledger', () => {
  assert.strictEqual((forge as Record<string, unknown>)['pushTargets'], undefined);
  const text = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'forge.mts'), 'utf8');
  assert.doesNotMatch(text, /function pushTargets|\bPUSH_VALUE\b/);
  const rule = fs.readFileSync(path.join(import.meta.dirname, '..', '.claude', 'rules', 'repo-hooks.md'), 'utf8');
  assert.doesNotMatch(rule, /`pushTargets`/);
});

test('a bare pull downloads, and one with a verb or a change number does not', () => {
  for (const command of ['docker pull nginx', 'docker pull merge-bot/app', 'ollama pull llama3', 'git pull origin main', 'git pull upstream develop', 'dvc pull data'])
    assert.strictEqual(conceptOf(sh(command)), null, command);
  for (const [server, tool] of [['git', 'git_pull'], ['docker', 'pull_image'], ['docker', 'image_pull'], ['ollama', 'pull_model']] as const)
    assert.strictEqual(conceptOf(mcp(server, tool, {})), null, tool);
  assert.strictEqual(conceptOf(sh('tea pull merge 3')), 'change.merge');
  assert.strictEqual(conceptOf(sh('tea pull m 3')), 'change.merge');
  assert.strictEqual(conceptOf(sh('tea pull 3')), 'read');
  assert.strictEqual(forgeCall(sh('gh pr frobnicate 3')).strength, 'unknown');
  assert.strictEqual(forgeCall(mcp('x', 'pull', { pull_number: 3 })).strength, 'unknown');
  assert.strictEqual(conceptOf(mcp('x', 'pull', { action: 'merge' })), 'change.merge');
});

test('a curl config named after a leading cd is read where the cd leaves the shell', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-cd-'));
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'sub', 'merge.cfg'), 'request = PUT\nurl = "https://api.github.com/repos/o/r/pulls/7/merge"\n');
    const r = forge.classify({ tool_name: 'Bash', tool_input: { command: 'cd sub && curl -K merge.cfg' }, cwd: dir }, { forgeServers: [] });
    assert.strictEqual(r && r.strength, 'known');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
