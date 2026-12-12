// Usage audit 2026-10-11 (31 Windows sessions of a consuming project), the skills and agents track. One file for the
// track's pins, so the parallel apply branches never collide in a shared test file. Each block names its finding.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';

isolateHookSuite({ ownTmp: true });

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = (s: unknown): string => String(s).replace(/\s+/g, ' ');

// ------------------------------------------------------------------ the index-safe review read (SD16, 5e550020#3)

// 5e550020: the review recipe `git add -N . && git diff HEAD; git reset -q`, run mid-merge, dropped MERGE_HEAD and the
// merge state was rebuilt by hand (387.0k). The checkpoint's two command blocks are RUN here over a resolved merge, an
// untracked source file and an untracked credential file, the second block through the secret guard as the harness
// would: MERGE_HEAD and the index come out as they went in, the new file's content is read, and the key stays masked.
test('the checkpoint review read keeps a merge and the index, reads a brand-new file, and the guard masks its key', { skip: process.platform === 'win32' && 'runs the read through sh' }, () =>
{
    // Since 2026-10-22 the read lives in the two house reviews the checkpoint runs; the checkpoint keeps the never line.
    assert.match(flat(read('stack/skills/habits-commit-checkpoint/SKILL.md')), /Never `git add -N` and never `git reset` in a review or scope read/);
    for (const home of ['review-code', 'review-security'])
    {
        const skill = read(`stack/skills/${home}/SKILL.md`);
        assert.doesNotMatch(skill, /reset chained into the SAME call/, 'the reset recipe is gone');
        assert.match(flat(skill), /Never `git add -N` and never `git reset` in a review or scope read/);
        assert.match(flat(skill), /never a loop or `xargs` over the list/);
        assert.match(flat(skill), /the secret guard reads the files a command names and refuses the call when one holds a credential, its denial naming the file and the masked way to read it; a looped name is never in the command/);
        const blocks = [...((/Feed it the FULL change set([\s\S]*?)Name every file/.exec(skill) || ['', ''])[1] ?? '').matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => (m[1] as string).trim());
        assert.strictEqual(blocks.length, 2, 'the survey block and the per-file block');
        const [surveyBlock = '', perFileBlock = ''] = blocks;
        for (const b of blocks) assert.doesNotMatch(b, /add -N|reset|while|xargs/);
        const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-review-read-'));
        try
        {
            const git = (...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            git('init', '-q', '-b', 'main');
            fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
            git('add', '.');
            git('commit', '-qm', 'base');
            git('checkout', '-qb', 'other');
            fs.writeFileSync(path.join(repo, 'a.txt'), 'other\n');
            git('commit', '-qam', 'other');
            git('checkout', '-q', 'main');
            fs.writeFileSync(path.join(repo, 'a.txt'), 'main\n');
            git('commit', '-qam', 'main');
            try { git('merge', '-q', 'other'); } catch { /* the conflict is the point */ }
            fs.writeFileSync(path.join(repo, 'a.txt'), 'resolved\n');
            git('add', 'a.txt');
            fs.writeFileSync(path.join(repo, 'brand-new.txt'), 'NEW-FILE-BODY\n');
            const KEY = 'sk-' + 'ant-api03-' + 'Q'.repeat(80);
            fs.writeFileSync(path.join(repo, '.env'), `ANTHROPIC_API_KEY=${KEY}\n`);
            const mergeHead = path.join(repo, '.git', 'MERGE_HEAD');
            assert.ok(fs.existsSync(mergeHead), 'the fixture is mid-merge');
            const staged = git('diff', '--cached', '--name-status');
            const survey = execFileSync('sh', ['-c', surveyBlock], { cwd: repo, encoding: 'utf8' });
            assert.match(survey, /^\+resolved$/m, 'the tracked change is in the review');
            const listed = ['.env', 'brand-new.txt'];
            for (const f of listed) assert.match(survey, new RegExp(`^${f.replace('.', '\\.')}$`, 'm'), `the survey lists ${f}`);
            // The per-file block, built from the template over the listed files, then through the guard as the harness runs it
            // on a client at the masker's floor. Swap 1 (2026-11-11): nothing is rewritten. A `--no-index` diff naming a file
            // that holds a credential is refused by name - a comparison's exit status is its own - so that file is printed
            // alone, where the masker covers it, and the rest goes through as written.
            const unit = (perFileBlock.split(';')[0] ?? '').trim();
            const perFile = (files: string[]): string => files.map((f) => unit.replace('<file-1>', f)).join('; ');
            const floor = path.join(os.tmpdir(), `sd-review-floor-${process.pid}.jsonl`);
            fs.writeFileSync(floor, JSON.stringify({ type: 'user', entrypoint: 'cli', version: '2.1.322' }) + '\n');
            const guard = (payload: Record<string, unknown>): { status: number | null | undefined; stdout: string; stderr: string } =>
            {
                const run = legacyBlock(spawnSync(process.execPath, [path.join(ROOT, 'stack', 'hooks', 'guard-secret-value.js')], { cwd: repo, encoding: 'utf8',
                    input: JSON.stringify({ tool_name: 'Bash', session_id: 'suite', cwd: repo, transcript_path: floor, ...payload }), env: { ...process.env, CLAUDE_PROJECT_DIR: repo } }));
                return { status: run.status, stdout: String(run.stdout), stderr: String(run.stderr) };
            };
            const refused = guard({ tool_input: { command: perFile(listed) } });
            assert.strictEqual(refused.status, 2, 'the call naming the credential file is refused');
            assert.match(refused.stderr, /--presence ".*\.env"/, 'the denial names the file and the presence read');
            assert.match(refused.stderr, /print each file alone - its output comes back masked/);
            assert.ok(!/updatedInput/.test(refused.stdout), 'nothing is rewritten');
            const command = perFile(['brand-new.txt']);
            assert.strictEqual(guard({ tool_input: { command } }).status, 0, 'the call naming the other files runs as written');
            const out = execFileSync('sh', ['-c', command], { cwd: repo, encoding: 'utf8' });
            assert.match(out, /^\+NEW-FILE-BODY$/m, 'the untracked file is in the review');
            // the credential file alone: the read passes, and what it printed comes back masked
            assert.strictEqual(guard({ tool_input: { command: 'cat .env' } }).status, 0, 'the credential file is printed alone');
            const after = guard({ hook_event_name: 'PostToolUse', tool_input: { command: 'cat .env' },
                tool_response: { stdout: fs.readFileSync(path.join(repo, '.env'), 'utf8'), stderr: '', interrupted: false, isImage: false, noOutputExpected: false } });
            const shown = JSON.parse(after.stdout).hookSpecificOutput.updatedToolOutput.stdout;
            assert.ok(!shown.includes(KEY), 'the credential printed raw');
            assert.match(shown, /^ANTHROPIC_API_KEY=<set \(\d+ chars\)>$/m);
            fs.rmSync(floor, { force: true });
            assert.ok(fs.existsSync(mergeHead), 'the review read dropped MERGE_HEAD');
            assert.strictEqual(git('diff', '--cached', '--name-status'), staged, 'the review read moved the index');
            // The controls: a loop over the list names no file in the command, so nothing is refused before the run and the
            // raw run prints the key - and the old recipe drops the merge.
            const loop = 'git ls-files -o --exclude-standard | while IFS= read -r f; do git diff --no-index -- /dev/null "$f"; done';
            assert.strictEqual(guard({ tool_input: { command: loop } }).status, 0, 'control: the loop is not refused');
            assert.ok(spawnSync('sh', ['-c', loop], { cwd: repo, encoding: 'utf8' }).stdout.includes(KEY), 'control: an unseen loop prints the key');
            execFileSync('sh', ['-c', 'git add -N . && git diff HEAD >/dev/null; git reset -q'], { cwd: repo });
            assert.ok(!fs.existsSync(mergeHead), 'control: the reset recipe drops MERGE_HEAD');
    }
    finally { fs.rmSync(repo, { recursive: true, force: true }); }
    }
});

// ------------------------------------------------------------------ JSON on Windows (SD13 contract, the skill texts)

// Git for Windows ships no jq (5e550029 and 5e550073 hit exit 127): a skill or seat that parses JSON says `node -e`.
// `gh ... --jq` is gh's own built-in filter and needs no jq binary. The capture-usage-report and habits-adjust-agents-md
// folders are pinned by usage-audit-sd-t5.test.mts: their prose says 'never `jq`', which this pattern reads as a call.
test('no skill or seat text runs a bare jq', () =>
{
    const OTHER_TRACK = new Set(['capture-usage-report', 'habits-adjust-agents-md']);
    const files: string[] = [];
    const walk = (dir: string): void => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.md$/.test(e.name)) files.push(p); } };
    for (const d of fs.readdirSync(path.join(ROOT, 'stack', 'skills'), { withFileTypes: true }))
        if (d.isDirectory() && !OTHER_TRACK.has(d.name)) walk(path.join(ROOT, 'stack', 'skills', d.name));
    walk(path.join(ROOT, 'stack', 'agents'));
    const bare = /(?:^|[|;&(`]\s*|\$\(\s*)jq\b(?!uery)/m;
    const hits = files.filter((f) => bare.test(fs.readFileSync(f, 'utf8').replace(/--jq\b/g, '')));
    assert.deepStrictEqual(hits.map((f) => path.relative(ROOT, f)), []);
});

// ------------------------------------------------------------------ SD15 - task-solve's close and size

// The `ask` blocks of a text, as { question, options: [label] }.
const asksOf = (text: unknown): { question: string; options: string[] }[] => [...String(text).matchAll(/^[ \t]*```ask[ \t]*\n([\s\S]*?)^[ \t]*```/gm)].map((m) =>
{
    const lines = (m[1] as string).split('\n').map((l) => l.trim()).filter(Boolean);
    return { question: lines[0] ?? '', options: lines.slice(1).map((l) => (/^- '(.*)'(?: - |$)/.exec(l) || [])[1]).filter((label): label is string => Boolean(label)) };
});

// 5e550020#9: the close ask left the unpushed commit out; the user typed 'commit both and push them' in Other.
test('5e550020#9: an unpushed commit is its own close question, Hold first and recommended', () =>
{
    const solve = read('stack/skills/task-solve/SKILL.md');
    const push = asksOf(solve).find((a) => /is not pushed to <remote>/.test(a.question));
    assert.ok(push, 'the push question is a template');
    assert.deepStrictEqual(push.options, ['Hold - push later (Recommended)', 'Push now']);
    assert.match(push.question, /merge <A> before <B> - why/, 'several branches name the merge order');
    assert.match(flat(solve), /An unpushed commit is its own question too/);
});

// 5e550020#10: a documented test command proved wrong (6 false reds without a platform flag) had no close-out route.
test('5e550020#10: a command the cycle proved wrong is doc drift, named against AGENTS.md or the run book', () =>
{
    const mech = flat(read('stack/skills/task-solve/references/step-mechanics.md'));
    assert.match(mech, /A build, test or run command this cycle proved wrong[^.]*is doc drift too/);
    assert.match(mech, /names the AGENTS\.md line or the run-book section \(`<docs-path>\/awareness\/RUN-AND-DEBUG-AWARENESS\.md`\)/);
});

// ------------------------------------------------------------------ SD15 - the upgrade gate and the execution verdict

// 5e550009#1: 'The staged plan is ready ... Execute it stage by stage?' fired with no text block since the plan was built -
// the user approved blind. 5e550009#2: the run then dropped every seat on its own call ('the stages share csproj files').
test('5e550009#1 #2: the upgrade gate follows a printed plan and offers the in-session mode, never drops seats alone', () =>
{
    const up = read('stack/skills/task-version-upgrade/SKILL.md');
    assert.match(flat(up), /PRINT the staged plan in the chat first - the `playbooks:` line, then every stage with its edits, its verification command and its rollback point - in the same turn as the gate/);   // + SKF-12's receipt line
    const gates = asksOf(up).filter((a) => /^The staged plan above/.test(a.question));
    assert.strictEqual(gates.length, 2, 'both gate templates say the plan is above');
    assert.ok(!asksOf(up).some((a) => /^The staged plan is ready:/.test(a.question)), 'no gate over an unshown plan');
    assert.deepStrictEqual(gates[0]?.options, ['Approve - execute through the seats (Recommended)', 'Approve - execute in this session', 'Just the plan', 'Stop - changes needed']);
    assert.match(flat(up), /The mark moves to 'in this session' when the verdict reads `serial`; the run never drops the seats on its own call/);
    assert.match(flat(up), /Load `habits-execution-strategy` \(the Skill tool\); its `Execution:` line is the mode reason/);
    const strat = flat(read('stack/skills/habits-execution-strategy/SKILL.md'));
    assert.match(strat, /Inside a flow that owns dispatch - the solve flows, the diagnose flow, the version-upgrade flow -/);
    // Task 12 reworded the clause: the mark moves to the serial-seats option where the flow offers one, else the in-session one, and never past the gate.
    assert.match(strat, /A `serial` verdict moves the gate's mark to the in-session option - to the serial-seats option from 4 task cards, where the flow offers one - never past the gate: the user's pick there decides whether seats run/);
});

// 5e550020#2: the plan audit applied a 'non-judgment' fix that dropped a correct `-p:Platform=x86` from the test
// command, hedged 'if the project lacks that configuration, say so', with no read of the test project: 6 false reds.
test('5e550020#2: a command-changing fix lands only with its proof quoted; a hedged one is an unverified finding', () =>
{
    const vp = flat(read('stack/skills/task-verify-plan/SKILL.md'));
    assert.match(vp, /Nor is a fix that changes a build, test or acceptance COMMAND \(a flag, a configuration, a project path\) unless the run or read that proves the new form is quoted in the `Gated` block/);
    assert.match(vp, /a fix hedged on an assumption \('if the project lacks that configuration, say so'\) is a finding marked `unverified`, left in the plan as written for the build to prove, never applied in-step/);
});

// 5e550007#7: 'Redo passes in full-suite order' rested on `grep ... | head -8` of 39 failure names; the other 31 were
// never read, and 'the other 37 are the extension going silent' had no log check.
test('5e550007#7: a per-test claim quotes that test\'s own log line, and a head of the list proves only what it printed', () =>
{
    const gate = flat(read('stack/skills/habits-done-gate/SKILL.md'));
    assert.match(gate, /A claim about a NAMED test inside a run \('X passes in full-suite order', 'the other 37 fail for Y'\) quotes that test's own line from the run's saved log, found by its name/);
    assert.match(gate, /a `head` of it proves the lines it printed and nothing past them/);
    assert.match(gate, /A claim about a named test, or about all the failures, resting on a `head` of the log that never printed it\./);
});

// 5e550073#5: 31 documentation plans adapted the code-only task card on their own.
test('5e550073#5: a documentation plan has its own card - target, change, evidence, verification', () =>
{
    const pw = read('stack/skills/habits-plan-writing/SKILL.md');
    const card = (/A documentation plan[\s\S]*?```text\n([\s\S]*?)```/.exec(pw) || [])[1] || '';
    assert.deepStrictEqual([...card.matchAll(/^- (\w+):/gm)].map((m) => m[1]), ['target', 'change', 'evidence', 'verification', 'estimate']);   // PF1: no status line - the script records it
    assert.match(flat(pw), /four fields in place of `files`, `anchors`, `traps`, `test`, `acceptance` and `log_points`/);
});

// ------------------------------------------------------------------ SD15 - the related-projects capture

// 5e550057#3: the seats stamped the sibling's branch@sha against their agent file (the brief asked for it) and ran 12
// read-only git calls; the prior doc's missing sibling sha forced a date-based drift reconstruction (5 Bash calls).
test('5e550057#3: the analyzer stamps the sibling\'s read_at and may read its git history, never mutate it', () =>
{
    const seat = flat(read('stack/agents/related-project-analyzer.md'));
    assert.match(seat, /`Bash` reaches it only through READ-ONLY git - `git -C <sibling> rev-parse \| log \| diff \| ls-files \| show`/);
    assert.match(seat, /\*\*Bash does nothing else\*\*: the read-only git above, the clone and its `rm -rf <scratch>\/<name>` cleanup/);
    assert.match(seat, /no checkout, fetch, pull, reset or stash/);
    assert.match(seat, /read_at: <sibling branch>@<short sha> \| n\/a - not a git checkout/);
    assert.match(seat, /the house schema minus `captured:` \(the caller stamps that per entry at merge, from the host's branch and sha - never you\)/, 'captured: stays the host stamp');
    const related = flat(read('stack/skills/capture-awareness/references/related-projects.md'));
    assert.match(related, /read_at: main@9f8e7d6 captured: develop@a1b2c3d, 2026-07-24/);
    assert.match(related, /`read_at:` is the other side's provenance: the SIBLING's own `<branch>@<short-sha>`/);
    assert.match(related, /the `read_at:` its entry already carries in the doc \(a re-capture starts from what changed since\)/);
});

// 5e550057#4: the skill said apply markdown-style to the doc; the markdown-docs rule says the generated docs root takes no load.
test('5e550057#4: the awareness docs load no formatting skill - each shape is fixed in its reference', () =>
{
    const skill = read('stack/skills/capture-awareness/SKILL.md');
    for (const f of ['SKILL.md', 'references/agents.md', 'references/project.md', 'references/related-projects.md'])
        assert.doesNotMatch(read(`stack/skills/capture-awareness/${f}`), /markdown-style/, f);
    assert.match(flat(skill), /Each doc's shape is fixed verbatim in its reference - no formatting skill loads for them/);
});

// ------------------------------------------------------------------ SD09 - the architecture capture's zero-drift exit

// 5e550057#1 (residual of 19a0571f): an older release's rule named `.alfred/docs/architecture/ASSESSMENT.md`, a doc
// that had moved, and survived two capture runs that exited at zero drift with 'no rule regeneration'. The part's own rule
// left with the capture-awareness merge (2026-10-29): its zero-drift exit writes nothing, and the router's close recomposes
// the awareness rule from disk after every part, so no path a run did not write can outlive it.
test('5e550057#1: the zero-drift exit writes nothing, and the router close recomposes the awareness rule after it', () =>
{
    const part = flat(read('stack/skills/capture-awareness/references/architecture.md'));
    assert.match(part, /report `docs current at <branch>@<short-sha>, captured <date> - no drift, nothing rewritten` and stop - no other reference loads/);
    assert.doesNotMatch(part, /alfred-architecture/);
    assert.match(flat(read('stack/skills/capture-awareness/SKILL.md')), /After the last part of any run but a lone code-style one, `node "<caps>" --rule` composes `\.claude\/rules\/alfred-awareness\.md`/);
});

// 5e550073#4: 29 fork seats spent ~61.6M of ~69.2M input tokens re-reading the parent; seats $20.44 against main $17.73.
test('5e550073#4: the mode choice prices a fork against a briefed seat', () =>
{
    const strat = flat(read('stack/skills/habits-execution-strategy/SKILL.md'));
    assert.match(strat, /\*\*A fork or a briefed seat\*\* - a fork starts from this whole conversation and re-sends it on every turn it takes/);
    assert.match(strat, /Past the install's fresh-session trigger, brief a named or Explore seat; fork only a seat that needs this conversation's own state/);
    assert.match(strat, /A fork dispatched past the fresh-session trigger for a unit a brief could carry\./);
});

// 5e550007#2 / #3: a small run grew to 10 files and closed with no review; the re-check is a script line, the review a receipt.
test('5e550007#2 #3: a trivial or small close re-checks its size by script and carries its review receipt', () =>
{
    const solve = flat(read('stack/skills/task-solve/SKILL.md'));
    assert.match(solve, /The size can be raised mid-run, never lowered - re-checked before a trivial or small close \(`references\/full-spec\.md`\); a small close's `Result:` carries `review: <reviewer> - <its verdict>`/);
    const spec = flat(read('stack/skills/task-solve/references/full-spec.md'));
    assert.match(spec, /`node "\$SPEC" --touched <trivial\|small>`/);
    assert.match(spec, /On `raise to standard` the size rises where the run stands/);
    const body = read('stack/skills/task-solve/SKILL.md').replace(/^---\n[\s\S]*?\n---\n/, '');
    assert.ok(body.length < 17700, `the body stays under its cap (I29: 17,700): ${body.length}`);
});
