// The usage audit of 2026-10-10 (48 sessions, collection since 2.2.0) - the flow and habit skills' half (apply seat
// T4). Each block names its cluster and the finding ids it holds (`<session8>#<n>`), so a later edit that brings the
// defect back goes red here. The enforcing halves (hooks, the analyzer) are pinned by their own tests.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { askBlocks } from '../scripts/ask-blocks.mts';

const require = createRequire(import.meta.url);

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = (s: unknown): string => String(s).replace(/\s+/g, ' ');
const skill = (name: string): string => flat(read(`stack/skills/${name}/SKILL.md`));
// Every `ask` block of a text, as { question, options: [label] }.
const asks = (text: unknown): { question: string; options: string[] }[] => askBlocks(String(text)).map((b) => ({ question: b.question, options: b.options.map((o) => o.label) }));

// ---- C19: the plan gate holds scope ------------------------------------------------------------------------------
test('C19 5e550042#1: an item outside Asked passes only on a user ask or a whole read of the cited reference', () => {
    const t = skill('task-verify-plan');
    assert.match(t, /An item outside `Asked:`/);
    assert.match(t, /read the cited reference WHOLE - the full function, list or component, never the cited range/);
    assert.match(t, /under AUTO it is dropped and listed in the stop's `Result:` line, never kept on the plan's own justification/);
});

