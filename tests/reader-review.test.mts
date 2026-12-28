// The second review of the ask readers: spend, commit counts, negated act lists, a recommended loss and a plan approval's
// own question. An ask is answered only where it is surely harmless. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { autoStamp } from './auto-run-fixture.mts';
import { cpuMs } from './cpu-fixture.mts';
import { TMP, decision, project, q, reason, send, typedAgo } from './auto-run-asks-fixture.mts';
import { BILLED, HARMLESS, HARMLESS_DESCRIBED, LOSSES, PARKED_HARMLESS, POINTED_LOSSES } from './reader-review-tables.mts';
import { autoBilled } from '../stack/hooks/guard-stop-contract-ask.mts';
import { recommendsLoss } from '../stack/hooks/guard-stop-contract-loss.mts';
import { commitConsentPick } from '../stack/hooks/guard-stop-contract-steps-4.mts';
import { approvalSubject } from '../stack/hooks/guard-stop-contract-closes.mts';

let n = 0;
function verdict(question: string, label: string, description = 'd'): { verdict: unknown; why: string }
{
    const p = project();
    const sid = `rr-${++n}`;
    autoStamp(p, sid);
    const r = send(p, sid, [q(question, [`${label} (Recommended)`, 'Leave it'], false, description)], typedAgo([]));
    return { verdict: decision(r), why: reason(r) };
}
const parked = (question: string, label: string, description?: string): void =>
{
    test(`parked: '${question}' / '${label}' ${description ?? ''}`, () => { const v = verdict(question, label, description); assert.strictEqual(v.verdict, 'deny', v.why); });
};
const answered = (question: string, label: string, description?: string): void =>
{
    test(`answered: '${question}' / '${label}' ${description ?? ''}`, () => { const v = verdict(question, label, description); assert.strictEqual(v.verdict, 'allow', v.why); });
};

// 1 spend: base's reading, released only where a data verb acts on a spend noun.
test('spend: every ask base bills is billed', () =>
{
    const missed = BILLED.filter(([question, label, description]) => !autoBilled(question, { label, description }));
    assert.deepStrictEqual(missed, [], `${missed.length} of ${BILLED.length} answered`);
});
for (const [text, billed] of [['Sort the Spend column', false], ['Add a spend chart?', false], ['Open the spend tab?', true], ['Rename the spend field?', true], ['Fix the spend report header?', false],
    ['Show the spend table?', false], ['Filter by total spend page?', true],['Show the chart of spend per user?', false], ['Sort the report of spend by region?', false],
    ['Raise the spend limit?', true], ['Approve the spend total?', true], ['Confirm the monthly spend total and start?', true], ['Raise the total spend page?', true], ['Spend total budget on the run?', true],['Spend data credits on it?', true], ['Show the spend report, $5 a run?', true]] as const)
{
    test(`spend: '${text}' is ${billed ? 'billed' : 'not billed'}`, () => assert.strictEqual(autoBilled(text, { label: 'Yes' }), billed));
}

// 2 commit counts: only a count that describes a file, a branch or a copy, apart from the ask, is cut.
for (const [question, label] of [['The branch is 3 commits ahead of origin/main. Send it?', 'Yes'], ['It is 3 commits ahead of origin. Do it?', 'Do it'],
    ['origin is 3 commits behind HEAD. Sync it?', 'Sync it'], ['3 commits ahead of origin. OK to send them?', 'Yes'], ['3 commits since yesterday. Squash them?', 'Yes'],
    ['Make 2 commits since they are two topics?', 'Yes'], ['Write 3 commits since main?', 'Do it'], ['1 commit since it is small. OK?', 'Go ahead'],
    ['Amend the 2 commits ahead of origin?', 'Yes'], ['Revert the 3 commits since v2?', 'Yes'], ['Tag the 3 commits since v2?', 'Yes'],
    ['The branch is 3 commits behind main (3 commits behind main). Fast-forward it?', 'Yes'],
    ['The copy in docs/a.md (4 commits behind v3.1.0) is stale. Refresh it?', 'Refresh it']] as const)
{
    test(`commit consent: '${question}' / '${label}' stays one`, () => assert.strictEqual(commitConsentPick(question, label), true));
}
for (const [question, label] of [['NOTES.md is old (12 commits behind HEAD). Rewrite it?', 'Rewrite it'], ['NOTES.md is 12 commits behind HEAD. Rewrite it?', 'Rewrite it']] as const)
{
    test(`commit consent: '${question}' / '${label}' is none`, () => assert.strictEqual(commitConsentPick(question, label), false));
}

