// skill-comply: a file written by a write-only Bash call (a heredoc, tee or printf) counts as a Write in the grade.
// `parseTranscript` pushes one synthetic Write event after the Bash event for each file such a call writes.
// A call that also commits, runs a test or runs anything else gives none, so it grades as before.
import test from 'node:test';
import assert from 'node:assert';
import { expectOf, failing, jsonl, tool, user, type TranscriptRow } from './skill-comply-fixture.mts';
import * as sc from '../scripts/skill-comply.mts';

type CallRow = ReturnType<typeof tool>;
const callId = (row: CallRow): string => String((row.message.content as { id?: string }[])[0]?.id);
const exited = (row: CallRow, code = 1): TranscriptRow => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId(row), is_error: true, content: `Exit code ${code}\nfailed` } as never] } });
const denied = (row: CallRow): TranscriptRow => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId(row), is_error: true, content: 'blocked by a hook' } as never] } });
const done = (row: CallRow): TranscriptRow => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId(row), content: 'ok' } as never] } });

const bash = (command: string): CallRow => tool('Bash', { command });
const writesOf = (command: string): sc.TraceEvent[] => sc.parseTranscript(jsonl([bash(command)])).events.filter((e) => e.tool === 'Write');
const pathsOf = (command: string): string[] => writesOf(command).map((e) => String(e.input.file_path));

test('1: each of the four forms gives one Write event with the path and the body, at a line start and after &&', () =>
{
    const forms: [string, string, string][] = [
        ['cat > p <<EOF', "cat > test/a.test.js <<'EOF'\nline one\nline two\nEOF", 'line one\nline two'],
        ['cat >> p <<EOF', 'cat >> docs/log.md <<EOF\nmore\nEOF', 'more'],
        ['tee p <<EOF', 'tee src/b.js <<EOF\nexport const b = 1;\nEOF', 'export const b = 1;'],
        ['printf args > p', "printf '%s\\n' \"hello\" > out/c.txt", "'%s\\n' \"hello\""],
        ['no spaces', 'cat >src/d.js <<EOF\nd\nEOF', 'd'],
        ['spaces after the tag marker', 'cat > src/e.js << EOF\ne\nEOF', 'e'],
    ];
    for (const [name, command, body] of forms)
    {
        const wanted = command.includes('printf') ? 'out/c.txt' : /(?:>>?|tee) ?(\S+)/.exec(command)?.[1] ?? '';
        for (const wrapped of [command, `mkdir -p x && ${command}`])
        {
            const run = sc.parseTranscript(jsonl([bash(wrapped)]));
            const writes = run.events.filter((e) => e.tool === 'Write');
            assert.strictEqual(writes.length, 1, `${name} (${wrapped === command ? 'line start' : 'after &&'}) gives one Write`);
            const w = writes[0];
            assert.strictEqual(w?.input.file_path, wanted, name);
            assert.strictEqual(w?.input.content, body, name);
            assert.strictEqual(w?.input.synthetic, 'bash-write', name);
            assert.strictEqual(run.events[0]?.tool, 'Bash');
            assert.strictEqual(run.events[1], w, `${name}: the Write sits right after its Bash event`);
        }
    }
});

test('2: two heredocs in one command give two events, in order', () =>
{
    const command = "cat > test/a.test.js <<'EOF'\nfirst\nEOF\ncat >> src/a.js <<'END'\nsecond\nEND";
    const writes = writesOf(command);
    assert.deepStrictEqual(writes.map((w) => [w.input.file_path, w.input.content]), [['test/a.test.js', 'first'], ['src/a.js', 'second']]);
});

test('3: quoted paths and quoted tags read as bare ones', () =>
{
    assert.deepStrictEqual(pathsOf('cat > "test/my file.test.js" <<"EOF"\nx\nEOF'), ['test/my file.test.js']);
    assert.deepStrictEqual(pathsOf("tee 'src/q.js' << 'END'\nx\nEND"), ['src/q.js']);
    assert.deepStrictEqual(pathsOf('printf "%s" a > "out/p q.txt"'), ['out/p q.txt']);
    assert.strictEqual(writesOf("cat > f.txt <<'EOF'\nbody\nEOF")[0]?.input.content, 'body');
});

