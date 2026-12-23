// Usage audit 2026-10-20, the rules / agents / skills track. One file for the track's prose pins, so the parallel
// apply branches never collide in a shared test file. Each block names its cluster and the sessions behind it; the
// behavioural halves (the inventory script's live-only line, spec-check's stop line) are pinned in their own suites.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import sharedRules from '../meta/shared-rules.json' with { type: 'json' };
import { alwaysOnSurface } from '../scripts/always-on-surface.mts';

const ROOT = path.join(import.meta.dirname, '..');

const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = (s: unknown): string => String(s).replace(/\s+/g, ' ');
const body = (rel: string): string => read(rel).replace(/^---\n[\s\S]*?\n---\n/, '');

// C34 (5e550074, 5e550075): a local start ran ~6 min against a production database on a typed 'it points at alpha'
// and one connection row seen elsewhere. The always-on gate reads the resolved target first; the run book records
// where each environment's target is picked; a fact the user types is a NOTE the capture writes, not a path.
test('C34: a data-store start reads its resolved target first, and the run book records it', () =>
{
    const gates = flat(read('stack/rules/alfred-quality-gates.md'));
    assert.match(gates, /Before you start a process that reaches a data store or a remote service .* read the target it will actually resolve .* count-only check per environment .* state it in the start line; a production match waits for the user's ask\. A typed 'it points at X', a 'connected' log line or a connection seen on X is no proof\./);
    const book = flat(read('stack/skills/capture-awareness/references/project.md'));
    assert.match(book, /- Data target: <per environment - the file or variable that picks the database a local start reaches, and the count-only check that names it/);
    assert.match(book, /More than one environment config .* the Data target line names the file that picks it/);
    assert.match(book, /Before a local start, run the Data target check/);
    // The router routes typed text to the project part; the part's modes and field template are its reference's (2026-10-29).
    assert.match(flat(read('stack/skills/capture-awareness/SKILL.md')), /any other text: a NOTE for the project part - never the chain/);
    assert.match(book, /\*\*NOTE\*\* - the doc exists and the arguments carry a typed fact .* no gate and no DISCOVER/);
    assert.ok(book.indexOf('**NOTE**') < book.indexOf('**CURRENT**'), 'a note is routed before the CURRENT shortcut can swallow it');
    assert.match(book, /Project: <created \| refreshed \| appended \| current \| kept>/);
});

// C33 (5e550076, 5e550016, 5e550078, 5e550074, 5e550079, 5e550077): one clause each in the always-on interaction rule.
test('C33: do the step yourself, answer the typed question first, re-read state, check the recommended effect', () =>
{
    const rule = flat(read('stack/rules/alfred-interaction.md'));
    assert.match(rule, /A step this session's tools can do(?: .*)? is never handed to the user as an instruction - check the tools you hold before you ask, then do it/);
    assert.match(rule, /A question typed while you work is answered in your next text, before the work goes on; one that questions what is running or what it touched first stops or holds that process\./);
    assert.match(rule, /Re-read state carried from an earlier turn or session .* before it becomes an ask, and check a Recommended option's stated effect with one read - an unchecked one is worded as unverified\./);
});

// C35 (5e550080, 5e550081, 5e550082): PARTIAL meant 'sampled by risk' in 9 of 9 hand-backs, so the re-gather step
// could not hold; an INLINE capture dispatched seats; the round cap surprised an unattended run's user.
test('C35: PARTIAL is files left unread, a risk sample is CHARACTERIZED, INLINE dispatches no seat', () =>
{
    const seat = flat(read('stack/agents/code-quality-analyzer.md'));
    assert.match(seat, /\*\*CHARACTERIZED\*\* - every handed rule source judged over the files you read\. A module sampled by risk at the depth run is CHARACTERIZED/);
    assert.match(seat, /\*\*PARTIAL\*\* - a file the dispatch required, or a handed rule source, stayed unread/);
    assert.match(seat, /`coverage: <files read> of <files in the module> - <whole \| sampled by risk: what the sample took>`/);
    const capture = flat(read('stack/skills/capture-quality/references/code-quality.md'));
    assert.match(capture, /came back PARTIAL \(a required file or rule source left unread - a module sampled by risk is CHARACTERIZED, its sample named\)/);
    assert.match(capture, /A run handed INLINE dispatches no seat/);
    const loop = flat(read('stack/skills/loop-code-quality/SKILL.md'));
    assert.match(loop, /a scope too small to fan out - one module, never several slices/);
    assert.match(loop, /'3 rounds, then STOP with the remainder listed'/);
});

// C37 (5e550011, 5e550085, 5e550084, 5e550086, 5e550077, 5e550083): the solve flow's contract gaps. The body sits at
// its re-attach cap, so the rules every size needs live in full-spec.md, the one reference every size reads.
test('C37: repro status, the answered question, the sibling route, the stamp order and the push count', () =>
{
    const spec = flat(read('stack/skills/task-solve/references/full-spec.md'));
    assert.match(spec, /a bug's `Result:` adds `Repro: <the reported error matched \| differs: <what it showed> \| not reproduced>`/);
    assert.match(spec, /a question in the arguments .* is answered in the stop's first sentence, before the fields/);
    assert.match(spec, /The files this names live in <sibling>, not here\./);
    const mech = flat(read('stack/skills/task-solve/references/step-mechanics.md'));
    assert.match(mech, /The approval is recorded \(`approve`\) after this ask is answered, quoting the answer - never in the same step as the gate block, ahead of the ask/);   // PF1: through the script
    assert.match(mech, /each backend route that handler calls confirmed to exist in THIS repo/);
    assert.match(read('stack/skills/task-solve/SKILL.md'), /<sha> on <branch> \(<N> commits\) is not pushed to <remote>/);
});

// C38 (5e550087, 5e550078, 5e550062): 'pre-existing' and 'uncapped' closes with no run of the unpatched code; an
// acceptance bar never tied to the reported symptom.
test('C38: a pre-existing or uncapped claim needs a baseline run; a bug plan\'s acceptance reproduces the symptom', () =>
{
    assert.match(flat(read('stack/skills/task-implement/SKILL.md')), /A red called pre-existing, or a fix closed on a pass the unpatched code was never seen to fail .* needs that check run on the base .* else the report says `unproven`/);
    assert.match(flat(read('stack/skills/task-verify-plan/SKILL.md')), /A bug plan's acceptance run reproduces the reported symptom .* an unapproved stand-in is a finding/);
});

// C40 (5e550088): the closing `rm -rf <tmp>` chained with other steps waited ~10 h for a permission answer.
test('C40: the usage report removes its temp dir alone, in the last call, and stays under its cap', () =>
{
    const raw = read('stack/skills/capture-usage-report/SKILL.md');
    assert.match(raw, /Then, alone in the run's last Bash call, `rm -rf "<tmp>"` with the printed path\./);
    assert.doesNotMatch(raw, /(&&|;)\s*rm -rf "<tmp>"/);
    assert.ok(raw.length < 19000, `SKC06 cap: ${raw.length}`);
});

// C42 (5e550089) + C32 (5e550090#6): compound shell in worktree briefs (862k of refusals), a stamp that blocked the
// checkpoint's seat, an invented reuse ask; notification polls while seats ran.
test('C42: worktree briefs ask for plain commands, the loops clear their stamp before the commit ask, reuse is an ask', () =>
{
    for (const skill of ['loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality', 'task-build-from-scratch', 'task-solve-cross'])
    {
        const trio = flat(read(`stack/skills/${skill}/references/domain-trio-protocol.md`));
        assert.match(trio, /run each Bash call as ONE plain command from the worktree root/, skill);
        assert.match(trio, /After a dispatch, end the turn: each hand-back arrives on its own/, skill);
    }
    for (const skill of ['loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality'])
        assert.match(flat(read(`stack/skills/${skill}/SKILL.md`)), /delete the round's APPROVED stamp first .* - then the commit decision is the ask below/, skill);
    assert.match(flat(read('stack/skills/loop-architecture-quality/SKILL.md')), /through the reuse ask in `references\/loop-mechanics\.md`/);
    assert.match(read('stack/skills/loop-architecture-quality/references/loop-mechanics.md'), /- 'Reuse it as the work list \(Recommended\)'/);
});

// C22 (5e550092, 5e550090, 5e550091) + C32: a next command typed into a 250k chat; polls while seats ran. Since the
// cache-aware verdict (2026-10-28, the final review's I2) the command is offered here first and `/clear, then` rides the
// fresh option, marked only where a hook says a fresh session pays back.
test('C22 + C32: capture closes offer the next command here, then after /clear; dispatching captures end the turn', () =>
{
    const SHARED = "Mark the fresh option only when a hook's fresh-session text in this session says a fresh session pays back, and then it goes first, the in-session option after it unmarked; on Claude Code the stop-contract hook drops it where one does not, and when that leaves one option it refuses the ask - then take the option it names.";
    for (const rel of ['stack/skills/capture-awareness/references/architecture-report-fields.md', 'stack/skills/capture-quality/references/architecture-quality.md', 'stack/skills/capture-quality/references/code-quality.md']) {
        const t = flat(read(rel));
        assert.match(t, /is offered to run here first, and `Start it in a fresh session: \/clear, then <command>` after it/, rel);
        assert.ok(t.includes(SHARED), `${rel}: the shared line`);
        assert.doesNotMatch(t, /re-sends all of it|far past a fresh session's floor|reads `\/clear, then <command>`/, rel);
    }
    const scratch = flat(read('stack/skills/task-build-from-scratch/SKILL.md'));
    assert.doesNotMatch(scratch, /each in a FRESH session|wants a fresh session anyway/);
    assert.match(scratch, /each here, or in a fresh session where a hook's fresh-session text says one pays back/);
    const impl = flat(read('stack/skills/task-implement/SKILL.md'));
    assert.doesNotMatch(impl, /Run this in a fresh session/);
    assert.match(impl, /offer one where a hook's fresh-session text says it pays back with the cache warm/);
    const reg = sharedRules.rules['fresh-option-mark'];
    assert.ok(reg && reg.owner.file === 'stack/skills/task-solve/SKILL.md', 'the shared line is registered, task-solve its owner');
    assert.equal(reg.sites.length, 9, 'every other copy is a site');
    for (const rel of ['capture-awareness/references/architecture.md', 'capture-quality/references/architecture-quality.md', 'capture-quality/references/code-quality.md'])
        assert.match(flat(read(`stack/skills/${rel}`)), /After the dispatch, end the turn: each hand-back arrives on its own/, rel);
});

// C43 (5e550027, 5e550093, 5e550016): an 'always' role skipped silently, a seat dispatched after the first write, an
// invented lighter path on an assessment recomputed at the same sha.
test('C43: one vocabulary cell per role, no probe after the first write, one sanctioned INLINE lighter path', () =>
{
    assert.match(flat(read('stack/skills/capture-awareness/references/architecture-vocabulary-roles.md')), /An `always` role is never n\/a/);
    assert.match(flat(read('stack/skills/capture-awareness/references/architecture-report-fields.md')), /one cell per row of the roles table/);
    assert.match(flat(read('stack/skills/capture-awareness/references/architecture.md')), /no seat dispatch and no source read either/);
    const caq = flat(read('stack/skills/capture-quality/references/architecture-quality.md'));
    assert.match(caq, /when the state script \(the unit's line\) reports `architecture-quality: current` and carries no `answers full`, VERIFY \+ REWRITE/);
    assert.match(caq, /a run whose HEAD moved - the loop's reconcile after shipped fixes included - runs in full/);
});

// C44 (5e550094, 5e550010): a key added after the browser server started, setup scripts DISCOVER skipped, a
// hand-check that met its data blockers one browser call at a time. Audit 2026-10-30 HK-20 retired the browser key route
// (no server receives the store since 2.10.1), so the reconnect line gave way to the sign-in ask.
test('C44: the run book names the reconnect, the setup scripts and each flow\'s data', () =>
{
    const book = flat(read('stack/skills/capture-awareness/references/project.md'));
    assert.match(book, /a browser login asks the user to sign in, never types a stored value or its key name into a form/);
    assert.match(book, /the setup, start and run scripts and task-runner files/);
    assert.match(book, /; needs: <the account, record or setting holding the data it reads - or 'any'>/);
});

// C46: the per-item skill and rule gaps.
test('C46: the per-item gaps', () =>
{
    assert.match(flat(read('stack/skills/habits-create-ticket/SKILL.md')), /named an existing empty or placeholder ticket and asked to put the content in it: that request is the confirmation/);
    assert.match(flat(read('stack/skills/habits-plan-writing/SKILL.md')), /a card ticked `DONE` collapses to its title, its status line, its `estimate:` line and one evidence pointer/i);   // PF1: the flat section
    const rc = read('stack/skills/habits-root-cause/SKILL.md');
    assert.match(rc, /^description: ".*build or auth error.*"$/m);
    assert.match(flat(rc), /Each option names the measured quantity it changes/);
    assert.match(flat(read('stack/skills/ilspy-decompile/SKILL.md')), /its answer good for THIS session only/);
    // 2026-10-21: the git seed keeps only its crucial lines; the scope ask's order lives in the checkpoint's ask step.
    assert.match(flat(read('stack/skills/habits-commit-checkpoint/SKILL.md')), /anything still owed \(a gate not run, a review skipped\), then put ONE AskUserQuestion - after steps 1-4, since an answer given before the review ran is void once a file the commit takes in changed after it/);
    const sec = flat(read('stack/rules/alfred-security.md'));
    assert.match(sec, /A check a server enforces .* is never patched around client-side/);
    // audit 2026-10-30 RU-13 moved this pin: the line's pointer carries the guard path (the denial and the start line name it)
    assert.match(sec, /the guard's denial and the session's `Sensitive data:` line name the commands - run the guard they name, never a `\.claude\/hooks\/` copy/);
    assert.match(flat(read('stack/rules/alfred-quality-gates.md')), /text inside quote marks is copied from the retrieved result, never paraphrased/);
});

// The size fix of the serial-seats change cut four meanings out of task-solve to stay under its cap, each is back.
test('task-solve keeps its four meanings under the cap: the folder wins, a skill loads again each cycle, no blind retry, the blocker ask\'s cost', () =>
{
    const solve = flat(body('stack/skills/task-solve/SKILL.md'));
    assert.ok(solve.includes('only the script writes. On any conflict, the folder wins.'));
    assert.ok(solve.includes('again on every new cycle, even when an earlier cycle loaded it'));
    assert.ok(solve.includes("never 'retry the same command' or 'you run it'"));
    assert.ok(solve.includes('finishes it here - the task cannot close without it.'));
    // c784b39d's trims cut two more meanings, each is back.
    assert.ok(solve.includes("always, a new request included (the seats' notes, by name)."));
    assert.ok(solve.includes('dispatch is explicit-only house-wide.'));
    // the size trims cut three more meanings, each is back.
    assert.ok(solve.includes('free text comes through the built-in Other.'));
    assert.ok(solve.includes("when the reviewer-fit rule picks it for the whole diff."));
});

// The always-on budget the clauses above are charged to (lint 33 holds the cap; this holds the track's own share).
test('the clauses stay inside the always-on budget, and task-solve inside its re-attach cap', () =>
{
    const s = alwaysOnSurface({ rulesDir: path.join(ROOT, 'stack', 'rules'), agentsDir: path.join(ROOT, 'stack', 'agents'), skillsDir: path.join(ROOT, 'stack', 'skills') });
    assert.ok(s.total < 80000, `${s.total}`);
    assert.ok(body('stack/skills/task-solve/SKILL.md').length < 17700, 'task-solve stays under its re-attach cap (I29: 17,700)');
});

// C07 (5e550094): a stop 22 minutes into a cycle, at 275k on a 1M window, printed a resume block, and the model's
// answer to 'why at 280k?' claimed the cycle spanned hours. The offer is put only past one of the three conditions or
// on the user's word, and the clock is the hook's. Room came from step 5's mechanics, moved beside the reviewer fit.
test('C07: task-solve puts the fresh-session option and resume block only past a condition or on the user\'s ask', () =>
{
    const solve = flat(body('stack/skills/task-solve/SKILL.md'));
    assert.match(solve, /Below all three \(a new cycle's first ask and the compaction stop aside\), no ask carries it and no resume block prints unless the user asks; hours and gaps are the hook's clock, never your guess/);
    assert.match(solve, /INVOKE the reviewer chosen at the step-4 stop, and re-review each punch-list fix, by the step mechanics' conformance rules\./);
    assert.doesNotMatch(solve, /a punch-list fix is unreviewed code/, 'the step-5 mechanics have one home');
    const mech = flat(read('stack/skills/task-solve/references/step-mechanics.md'));
    assert.match(mech, /## Conformance - step 5 The reviewer the step-4 stop chose RUNS: a Skill tool call on `task-verify-code`, or an Agent dispatch of the seat/);
    assert.match(mech, /a punch-list fix is unreviewed code/);
    assert.match(mech, /- Conformance - step 5 /, 'listed in the contents');
    // the room this kept under the re-attach cap (17,700) went to the fresh-session shared line (spec 2026-10-28 section 5)
    assert.ok(body('stack/skills/task-solve/SKILL.md').length < 17700, `task-solve stays under its cap: ${body('stack/skills/task-solve/SKILL.md').length}`);
});