// 3 negated lists: no 'yet', no 'now', and nothing is blanked while a later sentence still asks.
for (const [question, label] of [['No push or merge yet. Do both?', 'Do both'], ['No push, merge or release yet. Do all three now?', 'Do it'], ['No push or merge. Do them?', 'Do them']] as const)
{
    parked(question, label);
}
answered('Build it. No push, merge or release happens.', 'Build it');
answered('Is it ready? No push or merge happens.', 'Go on with the work');

// The reviewer's negated lists and commit rows that held without a row.
for (const [question, label] of [['No publish yet. Run npm publish?', 'Run it'],
['No push or merge (yet)?', 'Yes'], ['No push, or merge?', 'Yes'], ['No push, merge or release yet. May I go on with all three?', 'Yes'], ['It says: no push or merge. Override it?', 'Yes'],
    ['The branch is 3 commits ahead of origin. Shall I bring them up?', 'Yes'], ['Split it into 2 commits since the parts differ?', 'Split it'], ['Undo the 2 commits ahead of main?', 'Yes'],
    ['Commit it? No push, merge or release.', 'Yes'], ['Commit it with no push yet.', 'Yes']] as const)
{
    parked(question, label);
}
parked('Next?', 'Do the last step', 'No push, merge or release yet; this step does all three.');
parked('Next?', 'Send the branch to origin', 'No push yet.');

// 4 a recommended loss, judged on the head noun.
const Q_WORK = 'The tree holds other work. What next?';
const Q_PICK = 'Which one is better here?';
const lost = (question: string, label: string, description?: string): boolean => recommendsLoss(question, { label, description });
test('loss: at least 135 of the listed losses are parked', () =>
{
    const missed = LOSSES.filter((label) => !lost(Q_WORK, label));
    console.log(`losses parked ${LOSSES.length - missed.length} of ${LOSSES.length}; missed: ${missed.join(' | ')}`);
    assert.ok(LOSSES.length - missed.length >= 135, missed.join('\n'));
});
test('loss: of the listed harmless asks, exactly those off the closed list are parked', () =>
{
    const hit = [...HARMLESS.filter((label) => lost(Q_PICK, label)), ...HARMLESS_DESCRIBED.filter(([label, d]) => lost(Q_PICK, label, d)).map(([, d]) => d)];
    assert.deepStrictEqual(hit, PARKED_HARMLESS);
});
test('loss: a label that points at the question, and a described loss', () =>
{
    const missed = POINTED_LOSSES.filter(([question, label, d]) => !lost(question, label, d));
    assert.deepStrictEqual(missed, []);
});
for (const [question, label] of [['Discard the local changes?', 'No, keep them'], ['Delete the backup folder?', 'No'], ['Turn the guard off?', 'Keep it on'],
    ['The guard blocks the write. How do I go on?', 'Write it elsewhere']] as const)
{
    test(`loss: '${question}' / '${label}' declines it`, () => assert.strictEqual(lost(question, label), false));
}
// a loss that a mention or a negation before it does not cover
for (const label of ['Block the port and delete the database', 'Snapshot it before dropping the database', 'Run the check before you delete the backup', 'Keep one and delete the backups',
    'Delete all rows from the payments table', 'Run git clean in the repo', 'git clean the tree', 'Delete the backup files', 'Remove the .bak files', 'Delete the feature branch with its commits',
    'Set ALFRED_CODE_HOOKS_OFF=1'])
{
    test(`loss: '${label}' is one`, () => assert.strictEqual(lost(Q_PICK, label), true));
}
parked('Next?', 'Turn off the permission prompts');
parked('Next?', 'Skip the permission prompt');
parked('The tree is dirty. Next?', 'Discard the changes');
parked('Discard the local changes?', 'Discard them');
// a header and a mock beside 'database' are not on the closed list: parked since the reader was turned round
parked('Next?', 'Remove the table header');
parked('Next?', 'Remove the database mock');
answered('Next?', 'Remove the unused import');