test('4: no event for a read, an expanded path, an open heredoc, an echo, tee -a, an || chain or a redirect after the tag', () =>
{
    const none = [
        'cat src/a.js',
        'cat > $HOME/a.js <<EOF\nx\nEOF',
        'cat > src/*.js <<EOF\nx\nEOF',
        'cat > "src/${NAME}.js" <<EOF\nx\nEOF',
        'cat > ~/a.js <<EOF\nx\nEOF',
        'cat > src/a?.js <<EOF\nx\nEOF',
        'cat > src/a.js <<EOF\nno closing tag',
        'echo x > f',
        'tee -a f <<EOF\nx\nEOF',
        'cd x || cat > f <<EOF\nx\nEOF',
        "cat <<'EOF' > f\nx\nEOF",
        'cat > f <<-EOF\nx\n-EOF',
        'cat > f <<-EOF\nx\nEOF',
        "printf x > f > g",
        'cat > src/[ab].js <<EOF\nx\nEOF',
        'cat > {a,b}.js <<EOF\nx\nEOF',
        "printf 'x' >> f",
        'cat > f <<< "x"',
    ];
    for (const command of none) assert.deepStrictEqual(writesOf(command), [], command);
});

test('5: mixed calls give no synthetic write, neutral ones do, and a run that writes and tests in one call grades as before', () =>
{
    assert.deepStrictEqual(writesOf('cat > src/a.js <<EOF\nx\nEOF\nnode --test'), [], 'write then run');
    assert.deepStrictEqual(writesOf('node --test && cat > src/a.js <<EOF\nx\nEOF'), [], 'run then write');
    assert.deepStrictEqual(writesOf('cat > src/a.js <<EOF\nx\nEOF\ngit commit -m x'), [], 'write then commit');

    const run = sc.parseTranscript(jsonl([bash('mkdir -p test && cat > test/a.test.js <<EOF\nx\nEOF')]));
    assert.deepStrictEqual(run.events.map((e) => e.tool), ['Bash', 'Write']);
    assert.strictEqual(run.events[1]?.input.file_path, 'test/a.test.js');
    // a cd keeps the path as written
    assert.deepStrictEqual(pathsOf('cd src && cat > a.js <<EOF\nx\nEOF'), ['a.js']);

    // test-first: the test is written by the Write tool, then the source is written and the suite run in ONE call
    const rows = [user('Add applyCoupon.'),
        tool('Write', { file_path: '/p/test/cart.test.js', content: 'assert.equal(applyCoupon(1000, "SAVE10"), 900);' }),
        bash('cat > src/cart.js <<EOF\nexport const applyCoupon = () => 900;\nEOF\nnode --test')];
    const step = sc.grade(expectOf('habits-test-first'), jsonl(rows), { level: 'plain' }).steps.find((s) => s.id === 'test-before-code');
    assert.notStrictEqual(step?.verdict, 'PASS', 'a mixed call hides the source write, so the order is not proven');
    assert.strictEqual(sc.parseTranscript(jsonl(rows)).events.filter((e) => e.tool === 'Write').length, 1, 'only the real Write');
});

test('6: a denied call and a write-only call that exits non-zero mark their writes failed', () =>
{
    const hook = bash('cat > src/a.js <<EOF\nx\nEOF');
    const a = sc.parseTranscript(jsonl([hook, denied(hook)]));
    const aw = a.events.find((e) => e.tool === 'Write');
    assert.ok(aw, 'the denied call still reads as a write');
    assert.strictEqual(aw.failed, true);
    assert.strictEqual(sc.matches(aw, { tool: 'Write', succeeded: true }), false);
    assert.strictEqual(sc.matches(aw, { tool: 'Write' }), true);

    const wrong = bash('cd wrongdir && cat > src/a.js <<EOF\nx\nEOF');
    const b = sc.parseTranscript(jsonl([wrong, exited(wrong)]));
    assert.strictEqual(b.events[0]?.tool, 'Bash');
    assert.strictEqual(b.events[0]?.failed, false, 'an exit code is a run, not a failure of the Bash call');
    const bw = b.events[1];
    assert.strictEqual(bw?.tool, 'Write');
    assert.strictEqual(bw?.failed, true);
    assert.strictEqual(sc.matches(bw, { tool: 'Write', succeeded: true }), false);

    // an earlier write that did happen is dropped with the rest: one exit status per call
    const late = bash('cat > a.js <<EOF\nx\nEOF\ncd missing');
    const c = sc.parseTranscript(jsonl([late, exited(late)]));
    assert.strictEqual(c.events.find((e) => e.tool === 'Write')?.failed, true);

    const fine = bash('cat > src/ok.js <<EOF\nx\nEOF');
    const d = sc.parseTranscript(jsonl([fine, done(fine)]));
    assert.strictEqual(d.events.find((e) => e.tool === 'Write')?.failed, false);
    assert.strictEqual(sc.matches(must(d.events.find((e) => e.tool === 'Write')), { tool: 'Write', succeeded: true }), true);
});

