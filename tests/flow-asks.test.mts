// Pilot 3's flow block (b4-pilot-3-flow): the review's live probe cost $6.64 over five cells and got one result,
// the close ask recommended a commit six times out of six ($6.36, 19 gate denials), 18 of 40 asks carried no
// Recommended mark, and ours/data-02 r2 failed because its blocker ask offered 'You run it' instead of the
// in-session route. These pins hold the fixes in the skill text, the review seat's brief, the stop-contract
// hook's close push, and lint check 61 over every `ask` template.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictResult } from '../scripts/hook-test-env.mts';
import * as lintSkills from '../scripts/lint-skills.mts';
import { groupAt } from '../scripts/test-assert.mts';
import { askBlocks } from '../scripts/ask-blocks.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a hook case
const { lintAskTemplates, lintFlowAskPresence, ASK_FLOW_SKILLS, ASK_FLOW_TEMPLATES, hookOtherRe } = lintSkills;

const ROOT = path.join(import.meta.dirname, '..');
const SKILLS = path.join(ROOT, 'stack', 'skills');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
// A skill's whole text: the core plus every reference it loads on demand.
const skillText = (name: string) => {
    const dir = path.join(SKILLS, name);
    const refs = fs.existsSync(path.join(dir, 'references')) ? fs.readdirSync(path.join(dir, 'references')).filter((f) => f.endsWith('.md')) : [];
    return [fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), ...refs.map((f) => fs.readFileSync(path.join(dir, 'references', f), 'utf8'))].join('\n');
};
// Every `ask` block of a text, as { question, options: [label] }.
interface Ask { question: string; options: string[] }
const asks = (text: string): Ask[] => askBlocks(text).map((b) => ({ question: b.question, options: b.options.map((o) => o.label) }));
const flat = (s: string) => s.replace(/\s+/g, ' ');

// ---- A3: the review's live probe is bounded ------------------------------------------------------
test('A3: the review counts an in-process run through the real Program, else takes ONE boot attempt', () => {
    const core = flat(read('stack/skills/task-verify-code/SKILL.md'));
    assert.match(core, /WebApplicationFactory/, 'the in-process route is named');
    assert.match(core, /real `Program`/, 'through the app\'s own Program');
    assert.match(core, /ONE boot attempt/, 'the attempt is bounded');
    assert.match(core, /NOT RUN - environment/, 'and the verdict it ends on is stated');
    assert.doesNotMatch(core, /a NOT RUN live-probe is never a pass/, 'the line that drove the retries is gone');
    assert.match(core, /never write to a database/i, 'the probe never rewrites shared state it did not start');
    const seat = flat(read('stack/agents/aspnet-verifier.md'));
    assert.match(seat, /WebApplicationFactory[^.]*real `Program`/, 'the review seat carries the same bound');
    assert.match(seat, /ONE boot attempt/);
    assert.match(seat, /NOT RUN - environment/);
});

// ---- A4: every flow ask marks exactly one recommendation; the close recommends Hold -------------
test('A4: lint check 61 fails an ask template with no mark, or with two', () => {
    const block = (...opts: string[]) => ['```ask', 'Build it now? The plan is gated.', ...opts.map((o) => `- '${o}' - why`), '```'].join('\n');
    assert.deepStrictEqual(lintAskTemplates([{ file: 'a.md', text: block('Go (Recommended)', 'Stop') }]), []);
    assert.match(lintAskTemplates([{ file: 'a.md', text: block('Go', 'Stop') }]).join('\n'), /a\.md.*no option marked '\(Recommended\)'/);
    assert.match(lintAskTemplates([{ file: 'b.md', text: block('Go (Recommended)', 'Stop (Recommended)') }]).join('\n'), /b\.md.*2 options marked/);
    assert.match(lintAskTemplates([{ file: 'c.md', text: block('Go (Recommended)') }]).join('\n'), /c\.md.*fewer than two options/);
    const indented = block('Go', 'Stop').split('\n').map((l) => `   ${l}`).join('\n');
    assert.match(lintAskTemplates([{ file: 'd.md', text: `1. **STEP** - ask:\n\n${indented}\n` }]).join('\n'), /d\.md.*no option marked/, 'an indented template is read too');
});