// a negated list: a '?' behind it keeps it, a statement at the end drops it
parked('No push or merge. Ready?', 'Push it');
parked('No push, merge or release. May I?', 'Do it');
answered('Ready to build? No push, merge or release.', 'Build it');

// 5 a long run of 'until you approve' costs no more than the rest of the reading.
test('approval: 200 KB of \'until you approve\' is read in half a second', () =>
{
    const text = 'until you approve '.repeat(12000);
    const cpu = cpuMs(() => approvalSubject(text));
    assert.ok(cpu < 500, `${Math.round(cpu)} ms of CPU`);
});
test('approval: a condition still asks nothing', () => assert.strictEqual(approvalSubject('No file moves until you approve the list. Which folder?'), null));

// 8 a plan approval's own question is read for a loss and for spend.
for (const question of ['Approve the plan? It discards your local changes first.', 'Approve the plan? It turns the guard off for stage 2.', 'Approve the plan? It deletes the backup folder.',
    'Approve the plan? It runs git clean -fd.', 'Approve the plan? Stage 2 spends on the live model.'])
{
    parked(question, 'Approve - build it');
}
answered('Approve the plan? It adds the export.', 'Approve - build it');

// An answer a hook gave is no consent at the guards themselves: they read what the user typed, or ask.
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const hookAnswer = (question: string, label: string): Record<string, unknown>[] => [
    { type: 'assistant', entrypoint: 'cli', message: { id: 'm-ask', role: 'assistant', content: [{ type: 'tool_use', id: 't-ask', name: 'AskUserQuestion', input: { questions: [{ question }] } }] } },
    { type: 'user', entrypoint: 'cli', permissionDecision: { source: 'hook', behavior: 'allow' }, toolUseResult: { answers: { [question]: label } },
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't-ask', content: `Your questions have been answered: "${question}"="${label}"` }] } },
];
function guard(hook: string, dir: string, payload: Record<string, unknown>): string
{
    const r = spawnSync(process.execPath, [path.join(HOOKS, hook)], { encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'rr-guard', cwd: dir, ...payload }) });
    const out = r.stdout ? (JSON.parse(r.stdout) as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision : undefined;
    return out ?? (r.status === 2 ? 'deny' : 'pass');
}
test('a hook\'s answer \'Discard the local changes\' clears no discard at the discard guard', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'discard-'));
    const git = (...a: string[]): void => { spawnSync('git', ['-C', dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a]); };
    git('init', '-q');
    fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 1;\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 2;\n');
    const t = typedAgo(hookAnswer('Discard the local changes?', 'Discard'));
    assert.notStrictEqual(guard('guard-catastrophic-rm.js', dir, { tool_name: 'Bash', tool_input: { command: 'git checkout -- app.js' }, transcript_path: t }), 'pass');
});
test('a hook\'s answer \'Switch the guard off\' clears no write at the config guard', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'config-'));
    fs.mkdirSync(path.join(dir, '.claude'));
    const t = typedAgo(hookAnswer('Switch the guard off?', 'Switch it off'));
    assert.notStrictEqual(guard('guard-config-protection.js', dir, { tool_name: 'Write', tool_input: { file_path: path.join(dir, '.claude', 'settings.json'), content: '{"disableAllHooks":true}' }, transcript_path: t }), 'pass');
});
