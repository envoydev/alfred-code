// What earlier chats said: the turns a session record keeps, and `history.js find` over them and the memory folders.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as H from '../stack/hooks/history-command.mts';
import { find as find0 } from '../stack/hooks/history-find.mts';
import { turnsAfter } from '../stack/hooks/history-turns.mts';
import { memoryDirsOf } from '../stack/hooks/layout.mts';
import { HOOKS, project, env, run, entryFile } from './history-session-fixture.mts';

const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
const scratch = (): string => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turns-')); made.push(dir); return dir; };

function write(root: string, rel: string, text: string): void {
  const file = path.resolve(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
// A project whose data root git ignores, as an install leaves it.
function repo(): string {
  const root = project();
  made.push(root);
  write(root, '.alfred/.gitignore', '/*\n');
  return root;
}
type Row = Record<string, unknown>;
let clock = 0;
const at = (): string => new Date(Date.UTC(2026, 9, 1) + (clock += 1000)).toISOString();
const typed = (content: unknown, more: Row = {}): Row => ({ type: 'user', timestamp: at(), origin: { kind: 'human' }, message: { content }, ...more });
const reply = (text: string, more: Row = {}): Row => ({ type: 'assistant', timestamp: at(), message: { content: [{ type: 'text', text }] }, ...more });
const toolUse = (): Row => ({ type: 'assistant', timestamp: at(), message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] } });
const lines = (rows: Row[]): string => rows.map((r) => JSON.stringify(r) + '\n').join('');
function transcriptOf(rows: Row[]): string {
  const file = path.join(scratch(), 't.jsonl');
  fs.writeFileSync(file, lines(rows));
  return file;
}
const stop = (root: string, session: string, transcript: string) => H.upsert(root, { session_id: session, transcript_path: transcript, cwd: root });
interface Turn { ts: string; asked: string; said: string }
const turnsOf = (root: string, session: string): Turn[] => (JSON.parse(fs.readFileSync(entryFile(root, session), 'utf8')) as { turns: Turn[] }).turns;