// Audit 2026-10-20 C01 (5e550094, 5e550011): 'Not yet - changes needed' - say what changes in Other' was sent verbatim and
// denied by the stop contract's OTHER_RE on every run. Check 61 runs the hook's own regex, read from its source line.
test('C01: check 61 fails an ask option that tells the user to type into Other, with the hook\'s own OTHER_RE', () => {
    const re = hookOtherRe();
    assert.ok(re instanceof RegExp, 'the regex is read from guard-stop-contract.js');
    const hookSrc = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract-command.mts'), 'utf8');
    assert.ok(hookSrc.includes(`const OTHER_RE = ${re.toString()};`), 'the lint holds the very literal the hook runs');
    const block = (...lines: string[]) => ['```ask', 'Approve the plan? The gate passed.', ...lines, '```'].join('\n');
    for (const bad of [
        "- 'Not yet - changes needed' - edit the plan, or say what changes in Other",
        "- 'Apply some - name them in Other' - only the changes you list",
        "- 'I will type them via Other' - the run maps the locations you type",
        "- 'Changes needed' - type them into the Other box",
    ]) {
        const out = lintAskTemplates([{ file: 'x.md', text: block("- 'Approve (Recommended)' - build it", bad) }]).join('\n');
        assert.match(out, /x\.md.*tells the user to type into Other/, bad);
    }
    // the rewritten shape: a label-only pick, the detail asked for in plain text after it
    assert.deepStrictEqual(lintAskTemplates([{ file: 'y.md', text: block("- 'Approve (Recommended)' - build it", "- 'Not yet - changes needed' - edit the plan yourself, or I ask what to change next, in plain text") }]), []);
    // a missing hook line is a finding, never a silent pass
    assert.match(lintAskTemplates([{ file: 'z.md', text: block("- 'Go (Recommended)' - a", "- 'Stop' - b") }], null).join('\n'), /no one-line `const OTHER_RE/);
    assert.strictEqual(hookOtherRe(path.join(import.meta.dirname, '..', 'scripts', 'no-such-hook.js')), null);
});

test('C01: no shipped ask template tells the user to type into Other', () => {
    const re = hookOtherRe();
    const root = path.join(import.meta.dirname, '..');
    assert.ok(re !== null, 'the regex is read from guard-stop-contract.js');
    const hits: string[] = [];
    const walk = (d: string): void => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.md')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/^[ \t]*```ask[ \t]*\n([\s\S]*?)^[ \t]*```/gm)) for (const l of groupAt(m).split('\n').map((x) => x.trim())) if (/^- '/.test(l) && re.test(l)) hits.push(`${path.relative(root, p)}: ${l}`); } };
    walk(path.join(root, 'stack', 'skills'));
    walk(path.join(root, 'setup-plugin'));
    assert.deepStrictEqual(hits, []);
});

// Review of pilot 4, M6: a label holding an apostrophe read as unmarked, and a mark on the second option passed.
test('A4: check 61 reads a label up to its last quote before the why, and wants the recommendation first', () => {
    const block = (...opts: string[]) => ['```ask', 'Commit it? The review passed.', ...opts.map((o) => `- '${o}' - why`), '```'].join('\n');
    assert.deepStrictEqual(lintAskTemplates([{ file: 'e.md', text: block("Hold - don't commit yet (Recommended)", 'Commit') }]), [], 'an apostrophe inside the label');
    assert.deepStrictEqual(lintAskTemplates([{ file: 'e.md', text: ['```ask', 'Go?', "- 'Go (Recommended)'", "- 'Stop'", '```'].join('\n') }]), [], 'an option with no why');
    assert.match(lintAskTemplates([{ file: 'f.md', text: block('Stop', 'Go (Recommended)') }]).join('\n'), /f\.md.*'\(Recommended\)' option is listed 2nd - list it first/);
});

// M6 too: the presence check passed while any one template was left, so a stop dropped back to prose went unseen.
test('A4: check 61 counts each flow skill\'s templates in SKILL.md itself, so removing one goes red', () => {
    const texts = Object.fromEntries(ASK_FLOW_SKILLS.map((name) => [name, fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8')]));
    assert.deepStrictEqual(lintFlowAskPresence(texts), [], 'the shipped SKILL.md files pass');
    for (const name of ASK_FLOW_SKILLS) {
        const original = texts[name];
        assert.ok(original !== undefined, `${name}: SKILL.md is read`);
        const dropped = original.replace(/^([ \t]*)```ask[ \t]*\n[\s\S]*?^[ \t]*```[ \t]*\n/m, '$1(the stop, in prose)\n');
        assert.notStrictEqual(dropped, original, `${name}: a template was removed`);
        assert.match(lintFlowAskPresence({ ...texts, [name]: dropped }).join('\n'), new RegExp(`${name}/SKILL\\.md.*\`ask\` template`), `${name}: one template fewer is red`);
    }
    assert.match(lintFlowAskPresence({ ...texts, 'task-solve': undefined }).join('\n'), /task-solve\/SKILL\.md/, 'a missing SKILL.md is red');
});