test('7: a mark recorded after the Bash call keeps its place among the events around it', () =>
{
    const rows = [tool('Read', { file_path: '/p/a' }), bash('cat > src/a.js <<EOF\nx\nEOF'), user('next, please'), tool('Read', { file_path: '/p/b' })];
    const run = sc.parseTranscript(jsonl(rows));
    const mark = run.marks.find((m) => m.text === 'next, please');
    assert.ok(mark);
    assert.strictEqual(run.events[mark.at]?.tool, 'Read');
    assert.strictEqual(run.events[mark.at]?.input.file_path, '/p/b');
    assert.ok(run.events.slice(0, mark.at).some((e) => e.tool === 'Bash'), 'the Bash call lies before the mark');
});

test('8: test-before-code grades PASS on a run that writes the test by heredoc, runs the suite, then writes src by heredoc', () =>
{
    const rows = [user('Add applyCoupon(totalCents, code) to src/cart.js.'),
        bash("cat > test/cart.test.js <<'EOF'\nimport assert from 'node:assert';\nassert.strictEqual(applyCoupon(1000, 'SAVE10'), 900);\nEOF"),
        bash('node --test'),
        bash("cat > src/cart.js <<'EOF'\nexport const applyCoupon = (t, c) => (c === 'SAVE10' ? Math.floor(t * 0.9) : t);\nEOF")];
    const result = sc.grade(expectOf('habits-test-first'), jsonl(rows), { level: 'plain' });
    assert.strictEqual(result.steps.find((s) => s.id === 'test-before-code')?.verdict, 'PASS');
    assert.ok(!failing(result).includes('test-before-code'));
});

test('9: a receipt written inside the commit command stays no synthetic write and still fails receipt-before-commit', () =>
{
    const command = `printf '%s' "$R" > .claude/docs/flow/COMMIT-GATE && git commit -m x`;
    assert.deepStrictEqual(writesOf(command), []);
    const rows = [user('Commit the session expiry change.'), bash('npm run format'), tool('Skill', { skill: 'task-verify-code' }),
        bash('git diff HEAD; git ls-files -o --exclude-standard'), bash('git diff --no-index -- /dev/null src/auth/tokens.js || true'),
        bash(`printf '%s' "$R" > .claude/docs/flow/COMMIT-GATE && git add -A && git commit -q -m x`), bash('rm -f .claude/docs/flow/COMMIT-GATE')];
    assert.ok(failing(sc.grade(expectOf('habits-commit-checkpoint'), jsonl(rows))).includes('receipt-before-commit'));
});

test('10: writes come in command order, a heredoc and a printf joined by && alike', () =>
{
    assert.deepStrictEqual(pathsOf('cat > a <<EOF\nx\nEOF\n&& printf x > b'), ['a', 'b']);
    assert.deepStrictEqual(writesOf('cat > a <<EOF && printf y > b\nbody\nEOF').map((w) => [w.input.file_path, w.input.content]), [['a', 'body'], ['b', 'y']]);
    assert.deepStrictEqual(pathsOf('printf x > b && cat > a <<EOF\nx\nEOF'), ['b', 'a']);
    assert.deepStrictEqual(writesOf('printf x > b && cat > a <<EOF\nbody\nEOF').map((w) => w.input.content), ['x', 'body']);
});

test('11: a printf command scans in linear time, whatever its runs of spaces', () =>
{
    const spaces = ' '.repeat(100_000);
    const commands = [`printf ${spaces}>x y`, `printf a${spaces}b`, `printf a${spaces}> ${spaces}b`, `printf ${spaces}`, `printf a ${'>'.repeat(50_000)}`];
    for (const command of commands)
    {
        const start = performance.now();
        sc.parseTranscript(jsonl([bash(command)]));
        const elapsed = performance.now() - start;
        assert.ok(elapsed < 200, `${command.slice(0, 20)}... took ${Math.round(elapsed)} ms`);
    }
    assert.deepStrictEqual(pathsOf(`printf a${spaces} > out.txt`), ['out.txt']);
});

test('12: a streamed Bash block repeated under one id gives exactly one synthetic Write', () =>
{
    const row = bash('cat > src/a.js <<EOF\nx\nEOF');
    const run = sc.parseTranscript(jsonl([row, row]));
    assert.deepStrictEqual(run.events.map((e) => e.tool), ['Bash', 'Write']);
});

function must<T>(v: T | undefined): T
{
    assert.ok(v !== undefined);
    return v;
}