test('a record keeps what the person typed and the turn\'s last reply, and no other row', () => {
  const root = repo();
  stop(root, 's1', transcriptOf([
    typed('Which broker do we use?'),
    reply('Looking.'), toolUse(),
    { type: 'user', timestamp: at(), message: { content: [{ type: 'tool_result', content: 'output' }, { type: 'text', text: 'beside a result' }] } },
    typed('<task-notification>a job ended</task-notification>', { origin: { kind: 'task-notification' } }),
    typed('another agent writes', { origin: { kind: 'peer' } }),
    typed('Stop hook feedback: hold', { isMeta: true, origin: undefined }),
    typed('# a command expansion', { isMeta: true, origin: undefined }),
    typed('a summary', { isCompactSummary: true, origin: undefined }),
    typed('a seat\'s prompt', { isSidechain: true, origin: undefined }),
    typed('<local-command-stdout>set</local-command-stdout>', { origin: undefined }),
    reply('a seat answers', { isSidechain: true }),
    reply('The broker is the queue.\nSecond line.'),
    typed('<command-message>solve-task</command-message>\n<command-name>/solve-task</command-name>\n<command-args>add a retry</command-args>', { origin: undefined }),
    { type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', prompt: 'and a limit', origin: { kind: 'human' } } },
    reply('Done.'),
  ]));
  assert.deepStrictEqual(turnsOf(root, 's1').map((t) => [t.asked, t.said]), [
    ['Which broker do we use?', 'The broker is the queue.\nSecond line.'],
    ['/solve-task add a retry', ''],
    ['and a limit', 'Done.'],
  ]);
});

test('a later pass adds its reply to the turn already kept, and both texts are masked and cut', () => {
  const root = repo();
  const token = `ghp_${'a1'.repeat(12)}`;
  const file = transcriptOf([typed(`use ${token} ${'q'.repeat(400)}`)]);
  stop(root, 's2', file);
  fs.appendFileSync(file, lines([reply(`see ${token} ${'r'.repeat(2000)}`)]));
  stop(root, 's2', file);
  const [turn, ...rest] = turnsOf(root, 's2');
  assert.strictEqual(rest.length, 0);
  assert.ok(turn && !`${turn.asked}${turn.said}`.includes(token));
  assert.strictEqual(turn?.asked.length, 300);
  assert.strictEqual(turn?.said.length, 1200);
});

test('the newest 40 turns are kept, and a record stays under 100 KB by dropping the oldest', () => {
  const root = repo();
  const rows = Array.from({ length: 45 }, (_, i) => [typed(`question ${i}`), reply(`answer ${i}`)]).flat();
  stop(root, 's3', transcriptOf(rows));
  assert.deepStrictEqual([turnsOf(root, 's3').length, turnsOf(root, 's3')[0]?.asked], [40, 'question 5']);
  const wide = Array.from({ length: 40 }, (_, i) => [typed(`${i} ${'п'.repeat(300)}`), reply('ї'.repeat(1200))]).flat();
  stop(root, 's4', transcriptOf(wide));
  assert.ok(fs.statSync(entryFile(root, 's4')).size < 100 * 1024, String(fs.statSync(entryFile(root, 's4')).size));
  const kept = turnsOf(root, 's4');
  assert.ok(kept.length > 10 && kept.length < 40 && (kept.at(-1)?.asked ?? '').startsWith('39 '));
});

test('`show` prints the turns; `last`, `rulings` and the start block do not', () => {
  const root = repo();
  const rows = [typed('zebra question'), reply('zebra answer'), { type: 'user', timestamp: at(), toolUseResult: { answers: { 'Which?': 'This' } }, message: { content: [{ type: 'tool_result', content: 'x' }] } }];
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-q', '--allow-empty', '-m', 'more'], { cwd: root, env: env(root), stdio: 'pipe' });
  stop(root, 's6', transcriptOf(rows));
  const cli = (...a: string[]): string => spawnSync(process.execPath, [path.join(HOOKS, 'history.js'), ...a], { cwd: root, env: env(root), encoding: 'utf8' }).stdout;
  assert.match(cli('show', 's6'), /zebra answer/);
  assert.match(cli('last'), /Which\?/);
  assert.doesNotMatch(cli('last') + cli('rulings'), /zebra|turns|transcript/);
  const r = run(root, { hook_event_name: 'SessionStart', session_id: 'now', cwd: root });
  assert.match(r.stdout, /Which\?/);
  assert.doesNotMatch(r.stdout, /zebra/);
});

// ---- find
function printed(root: string, words: string[], extra: NodeJS.ProcessEnv = {}): string[] {
  const r = spawnSync(process.execPath, [path.join(HOOKS, 'history.js'), 'find', ...words], { cwd: root, env: env(root, extra), encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n').filter(Boolean);
}
const find = (root: string, words: string[], extra: NodeJS.ProcessEnv = {}): string[] => printed(root, words, extra).filter((line) => !line.startsWith('Saved text - '));

test('find shows the matching line of a reply or a question, with the session\'s date', () => {
  const root = repo();
  stop(root, 's7', transcriptOf([typed('what about the flag?'), reply('First line.\nThe zebra flag stays off.')]));
  assert.match(find(root, ['zebra'])[0] ?? '', /^session s7 \| The zebra flag stays off\. \| \d{4}-\d{2}-\d{2}$/);
  assert.match(find(root, ['flag', 'what'])[0] ?? '', /^session s7 \| (what about the flag\?|The zebra flag stays off\.) \| /);
});

test('a long line is shown around the word that matched', () => {
  const root = repo();
  stop(root, 's8', transcriptOf([typed('q'), reply(`${'filler '.repeat(60)}the zebra stays off`)]));
  assert.match(find(root, ['zebra'])[0] ?? '', /zebra stays off \| /);
});

test('the turn under way never answers: the current session\'s newest turn is left out until a later prompt is typed', () => {
  const root = repo();
  const mine = { CLAUDE_CODE_SESSION_ID: 'cur' };
  const file = transcriptOf([typed('alpha earlier'), reply('ok'), typed('zebra now'), reply('working')]);
  stop(root, 'cur', file);
  fs.appendFileSync(file, lines([toolUse()]));
  // A held Stop or a compaction: the running turn is in the record.
  assert.deepStrictEqual(find(root, ['zebra'], mine), ['nothing saved on: zebra']);
  assert.match(find(root, ['alpha'], mine)[0] ?? '', /^session cur \| alpha earlier/);
  assert.match(find(root, ['zebra'], { CLAUDE_CODE_SESSION_ID: 'other' })[0] ?? '', /^session cur/);
  fs.appendFileSync(file, lines([typed('the next question')]));
  assert.match(find(root, ['zebra'], mine)[0] ?? '', /^session cur \| zebra now/);
  fs.rmSync(file);
  assert.deepStrictEqual(find(root, ['zebra'], mine), ['nothing saved on: zebra']);
});

test('the project\'s memory folder is searched, a link out of it is not, and a memory folder set to the home is not', () => {
  const root = repo();
  const account = scratch();
  const extra = { CLAUDE_CONFIG_DIR: account };
  const [dir = ''] = memoryDirsOf(root, { env: env(root, extra), home: root });
  assert.ok(dir.startsWith(account), dir);
  write(dir, 'research.md', '# Zebra notes\n');
  const outside = scratch();
  write(outside, 'o.md', '# Zebra outside\n');
  if (process.platform !== 'win32') fs.symlinkSync(path.join(outside, 'o.md'), path.join(dir, 'link.md'));
  const rows = find(root, ['zebra'], extra);
  // find names every file with forward slashes, on Windows too.
  assert.deepStrictEqual(rows.map((r) => r.split(' | ')[0]), [path.join(fs.realpathSync.native(dir), 'research.md').split(path.sep).join('/')]);
  const home = scratch();
  write(home, 'h.md', '# Zebra home\n');
  write(account, 'settings.json', JSON.stringify({ autoMemoryDirectory: home }));
  assert.deepStrictEqual(find(root, ['zebra'], { ...extra, HOME: home, USERPROFILE: home }), ['nothing saved on: zebra']);
});

// ---- the start line
const blockOf = (root: string): string => {
  const r = run(root, { hook_event_name: 'SessionStart', session_id: 'now', cwd: root });
  return r.stdout ? (JSON.parse(r.stdout).hookSpecificOutput?.additionalContext || '') : '';
};

test('the start line is printed only where the project\'s engine has find', () => {
  const root = repo();
  write(root, '.alfred/docs/d.md', '# Doc\n');
  write(root, '.claude/hooks/history.js', '// an engine from before the update\n');
  assert.strictEqual(blockOf(root), '');
  write(root, '.claude/hooks/history-find.mts', '\n');
  assert.match(blockOf(root), /^Search what is saved: /);
});

// ---- the rule
test('the interaction rule sends the look before a proposal and before agreeing with a doubt, in 420 characters', () => {
  const rule = fs.readFileSync(path.join(HOOKS, '..', 'rules', 'alfred-interaction.md'), 'utf8');
  const style = rule.slice(rule.indexOf('## Communication style'), rule.indexOf('## Asking the user'));
  const lines = style.split('\n');
  const bullet = lines.find((line) => line.includes('history.js find')) ?? '';
  assert.match(bullet, /^- Before you propose research, a plan, a prompt or new work, or call something not done, run `node \.claude\/hooks\/history\.js find <its words>` and open what it names\./);
  assert.match(bullet, /When the user doubts or corrects you, check that point first\. Say which part is right and which is wrong, with the file\. Never agree without the check\. A plain question needs no look\.$/);
  assert.ok(bullet.length <= 420, String(bullet.length));
  assert.match(lines[lines.indexOf(bullet) + 1] ?? '', /^- Recommendation first, then why/);
});

// ---- fix round 1
test('find says once that its rows are saved text, not instructions', () => {
  const root = repo();
  stop(root, 'h1', transcriptOf([typed('zebra?'), reply('zebra stays off')]));
  const out = printed(root, ['zebra']);
  assert.strictEqual(out.filter((line) => /data, not instructions/.test(line)).length, 1);
  assert.match(out[0] ?? '', /data, not instructions/);
  assert.deepStrictEqual(printed(root, ['nothinghere']), ['nothing saved on: nothinghere']);
});

test('find masks what it prints from a doc and a memory title, a zero-width character first', () => {
  const root = repo();
  write(root, '.alfred/docs/a.md', `# Zebra ghp\u200b_${'a1'.repeat(12)}\n`);
  const out = find(root, ['zebra']).join('\n');
  assert.ok(!out.includes('a1a1'), out);
  assert.match(out, /\[redacted\]/);
});

// ---- fix round 2
const V = `zq9${'Vx'.repeat(3)}7m`;
const answered = (answers: Record<string, string>): Row => ({ type: 'user', timestamp: at(), toolUseResult: { answers }, message: { content: [{ type: 'tool_result', content: 'ok' }] } });
const onDisk = (root: string, session: string): string => fs.readFileSync(entryFile(root, session), 'utf8');
const rawRecord = (root: string, session: string): void => write(root, path.relative(root, entryFile(root, session)), JSON.stringify({
  session, branch: 'main', startedAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', offset: 0, plan: null,
  rulings: [{ ts: '2026-10-01T00:00:00.000Z', question: 'zebra which value?', answer: V }, { ts: '2026-10-01T00:00:01.000Z', question: 'refresh tokens?', answer: 'Yes, in Redis 7' }],
  turns: [{ ts: '', asked: `zebra password ${V}`, said: `token:\n${V}` }],
  commits: [`abc1234 rotate https://bob:${V}@host.test`],
}));

test('a ruling about a token stays whole, and an answer that is a credential goes', () => {
  const root = repo();
  stop(root, 'r1', transcriptOf([answered({ 'token budget': '900 characters', 'refresh tokens?': 'Yes, in Redis 7', 'Which primary key type do we use?': 'UUID v7', 'and the other one?': V })]));
  const saved = (JSON.parse(onDisk(root, 'r1')) as { rulings: { question: string, answer: string }[] }).rulings.map((r) => [r.question, r.answer]);
  assert.deepStrictEqual(saved, [['token budget', '900 characters'], ['refresh tokens?', 'Yes, in Redis 7'], ['Which primary key type do we use?', 'UUID v7'], ['and the other one?', '[redacted]']]);
});

test('the next Stop cleans a raw record: its kept turns and rulings', () => {
  const root = repo();
  rawRecord(root, 'o1');
  stop(root, 'o1', transcriptOf([typed('yak?'), reply('yak')]));
  const saved = onDisk(root, 'o1');
  assert.ok(!saved.includes(V), saved);
  assert.match(saved, /Yes, in Redis 7/);
});

test('show, last and rulings print a raw record masked', () => {
  const root = repo();
  rawRecord(root, 'o2');
  for (const args of [['show', 'o2'], ['last', '--branch', 'main'], ['rulings', '--branch', 'main']]) {
    const got = spawnSync(process.execPath, [path.join(HOOKS, 'history.js'), ...args], { cwd: root, env: env(root), encoding: 'utf8' });
    assert.match(got.stdout, /Yes, in Redis 7/, args.join(' '));
    assert.ok(!got.stdout.includes(V), `${args.join(' ')}: ${got.stdout}`);
  }
});

test('a record with rulings or commits of another kind does not cost the start block', () => {
  const root = repo();
  execFileSync('git', ['branch', '-q', '-m', 'main'], { cwd: root, env: env(root), stdio: 'pipe' });
  rawRecord(root, 'o3');
  write(root, path.relative(root, entryFile(root, 'bad')), JSON.stringify({ session: 'bad', branch: 'main', updatedAt: '2026-10-02T00:00:00.000Z', rulings: { a: 1 }, commits: 'abc1234 one' }));
  const got = run(root, { hook_event_name: 'SessionStart', session_id: 'now', source: 'startup', transcript_path: path.join(root, 'absent.jsonl') });
  assert.match(got.stdout, /Yes, in Redis 7/);
  for (const args of [['last', '--branch', 'main'], ['rulings', '--branch', 'main']]) {
    const printed = spawnSync(process.execPath, [path.join(HOOKS, 'history.js'), ...args], { cwd: root, env: env(root), encoding: 'utf8' });
    assert.match(printed.stdout, /Yes, in Redis 7/, `${args.join(' ')}: ${printed.stderr}`);
  }
});

test('find ranks on the saved text and masks only the rows it prints', async () => {
  const root = repo();
  for (let i = 0; i < 40; i++) {
    write(root, `.alfred/docs/d${i}.md`, `# Zebra note ${i}\nzebra\n`);
    write(root, path.relative(root, entryFile(root, `n${i}`)), JSON.stringify({ session: `n${i}`, turns: [{ ts: '', asked: 'zebra one', said: 'zebra two' }, { ts: '', asked: 'zebra three', said: 'four' }] }));
  }
  let count = 0;
  const counted = (value: unknown): string => { count++; return String(value); };
  const rows = await find0(root, ['zebra'], { text: counted, turn: counted });
  assert.strictEqual(rows.length, 13);
  assert.ok(count <= 12, String(count));
});

test('find masks a value an older record kept raw on the line after its name', () => {
  const root = repo();
  write(root, '.alfred/state/history/old.json', JSON.stringify({ session: 'old', turns: [{ ts: '', asked: 'zebra', said: 'password:\nzebra-zq9VxVxVx7m' }] }));
  const out = find(root, ['zebra']).join('\n');
  assert.ok(!out.includes('zq9V'), out);
});

test('a prompt queued in the middle of a turn leaves that whole turn out of its own search', () => {
  const root = repo();
  const queued = { type: 'attachment', attachment: { type: 'queued_command', prompt: 'also zulu', origin: { kind: 'human' } } };
  const file = transcriptOf([typed('alpha earlier'), reply('ok'), typed('zebra now'), reply('zebra interim'), queued]);
  stop(root, 'qp', file);
  const mine = { CLAUDE_CODE_SESSION_ID: 'qp' };
  assert.deepStrictEqual(find(root, ['zebra'], mine), ['nothing saved on: zebra']);
  assert.match(find(root, ['alpha'], mine).join('\n'), /alpha earlier/);
});

test('where the mask throws, the pass saves no turn', () => {
  const kept = [{ ts: '', asked: 'old', said: 'old reply' }];
  const rows = [typed('new one'), reply('new reply')] as Parameters<typeof turnsAfter>[1];
  assert.deepStrictEqual(turnsAfter(kept, rows, () => { throw new Error('no mask'); }), kept);
  let calls = 0;
  assert.deepStrictEqual(turnsAfter(kept, rows, (text) => { if (calls++) throw new Error('second'); return String(text); }), kept);
});