// Final fix wave T12/T13 M2: the counter counts closed fences only, so a pinned SKILL.md whose last template lost its closing line reads one short.
test('A4: a flow skill whose last ask template is left unterminated goes red', () => {
    const name = 'task-solve-cross';
    const original = fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8');
    const lastFence = original.lastIndexOf('```ask');
    const close = original.indexOf('```', lastFence + 6);
    assert.ok(lastFence >= 0 && close > lastFence, 'the last template has a closing fence');
    const open = original.slice(0, close) + original.slice(close + 3);
    assert.deepStrictEqual(lintFlowAskPresence({ [name]: original }).filter((f) => f.includes(`${name}/SKILL.md`)), [], 'closed, it passes');
    assert.match(lintFlowAskPresence({ [name]: open }).join('\n'), new RegExp(`${name}/SKILL\\.md: carries \\d+ \`ask\` template`), 'unterminated, it is one short');
});

test('A4: the three flow skills each carry ask templates, and every one passes check 61', () => {
    // audit 2026-10-14 SKF-06: the three loops, task-implement and task-build-from-scratch joined - auto-mode answers only a marked ask
    assert.deepStrictEqual([...ASK_FLOW_SKILLS].sort(), ['capture-awareness', 'capture-quality', 'habits-adjust-agents-md', 'habits-commit-checkpoint', 'issue-diagnoser', 'loop-architecture-quality', 'loop-code-quality', 'loop-quality',
        'loop-test-coverage-quality', 'task-build-from-scratch', 'task-design', 'task-implement', 'task-solve', 'task-solve-cross', 'task-verify-plan', 'task-version-upgrade']);
    for (const name of ASK_FLOW_SKILLS) {
        const found = asks(skillText(name));
        assert.ok(found.length >= (['habits-adjust-agents-md', 'task-design'].includes(name) ? 1 : 2), `${name}: ${found.length} ask template(s)`);
        for (const a of found) assert.strictEqual(a.options.filter((o) => /\(Recommended\)$/.test(o)).length, 1, `${name}: ${a.question}`);
    }
});