test('C19 5e550102#1 5e550025#1: a cited spec row or card is scope - every clause and Verify bullet maps to a test', () => {
    const t = skill('task-verify-plan');
    assert.match(t, /A cited source is scope too/);
    assert.match(t, /every Verify or Done-when bullet of a cited card maps to a task and its `test:` clause; an unmapped clause is a MAJOR finding/);
    assert.match(flat(read('stack/skills/task-design/references/design-rules.md')), /every clause of a cited row and every Verify or Done-when bullet of a cited card maps to a task's `test:`/);
    assert.match(skill('habits-clarify'), /hold the user's words against EVERY clause of it \(the defect it describes and the fix it names\)/);
    assert.match(skill('task-solve'), /each Verify or Done-when bullet of a card the ask cited, demonstrated by a run this session/);
});

test('C19 5e550137#1: an unasked user-visible behaviour change is its own ask, recorded on the ledger line', () => {
    assert.match(skill('task-design'), /One call is never the design's: a change to a behaviour the user can see that the `Asked:` line does not name/);
    assert.match(skill('task-design'), /`asked: <the answer>`; under AUTO the behaviour stays as it was/);
    assert.match(skill('task-verify-plan'), /passes only with the user's answer on the entry \(`asked: <the answer>`\); without it, a MAJOR `judgment` finding/);
    assert.match(skill('habits-plan-writing'), /- asked: <the user's answer>/);
});

test('C19 5e550102#6 5e550023#2: a docs.js where listing is not a read, and the merged ask quotes the block', () => {
    assert.match(skill('task-verify-plan'), /A `docs\.js where` listing is a pointer, not a read/);
    assert.match(skill('task-design'), /A `docs\.js where` call only lists sections: read the ones it names/);
    const solve = read('stack/skills/task-solve/SKILL.md');
    assert.match(flat(solve), /the audit's eight-field block printed as recorded through `gate` - never the bare verdict/);
    const merged = asks(solve).find((a) => /^Full spec/.test(a.question));
    assert.ok(merged, 'the merged-path ask exists');
    assert.match(merged.question, /<the Passes: line>/, 'the merged ask carries the Passes record, not only the verdict');
});

test('C19 5e550139#2 5e550035#2 5e550070#6: the plan stamp is the whole eight-field block, with one fixes-applied form', () => {
    const t = skill('task-verify-plan');
    assert.match(t, /hand the whole eight-field block above to `node \.claude\/hooks\/plan-status\.js gate --plan <the plan folder>` on stdin, as printed, never the `Gated:` line alone/);
    assert.doesNotMatch(t, /stamp the verdict into it - one line/);
    assert.match(t, /Gated: passed \| passed - <N> fixes applied \| <N> gaps listed - <date>/);
    assert.match(skill('habits-plan-writing'), /\| the plan review's eight-field block \| `gate` - the block on stdin, as printed \|/);   // PF1: recorded through the script
    assert.match(skill('task-solve'), /`passed - <N> fixes applied` for the non-judgment fixes it landed in this step, each named in the stop's `Result:` line/);
});

test('C19 5e550039#3 5e550137#5: the gate inherits the design mode, and a clean pass folds its stop into the approval ask', () => {
    const t = skill('task-solve');
    assert.match(t, /run `task-verify-plan` over the plan in the mode step 1 ran - no mode ask/);
    assert.match(t, /except on a pass with no open item, where step 3's approval ask is this stop too/);
});

test('C19 5e550008#10 + C30 5e550024#2: the audit holds the named skills to the cards\' files and the final gate to the affected set', () => {
    const t = skill('task-verify-plan');
    assert.match(t, /Hold the skills the line names against the files the cards touch/);
    assert.match(t, /a hand-picked project list is a MAJOR finding/);
});

// ---- C20: the solve flow's close and cycle contract ----------------------------------------------------------------
const solveText = () => read('stack/skills/task-solve/SKILL.md');
const mech = () => flat(read('stack/skills/task-solve/references/step-mechanics.md'));

test('C20 5e550139#5 5e550140#7 5e550008#8: a sibling hand-off is printed as one paste-ready block beside the card', () => {
    // 2.8.0: the block's one shape lives in the docs-root rule (Open in: <root, absolute>, then the card's absolute path);
    // the sites that print it point there.
    assert.match(flat(read('stack/rules/alfred-docs-root.md')), /prints ONE fenced block: `Open in: <its root, absolute>`, then `Task card: <this card's absolute path> - section '<heading>'`/);
    assert.match(mech(), /prints it beside the card as the docs-root rule's hand-off block, ready to paste into the sibling's session/);
    assert.match(flat(read('stack/skills/capture-awareness/references/related-projects.md')), /the report prints it too, as the docs-root rule's hand-off block: its absolute card path lets that session read the whole card/);
    assert.match(mech(), /printed as a paste-ready block, by the sibling hand-off rules above/);
});

test('C20 5e550070#4: the related-projects doc says where a card addressed to this repo sits', () => {
    assert.match(flat(read('stack/skills/capture-awareness/references/related-projects.md')), /A task card addressed to THIS repo is written in the SIBLING's tree, under its own docs root's `work\/cross-project-tasks\/<this repo>\.md` \(a sibling not yet on 2\.8\.0: `cross-project-tasks\/` at its root\) - search both before calling a named card absent/);
});

test('C20 close receipts (5e550038#8 5e550116#2 5e550033#6 5e550139#3 5e550008#9 5e550047#5 5e550048#4 5e550043#3): they ride the Result field', () => {
    const t = skill('task-solve');
    assert.match(t, /The close stop's `Result:` line carries the receipts - `Completed <date>, notes purged: <names\|none>`/);
    assert.doesNotMatch(t, /print one line with it - `Completed - the next scope starts a NEW plan file, not this one`/);
    assert.match(t, /it rides the first stop's `Result:`, `Spec:` beside it/);
    assert.match(t, /this stop's `Result:` line carries `mechanics: read` as the receipt/);
});

test('C20 5e550048#2: the step-4 stop opens on the gate\'s own verdict line, never a fixed "The build is green"', () => {
    const review = asks(solveText()).find((a) => a.options.some((o) => /^task-verify-code in-session/.test(o)));
    assert.ok(review, 'the reviewer ask exists');
    assert.match(review.question, /^<The gate's verdict line, quoted>\./);
    assert.doesNotMatch(solveText(), /The build is green\. Review it/);
    assert.match(skill('task-solve'), /a red the run root-caused outside the diff is quoted red, its cause named, never called green/);
});

test('C20 5e550048#3 + C09 5e550140#5: the close puts the diff and the next scope in two questions, the next one leading with this chat (spec 2026-10-28 section 5)', () => {
    const all = asks(solveText());
    const diff = all.find((a) => a.options.includes('Commit now (Recommended)'));
    assert.deepStrictEqual(diff?.options, ['Commit now (Recommended)', 'Hold - review the diff first'], 'no third fork beside the diff');
    const next = all.find((a) => /^Next: /.test(a.question));
    assert.ok(next, 'the next-scope question is its own template');
    assert.match(next.question, /It opens a NEW cycle in a NEW plan folder\./);
    assert.deepStrictEqual(next.options, ['Start it here (Recommended)', 'Leave it for later', 'Start it in a fresh session']);
    assert.match(skill('task-solve'), /A deferred item or follow-up is a SECOND question in the same AskUserQuestion call/);
});

test('C20 5e550141#8 5e550064#8 5e550142#6 5e550041#4: the resume block ends the turn after the pick, names where it runs, and a paste into a full chat is sent back', () => {
    const t = skill('task-solve');
    // the user's ruling, 2026-10-15: 'paste the resume block above' was printed with no block on screen
    assert.match(t, /HONOR the answer: when the user picks it, the turn ENDS with this block, after the answer - no new work in this chat\. The fence holds the command alone: `cursor` put the step in the resume note\./);
    assert.match(t, /then paste and send: ```text \/task-solve <the plan folder> ``` Next: <its first move> -> <the steps left>\./);
    assert.match(t, /A resume paste that lands in a chat still holding the earlier cycle's conversation \(no `\/clear` between\) is answered with one line - `\/clear first, then paste it again`/);
});

test('C20 5e550045#4 5e550065#5 5e550139#3: the plan\'s Resume line is the one cursor, no cycle note to keep fresh', () => {
    const t = skill('task-solve');
    assert.match(t, /the resume note - the one cursor \(step, modes, next task\)\. Each stop runs `cursor` before its ask\./);
    assert.doesNotMatch(t, /`write_memory` named `<feature>\/cycle`/);
    assert.match(skill('habits-plan-writing'), /\| every stop, and any mid-task state \| `cursor` - `note:` the step and the modes \|/);   // PF1: the cursor is the script's
});

test('C20 5e550053#6: the small row names its reviewer and its done gate', () => {
    assert.match(solveText(), /\| small \| [^\n]*\| plan inline -> build -> `task-verify-code` inline, no ask -> `habits-done-gate` -> close\. One stop, the close \|/);
});

test('C20 5e550024#5 5e550040#4 5e550042#6: new scope after Completed is a new plan file or an ungated: line, never appended', () => {
    assert.match(mech(), /New scope arriving in-chat after `Completed:` is a NEW cycle in a NEW plan folder \(a completed plan takes no further write - it is a record, never appended to\) - re-enter step 1, or state in one `ungated: <why>` line/);
});

test('C20 5e550024#5: the task-solve body tells every size to read the new-scope rule before acting on it', () => {
    assert.match(skill('task-solve'), /New scope after `Completed:`: read `references\/step-mechanics\.md`, 'New scope after Completed', before you act on it\./);
});

test('C20 5e550067#5: a reply for another session is drafted after the commit / publish answer', () => {
    assert.match(mech(), /A reply drafted for another session waits for the commit \/ publish answer, so every id it quotes is final/);
});

// ---- C09: the stops the build and AUTO owe ---------------------------------------------------------------------------
test('C09 5e550060#1: a mid-build compaction is a build-time stop with its own ask', () => {
    const compacted = asks(solveText()).find((a) => /^Context compacted during task <N>/.test(a.question));
    assert.ok(compacted, 'the compaction stop is a template');
    assert.deepStrictEqual(compacted.options, ['Continue the build here (Recommended)', 'Resume in a fresh session']);
    assert.match(skill('task-solve'), /The harness compacting the context mid-build is a stop too \(under AUTO, one line, then continue\)/);
});

test('C09 5e550037#3 5e550037#5: AUTO starts after one fresh-session ask, and its close lists the deviations', () => {
    const t = skill('task-solve');
    assert.match(t, /A session past the trigger, or one that already closed a cycle, first puts ONE ask - 'Start AUTO here \(Recommended\)', then the fresh-session resume - and AUTO starts after its answer\./);
    assert.match(t, /`Deviations: <each Decisions entry that departs from the Asked: words, one apiece \| none>`/);
});

// ---- C26 / C21 / C17 / C30 / C03 halves that live in the solve flow ------------------------------------------------
test('C26 5e550063#6: a multi-select question marks one option or asks each item alone', () => {
    assert.match(skill('task-solve'), /A multi-select question marks one option too - or asks each judgment item as its own yes\/no question; every option marked reads as a blanket approval/);
});

test('C21 5e550037#8 5e550047#3 + C03 5e550047#4: agents-mode seats dispatch with no isolation, no model override, and the card\'s docs anchors', () => {
    const m = mech();
    assert.match(m, /\*\*No isolation\.\*\* Dispatch into the shared tree, never a separate worktree/);
    assert.match(m, /\*\*No `model:` override\.\*\* The seat's frontmatter pin is its model/);
    assert.match(m, /sets the ORDER of the dispatches, never the seat type or its model/);
    assert.match(m, /\*\*The card's docs anchors ride the brief\*\*/);
    assert.match(skill('task-solve'), /the approval stamp first, the contract version and the card's docs anchors in every brief, no isolation, no `model:` override/);
});

test('C21 5e550118#2 5e550039#16: task-design offers a read fan-out at its mode ask and names its seats\' model', () => {
    const t = read('stack/skills/task-design/references/design-mode.md');   // SKF-10: the mode ask is a chat-only reference
    assert.match(t, /'Research fan-out: <N> read-only seats, design here'/);
    assert.match(t, /on the model the dispatch names \(Sonnet for search and classification - a seat type with no pin runs on the session's model\)/);
    assert.match(t, /nothing is dispatched that the answer did not pick/);
});

test('C17 5e550037#1 + C30 5e550023#5: the conformance stamp names the pass that cleared the fix delta, and the stop carries the review fields', () => {
    assert.match(skill('task-solve'), /the verdict with `conformance`, `verdict:` and `reviewer: <reviewer>, <the pass that cleared the last fix delta>`\. The stop's `Result:` carries the review's named fields as it emitted them/);
});

// ---- C18 (BLOCKER): the checkpoint checks the format of what the commit takes in, and publish reads CI ------------
const checkpoint = () => read('stack/skills/habits-commit-checkpoint/SKILL.md');

test('C18 5e550140#1 (skill half): the format CHECK runs over every staged path and its verdict is the receipt\'s format: line', () => {
    const t = flat(checkpoint());
    assert.match(t, /The formatter half is never skipped, and it must be FRESH/, 'the skill-comply quote stays');
    assert.match(t, /run the project's own format CHECK - the command CI runs \(a `format:check` script, the CI workflow's format step\), else the formatter's check mode - over EVERY staged path, inherited files included/);
    // The pinned cross-track contract: T3's guard refuses a COMMIT receipt with no format: line or one without `clean`.
    const block = (checkpoint().match(/```\nVERIFIED <what was reviewed, one phrase>\n([\s\S]*?)```/) || [])[1] || '';
    assert.match(block, /^format: <the format CHECK command run> - clean over <N> staged files$/m);
    assert.match(t, /`format: none configured - clean over <N> staged files, nothing to check`/);
    assert.match(t, /The checkpoint ends by writing its receipt: `<data root>\/state\/approvals\/COMMIT-GATE`, five lines/, 'the skill-comply quote stays');
    assert.match(flat(read('stack/skills/task-verify-code/references/commit-gate-receipt.md')), /`format: <the format CHECK command run> - clean over <N> staged files`/);
});

test('C18 5e550036#1 5e550140#2: publish arms one background CI watch on the pushed sha and the close carries its verdict', () => {
    const t = flat(checkpoint());
    assert.match(t, /\*\*Watch CI once\*\* - a pipeline watch, through whichever tool the session's `Forge:` line names/);
    // the concept first, one example per common transport, and a bounded poll where no blocking watch exists
    assert.match(t, /a blocking watch as a background task when the tool has one - GitHub .*`gh run watch <id> --exit-status`; GitLab `glab ci status --live`; an MCP pipeline-wait tool - else the status read every 60s in a background loop capped at 30 minutes, one line per poll\. Never a foreground sleep loop\./);
    assert.match(t, /`CI: pending - watching <run or pipeline id>` when the turn ends first/);
    assert.match(t, /A red the receipt's `live-probe:` records on a check CI also runs is named in the question/);
});

test('C18 5e550006#4: typed words for THIS publish skip the publish ask', () => {
    assert.match(flat(checkpoint()), /Words the user already typed for THIS publish skip the ask - they are the `authorized:` line/);
});

test('C18 5e550061#6 5e550038#7: the security half stays inline in an explicit-only flow, and covers the spec: set by count', () => {
    const t = flat(checkpoint());
    assert.match(t, /Inside a flow whose dispatch is explicit-only \(the solve flows\) it runs inline unless the stop that led here offered the seat and the user picked it/);
    assert.match(t, /The review's file list is the set `spec:` counts - hold the two against each other before the verdict - and the `security:` line ends `- over <N> files`, that count/);
});

test('C18 batch receipts (the pinned T3 contract): one receipt covers a reviewed batch while every later commit stays inside its review', () => {
    // ab-G round 2, group K, SKC2-05a: the rule moved to the reference, and SKILL.md points at it behind a conditional
    assert.match(flat(read('stack/skills/habits-commit-checkpoint/references/evidence.md')), /One receipt covers a reviewed batch: a later commit passes on it while its `head:` is an ancestor of HEAD and every commit since touches only files its review covered/);
    assert.match(flat(checkpoint()), /how one receipt covers a reviewed batch, is `references\/evidence\.md` `## What counts as a review`/);
});

test('C18 / C30: the measured stories sit in the evidence appendix, not the run-time body', () => {
    const e = flat(read('stack/skills/habits-commit-checkpoint/references/evidence.md'));
    for (const s of [/29\.5 h/, /answered in 6 s/, /\$1\.14/, /covered 4 files/, /five runs/]) assert.match(e, s);
});

// ---- C30 (receipt half) + C08: review fields reach the receipt, and the gates run the format check -----------------
test('C30 5e550006#5 5e550044#8: the commit receipt carries the review\'s Findings field', () => {
    const block = (checkpoint().match(/```\nVERIFIED <what was reviewed, one phrase>\n([\s\S]*?)```/) || [])[1] || '';
    assert.match(block, /^findings: <the review's Findings field, copied - a count by severity, or none>$/m);
    assert.match(flat(read('stack/skills/task-verify-code/references/commit-gate-receipt.md')), /`findings: <this review's Findings field, copied>`/);
});

// ---- C21 (strategy half) / C30 (build half) / C27 / C22 / C02 / C24 / C16 / C20 size floor ------------------------
test('C21 5e550036#10 5e550039#16 5e550037#8 5e550006#6: a pinless seat type gets a named model, worktrees need committed contracts', () => {
    const t = skill('habits-execution-strategy');
    assert.match(t, /\*\*A seat type with no pin\*\* \(a general-purpose or explore subagent\) runs on the session's model unless the dispatch names one/);
    assert.match(t, /Name its model in the verdict: the lighter one for read-only search, inventory and classification/);
    assert.match(t, /only when every contract they build on is COMMITTED: a worktree branches from HEAD/);
    assert.match(t, /This skill loaded and no `Execution:` line after it/);
});

test('C30 5e550024#2 5e550141#6 5e550101#5: the build gates run the Build set and the affected suite, and the task gate carries its rule', () => {
    const t = skill('task-implement');
    assert.match(t, /the plan header's `Build:` command set where it has one, scoped to the touched projects and never a subset of it/);
    assert.match(t, /run the full suite once - the workspace's affected set \(`nx affected -t test lint build` in an Nx workspace\), else every touched project plus the projects that depend on it, never a hand-picked list - quoting the command in the report and in any verifier brief/);
    assert.doesNotMatch(t, /loaded before the first task closes/);
    assert.match(t, /the per-task completion gate is `habits-done-gate`'s rule, carried here so no load stands between it and the tick/);
    assert.match(read('stack/skills/habits-plan-writing/SKILL.md'), /^Build: <the gate commands as the project runs them/m);
});

test('C27 5e550063#5: the usage report quotes the measured cold floor, never a fixed ~20k', () => {
    const t = skill('capture-usage-report');
    assert.doesNotMatch(t, /produces from ~20k\./);
    assert.match(t, /quote the floor the stop hook measured for this install, or say it is unmeasured, never a fixed figure/);
});

test('C22 5e550043#6 5e550041#6 5e550101#6 (skill half): a spec touch loads angular-testing in the same action', () => {
    assert.match(skill('angular-conventions'), /\*\*Writing, changing or reviewing a `\*\.spec\.ts` file: call the Skill tool for `angular-testing` in the same action, or state it is already loaded this session\*\*/);
});

test('C02 5e550141#5: the nx skill fires on running targets and says how to filter their output', () => {
    const d = (read('stack/skills/nx/SKILL.md').match(/^description:\s*"(.*)"\s*$/m) || [])[1] ?? '';
    assert.match(d, /running nx test\/lint\/build/);
    assert.ok(d.length <= 160, `${d.length} chars`);
    assert.match(skill('nx'), /strip the codes first \(`sed 's\/\\x1b\\\[\[0-9;\]\*m\/\/g'`\) and grep with `-a`/);
});

test('C24 5e550068#4 5e550068#5 5e550034#3 5e550034#4 + C16 5e550068#2: the AGENTS.md improve ask is a marked template, verified fixes join it', () => {
    const text = read('stack/skills/habits-adjust-agents-md/SKILL.md');
    const t = flat(text);
    const ask = asks(text).find((a) => !/^Write <file> from the outline/.test(a.question));
    assert.ok(ask, 'step 5.4 is an ask template');
    assert.strictEqual(ask.options[0], 'Apply the additions and verified fixes (Recommended)');
    assert.match(t, /\*\*a verified fix\*\* - a stale path whose new target this run confirmed on disk/);
    // 5e550068#1, superseded 2026-10-21 (the user's ruling): the rules load themselves, so the check no longer holds a
    // Rules list to .claude/rules/ - it names an older seed's list (`stack-rules`), and its removal is a verified fix.
    assert.match(t, /A `stack-rules` row is the rules list an older template seeded - step 3 drafts its removal/);
    assert.match(t, /or the section a `stack-rules` row names: its lines that name the stack's rules or repeat the template's rules text go/);
    // 5e550034#2: a row the user keeps for good is silenced by the check's own marker, written on their word.
    assert.match(t, /end it with `<!-- agents-md-check: keep -->` - the check then raises no row on it/);
    assert.match(t, /Every `\.env\*` file, `\.env\.example` included, sits behind the install's secret-file read deny/);
    assert.doesNotMatch(t, /env var NAMES a test reads \(`\.env\.example`/);
    assert.match(t, /Before the write, `git ls-files <file>`: an untracked target \(git-ignored, or never added\) has no diff to review and no history to restore/);
    const { ASK_FLOW_TEMPLATES } = require('../scripts/lint-skills.mts') as typeof import('../scripts/lint-skills.mts');
    assert.strictEqual(ASK_FLOW_TEMPLATES['habits-adjust-agents-md'], 3, 'pinned, so the ask, its check-rows-only twin and the create-mode write ask (SKC14) cannot drop back to prose');
});

test('C16 5e550106#5 (skill half): a red over a run that never compiled is a sign the cycle was skipped', () => {
    assert.match(skill('habits-test-first'), /A 'red' claimed over a run that never compiled or ran - 'Test suite failed to run', a compiler error, zero tests executed/);
});

test('C20 5e550032#4: the Size line never goes below the full-spec check\'s size floor', () => {
    assert.match(skill('task-solve'), /never below the `size floor:` the full-spec check prints \(run it first, on every size\)/);
    assert.match(flat(read('stack/skills/task-solve/references/full-spec.md')), /its `size floor:` line is the lowest size the `Size:` line may state/);
});

test('C08 5e550048#5: the done gate and the in-chat review run the project\'s format check', () => {
    assert.match(skill('habits-done-gate'), /plus the project's format check where it has one \(a `format:check` script, the CI workflow's format step\)/);
    assert.match(skill('habits-done-gate'), /build \+ relevant tests run after the last edit, output quoted/, 'the skill-comply quote stays');
    assert.match(skill('task-verify-code'), /Rerun `build`, the suite and the project's format check \(where it has one - the step CI runs\)/);
});

test('C08 C09 5e550040#3 5e550025#2 5e550025#6 5e550140#6 5e550019#6 (skill half): AUTO logs the fresh-session offer, stops keep their fields, the numbers are this stop\'s', () => {
    const mech = flat(read('stack/skills/task-solve/references/step-mechanics.md'));
    assert.match(mech, /the fresh-session offer and the post-compaction hold are logged, not asked/);
    assert.match(mech, /fresh-session option is never taken, since nobody is there to paste the resume block/);
    assert.match(mech, /Every stop still prints its `Result:` \/ `Progress:` \/ `Leftovers:` lines, and the close its receipts/);
    assert.match(mech, /a figure injected at an earlier stop is stale/);
    // U16 (usage audit 2026-11-03): the idle wait follows the prompt cache's life unless an hour count is set
    assert.match(mech, /An idle gap is the clock route's `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS` \(default `cache`: the prompt cache's own life - 5 min or 1 h, else 1 h; an explicit hour count overrides\)/);
    assert.doesNotMatch(mech, /\(default 2\)/, 'the 2h seed is gone');
    const t = flat(skill('task-solve'));
    assert.match(t, /or resumes after an idle gap past the cache, the fresh-session resume IS one of the next ask's options/);
    assert.match(t, /quote THIS stop's, or say they are unmeasured/);
    assert.match(t, /`references\/step-mechanics\.md` holds the rest/, 'the AUTO paragraph points at the mechanics');
});

// ---- the cache-aware fresh-session verdict (spec 2026-10-28 section 5): the in-session option leads every fresh-session ask
const FRESH_FLOWS = ['task-solve', 'issue-diagnoser', 'task-solve-cross', 'loop-code-quality', 'loop-architecture-quality', 'loop-test-coverage-quality'];
const SHARED_FRESH = "mark the fresh option only when a hook's fresh-session text in this session says a fresh session pays back, and then it goes first, the in-session option after it unmarked; on Claude Code the stop-contract hook drops it where one does not, and when that leaves one option it refuses the ask - then take the option it names";
const HANDOFF_LABEL = /^(?:Resume|Start|Continue|Build)\b.*\b(?:fresh|new) (?:session|chat)\b/;
test('fresh-session cache 2026-10-28: each flow skill carries the shared line, and its fresh-session asks lead with this chat', () => {
    const raw = (n: string): string => read(`stack/skills/${n}/SKILL.md`);
    // task-solve-cross keeps it in the reference it reads before its first stop, its SKILL.md being at its 18,000 cap
    const home = (n: string): string => (n === 'task-solve-cross' ? flat(read('stack/skills/task-solve-cross/references/execution-modes.md')) : skill(n));
    assert.match(skill('task-solve-cross'), /`references\/execution-modes\.md` says when it takes the mark/);
    for (const n of FRESH_FLOWS) {
        assert.ok(home(n).toLowerCase().includes(SHARED_FRESH.toLowerCase()), `${n}: the shared line, verbatim`);
        for (const a of asks(raw(n))) for (const l of a.options)
            if (/fresh session|new session/i.test(l)) assert.match(l, HANDOFF_LABEL, `${n}: '${l}' opens on Resume, Start, Continue or Build`);
    }
    for (const n of ['loop-code-quality', 'loop-architecture-quality', 'loop-test-coverage-quality']) {
        const round = asks(raw(n)).find((a) => /^Round <N>: LOOP/.test(a.question));
        assert.deepStrictEqual(round?.options, ['Continue here (Recommended)', 'Resume in a fresh session'], `${n}: the round ask`);
        assert.match(skill(n), /when the hook refuses the ask because a fresh session does not pay back, start the next round here/, `${n}: the refused round`);
    }
    const diag = asks(raw('issue-diagnoser'));
    assert.deepStrictEqual(diag.find((a) => /^<The report is written/.test(a.question))?.options, ['Stop here (Recommended)', 'Resume from <findings path> in a fresh session']);
    assert.deepStrictEqual(diag.find((a) => /^The fix is planned in/.test(a.question))?.options,
        ['Build it here: /task-solve <findings path> (Recommended)', 'Build it in a fresh session: /task-solve <findings path>', 'Stop here']);
    assert.doesNotMatch(skill('issue-diagnoser'), /or spans hours|Recommend it once the chat has run for hours|the fresh-session option takes the mark/);
    assert.doesNotMatch(skill('task-solve'), /recommends the fresh-session hand-off/);
    assert.doesNotMatch(skill('task-solve-cross'), /TAKES the recommended slot|recommend resuming the next phase/);
    assert.match(flat(read('stack/skills/loop-code-quality/references/stage-close.md')), /continue here \(recommended\) vs continue in a fresh session from the loops folder/);
    // the evidence notes behind those rules lose their unconditional recommend
    assert.match(flat(read('stack/skills/task-solve/references/evidence.md')), /offers the fresh-session hand-off when a hook's fresh-session text says it pays back, priced with the cache warm/);
    assert.match(flat(read('stack/skills/task-solve-cross/references/evidence.md')), /offer resuming the next phase in a fresh session; the hook prices it with the cache warm/);
    assert.match(flat(read('stack/skills/issue-diagnoser/references/evidence.md')), /offer the fresh session \(step 4\)/);
});