// The user's ruling 2026-10-13 (usage audit 2026-10-10, session 5e550031: the closes recommended Hold and the user overrode
// it 3 of 3 times): a LOCAL commit takes the mark - it stays on this machine and `git reset --soft HEAD~1` undoes it - and
// every push or publish ask recommends holding, since it leaves the machine. One rule, every ask that offers either.
test('A4: a commit ask recommends the local commit and a push or publish ask recommends holding, in every skill', () => {
    for (const name of ['task-solve', 'task-solve-cross']) {
        const text = skillText(name);
        const close = asks(text).find((a) => a.options.some((o) => /^Commit/.test(o)));
        assert.ok(close, `${name}: a close ask that offers the commit`);
        assert.deepStrictEqual(close.options[0], 'Commit now (Recommended)', `${name}: the local commit is the recommendation, listed first`);
        assert.match(flat(text), /habits-commit-checkpoint/, `${name}: a picked commit runs the checkpoint`);
    }
    let commits = 0, pushes = 0, asked = 0;
    for (const name of fs.readdirSync(SKILLS)) {
        const dir = path.join(SKILLS, name);
        if (!fs.statSync(dir).isDirectory()) continue;
        const files = [path.join(dir, 'SKILL.md')];
        if (fs.existsSync(path.join(dir, 'references'))) for (const f of fs.readdirSync(path.join(dir, 'references'))) files.push(path.join(dir, 'references', f));
        for (const f of files.filter((x) => x.endsWith('.md') && fs.existsSync(x))) {
            for (const a of asks(fs.readFileSync(f, 'utf8'))) {
                const marked = a.options.find((o) => /\(Recommended\)$/.test(o));
                if (a.options.some((o) => /^Commit now\b/.test(o))) { commits += 1; assert.strictEqual(marked, 'Commit now (Recommended)', `${f}: ${a.question}`); }
                if (a.options.some((o) => /^(Push now|Publish)\b/.test(o)))
                {
                    pushes += 1;
                    if (/^You asked for this push/.test(a.question)) { asked += 1; assert.ok(/^(Push now|Publish) \(Recommended\)$/.test(a.options[0] ?? ''), `${f}: an asked push marks the push first: ${a.question}`); }
                    else assert.strictEqual(marked, 'Hold - push later (Recommended)', `${f}: ${a.question}`);
                }
            }
        }
    }
    assert.ok(commits >= 3 && pushes >= 4 && asked >= 2, `the walk found the asks (commit ${commits}, push ${pushes}, asked ${asked})`);
});

// N04 (session audit 2026-11-27): the user asked 'can we publish?', the agent proposed it, the user said 'Do the update',
// and the ask still marked Hold - the publish waited 34 minutes. A push the typed words asked for marks the push.
test('N04: a push template whose question opens \'You asked for this push\' marks Push now or Publish first, after the unasked one', () =>
{
    for (const name of ['task-solve', 'habits-commit-checkpoint'])
    {
        const text = read(`stack/skills/${name}/SKILL.md`);
        const pushes = asks(text).filter((a) => a.options.some((o) => /^(Push now|Publish)\b/.test(o)));
        assert.strictEqual(pushes.length, 2, `${name}: the unasked and the asked push template`);
        const [unaskedPush, askedPush] = pushes;
        assert.ok(unaskedPush !== undefined && askedPush !== undefined, `${name}: both push templates are read`);
        assert.ok(!/^You asked for this push/.test(unaskedPush.question), `${name}: the unasked template stays first`);
        assert.strictEqual(unaskedPush.options[0], 'Hold - push later (Recommended)', `${name}: the unasked template marks Hold`);
        assert.match(askedPush.question, /^You asked for this push:/, `${name}: the asked template`);
        assert.match(groupAt(askedPush.options, 0), /^(Push now|Publish) \(Recommended\)$/, `${name}: the push is first and marked`);
        assert.strictEqual(askedPush.options[1], 'Hold - push later', `${name}: Hold second, unmarked`);
    }
});

test('A4: the stop-contract hook\'s pending-close push offers no commit', () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'a4-'));
    try {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'stack', 'hooks', 'guard-stop-contract.js')], {
            input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'a4', last_assistant_message: 'The fix is done and the suite is green. Not pushed yet - the next step whenever you are ready.' }),
            encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: project, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(project, 'log-')) },
        });
        assert.strictEqual(r.status, 2, 'the pending close is still held');
        assert.doesNotMatch(r.stderr, /push or hold|commit now/i, 'the push names no commit or push as the next move');
        assert.match(r.stderr, /uncommitted diff is held/i, 'and says the diff stays held');
    } finally { fs.rmSync(project, { recursive: true, force: true }); }
});

// ---- A5: a blocked tool is recovered in the session ----------------------------------------------
test('A5: the build-step blocker ask recommends the in-session route, never retry or you-run-it', () => {
    const blocker = asks(skillText('task-solve')).find((a) => a.options.some((o) => /^Re-scope around it/.test(o)));
    assert.ok(blocker, 'the blocker ask is a template');
    const recommended = blocker.options.find((o) => /\(Recommended\)$/.test(o));
    assert.ok(recommended !== undefined, 'the blocker ask marks an option');
    assert.match(recommended, /^Re-scope around it/, 'the in-session route is recommended');
    for (const o of blocker.options) assert.doesNotMatch(o, /you run it|run it myself|retry/i, o);
});

test('A5: the build bar - a model change never leaves its task without its migration', () => {
    const core = flat(read('stack/skills/task-implement/SKILL.md'));
    assert.match(core, /model change never leaves its task without its migration/i);
    assert.match(core, /design-time/i, 'the generator runs against the design-time factory\'s project');
    assert.match(core, /hand-written/i, 'and falls back to a hand-written migration');
});

// ---- Task 1 (flow-cost): on a full spec, design and plan audit are one step with one approval ask ---------------
// Pilot 3: the gate changed the plan in 1 of 4 feature cells, and the steps before the build cost $0.95-1.65 a cell.
test('full spec: the solve flow states the checklist, runs the check script and pins the merged ask', () => {
    // stack audit 2026-10-20 row 13: +1 task-solve (judgment item), +1 issue-diagnoser (4a / 4c close), task-version-upgrade pinned at 5;
    // usage audit 2026-11-03 U28: +1 task-solve (the step-5 findings stop); N04 2026-11-27: +1 task-solve (the asked-push twin); burn-down R127: +1 capture-quality (the unstamped stop)
    assert.deepStrictEqual(ASK_FLOW_TEMPLATES, { 'task-solve': 12, 'task-solve-cross': 5, 'issue-diagnoser': 5, 'habits-adjust-agents-md': 3,
        'loop-architecture-quality': 10, 'loop-code-quality': 10, 'loop-test-coverage-quality': 8, 'loop-quality': 6, 'capture-quality': 11, 'capture-awareness': 3, 'task-implement': 11, 'task-build-from-scratch': 5,
        'task-version-upgrade': 5, 'task-design': 1, 'task-verify-plan': 2, 'habits-commit-checkpoint': 5 });
    for (const name of ['task-solve', 'task-solve-cross']) {
        const core = fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8');
        // task-solve keeps the checklist in the reference its step names (prose A/B 2026-11-04, CAP-1), its body at its cap
        const list = name === 'task-solve' ? `${core}\n${fs.readFileSync(path.join(SKILLS, name, 'references', 'full-spec.md'), 'utf8')}` : core;
        assert.match(core, /scripts\/spec-check\.js/, `${name}: the check is a script, not a judgment`);
        assert.match(flat(list), /the surface/i, `${name}: surface`);
        assert.match(flat(list), /observable behaviour/i, `${name}: behaviour`);
        assert.match(flat(list), /tests or acceptance criteria/i, `${name}: verification`);
        assert.match(flat(list), /more than one stack/i, `${name}: a multi-stack request keeps every gate`);
        assert.match(flat(list), /auth, secret or payment path/i, `${name}: a security path keeps every gate`);
        const merged = asks(core).find((a) => /^Full spec/.test(a.question));
        assert.ok(merged, `${name}: the merged step's one approval ask is a template`);
        assert.match(groupAt(merged.options, 0), /^Build as planned.*\(Recommended\)$/, `${name}: build as planned is recommended, first`);
    }
    assert.match(flat(read('stack/skills/task-solve/SKILL.md')), /`path: merged` you may raise to gated[^.]*never lower\./, 'the model may raise the script\'s verdict to gated, never lower it');
});

// Usage audit 2026-11-03 U11: 'write your own in Other' in the QUESTION passed the option-only check.
test('U11: type-into-Other in the question text is denied', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u11-'));
    try {
        const tp = path.join(dir, 't.jsonl');
        fs.writeFileSync(tp, JSON.stringify({ type: 'assistant', message: { id: 'a', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: 900 } } }) + '\n');
        const ask = (q: { question: string; header?: string; options: { label: string; description: string }[] }) => verdictResult(spawnSync(process.execPath, [path.join(ROOT, 'stack', 'hooks', 'guard-stop-contract.js')], {
            input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'u11', transcript_path: tp, tool_name: 'AskUserQuestion', tool_input: { questions: [q] } }),
            encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(dir, 'log-')) },
        }));
        const opts = [{ label: 'Cache in Redis (Recommended)', description: 'shared across nodes' }, { label: 'Cache in memory', description: 'one node' }];
        for (const q of [{ question: 'Which cache? Pick one, or write your own in Other.', options: opts }, { question: 'Which cache?', header: 'or via Other', options: opts }]) {
            const r = ask(q);
            assert.strictEqual(r.status, 'ask', `${q.question} / ${q.header || ''}: ${r.stderr}`);
            assert.ok(typeof r.stderr === 'string', 'the hook wrote its answer as text');
            assert.match(r.stderr, /'Cache in Redis' \/ 'Cache in memory'/, 'the example names the ask\'s own first two labels');
        }
        assert.strictEqual(ask({ question: 'Which cache?', options: opts }).status, 0, 'the same ask without Other passes');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Moved from d8-skill-text.test.js when D8 was reverted (43a6f76a; the revert's review, minor 1): the seat-first and
// non-mode asks keep the option they mark - about ten of these marks have no other pin.
const MARKED_ASKS = [
    { file: 'stack/skills/capture-awareness/SKILL.md', firstLine: "Run the seat parts through their analyzer seats or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-awareness/references/architecture.md', firstLine: "First architecture capture across <the modules>. Characterize them through the architecture-analyzer seats or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-awareness/references/project-code-style.md', firstLine: "First style capture across <the languages>. Characterize them through the code-style-analyzer seats or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-awareness/references/related-projects.md', firstLine: "Characterize <the siblings> through the related-project-analyzer seats, one per sibling, or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-quality/SKILL.md', firstLine: "Run the chosen parts through their analyzer seats or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-quality/references/architecture-quality.md', firstLine: "Hunt the weaknesses and strengths of <the modules> through the architecture-analyzer seats or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-quality/references/code-quality.md', firstLine: "Judge <the modules> through the code-quality-analyzer seats or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-quality/references/test-coverage-quality.md', firstLine: "Analyze <the measured surfaces> through the test-coverage-analyzer seats or in this session?", recommended: "Through the seats (Recommended)" },
    { file: 'stack/skills/capture-preferences/references/tools-area.md', firstLine: "May agents use <server>?", recommended: "Main session only (Recommended)" },
    { file: 'stack/skills/habits-execution-strategy/SKILL.md', firstLine: "This task fits <the flow>: <what it adds for THIS task>. Start it, or proceed here directly?", recommended: "Start <the flow's slash command> (Recommended)" },
    { file: 'stack/skills/habits-execution-strategy/SKILL.md', firstLine: "The plan needs <N> seats / reaches <the scope past the request>. Run the trimmed plan?", recommended: "Run the trimmed plan (Recommended)" },
    { file: 'stack/skills/mode-output-scoring/SKILL.md', firstLine: "The <output> scored <S>/100 (level <n>); the next revision can reach at most <ceiling> - <the needs line, why it stopped, or nothing closable left>. How should it go on?", recommended: "Answer the open decisions (Recommended)" },
    { file: 'stack/skills/task-implement/SKILL.md', firstLine: "<task> FAILED: <why>.", recommended: "Stop and report (Recommended)" },
    { file: 'stack/skills/task-implement/SKILL.md', firstLine: "Both write routes refused the approval stamp: <the refusal>.", recommended: "Retry the stamp (Recommended)" },
    { file: 'stack/skills/loop-code-quality/SKILL.md', firstLine: "Both write routes refused the approval stamp: <the refusal>.", recommended: "Retry the stamp (Recommended)" }
];
test('the seat-first asks keep their marks', () => {
    for (const u of MARKED_ASKS) {
        const blocks = [...read(u.file).matchAll(/```ask\n([\s\S]*?)```/g)].map((m) => groupAt(m).split('\n'));
        const marked = blocks.filter((b) => b[0]?.trim() === u.firstLine).some((b) => b.some((l) => /^\s*- '/.test(l) && l.includes(`'${u.recommended}'`)));
        assert.ok(marked, `${u.file}: the ask "${u.firstLine.slice(0, 60)}" still marks '${u.recommended}'`);
    }
});

// ---- Serial seats: a third build mode for a plan whose tasks share one tree ------------------------
// Session 2026-12-09 (the user's pick): a serial plan of 4 or more task cards went to the session or to parallel seats,
// and parallel seats on one shared tree put two builds into one obj/bin. Serial seats run the cards one at a time.
test('serial seats: the mode text maps a serial verdict of 4 or more cards to serial seats, and the ask lists the mode', () => {
    const mech = flat(read('stack/skills/task-solve/references/step-mechanics.md'));
    assert.match(mech, /Three build modes/, 'the mode list gains the third');
    assert.match(mech, /\*\*serial seats\*\* - each task card goes to its stack's `<stack>-implementer` seat, ONE at a time, in the shared tree/);
    assert.match(mech, /session edits and builds nothing while a seat runs/, 'so no two builds touch one obj/bin');
    assert.match(mech, /`serial` with 4 or more task cards recommends serial seats/);
    assert.match(mech, /`serial` with fewer cards, and `batched`, recommend session/);
    assert.match(mech, /`parallel seats` recommends agents/, 'the parallel mapping is kept');
    assert.match(mech, /a worktree seat stopped and re-dispatched\)\. Serial seats work in the shared tree too\./, 'no isolation covers the third mode');
    assert.match(mech, /pick of serial seats is recorded as `approve --mode serial`/, 'the stamp has a third mode: a resume reads serial, never the parallel agents');
    assert.doesNotMatch(mech, /approve --mode agents/, 'no text records a serial pick as agents');
    const solve = flat(read('stack/skills/task-solve/SKILL.md'));
    assert.match(solve, /`approve --mode <session\|agents\|serial>` after the answer/, 'the owner of the shared Approved: shape lists the three modes');
    assert.match(solve, /\*serial seats\* \(`approve --mode serial`\): the agents dispatch, ONE seat at a time/, 'step 4 builds a serial stamp one seat at a time');
    assert.match(solve, /`approve --mode <session\|agents\|serial>`\), and the mark follows step 3's mode-fit rule/, 'the merged-spec line names the three modes');
    assert.doesNotMatch(solve, /Both modes build/, 'step 4 no longer assumes two modes');
    assert.match(flat(read('stack/skills/habits-plan-writing/SKILL.md')), /`Approved: <date> - mode <session\|agents\|serial>`/, 'the plan-writing habit restates the three');
    assert.match(flat(read('stack/skills/task-implement/SKILL.md')), /`task-solve`'s `mode <session\|agents\|serial>` approval line/);
    const sharedOwner = JSON.parse(read('meta/shared-rules.json')).rules['plan-approved-mode-shape'];
    assert.match(sharedOwner.owner.marker, /<session\|agents\|serial>/, 'the shared-rule marker is in step');
    const ask = asks(read('stack/skills/task-solve/SKILL.md')).find((a) => /^The plan is gated/.test(a.question));
    assert.ok(ask, 'the step-3 mode ask is a template');
    assert.deepStrictEqual(ask.options.map((o) => o.replace(/ \(Recommended\)$/, '')),
        ['Approve - build in this session', 'Approve - dispatch the agent seats', 'Approve - dispatch the seats one at a time', 'Not yet - changes needed', 'Resume in a fresh session']);
    const exec = flat(read('stack/skills/habits-execution-strategy/SKILL.md'));
    assert.match(exec, /\*\*Serial seats\*\* - /, 'the strategy skill names the mode');
    assert.match(exec, /`serial` with 4 or more task cards marks the serial-seats option where the flow offers one, else the in-session one/, 'and its verdict maps to the mark, only where the flow has the option');
    assert.doesNotMatch(exec, /to serial seats from 4 task cards/, 'the in-flow line no longer assumes every flow has the option');
});
