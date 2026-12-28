// PF1 (plan 2, Task 6): every reader of a single-file plan carries the mark `PF1 flat plan - until 4.0.0` in a comment, so
// 4.0.0 finds and removes them with one grep. A new flat reader joins this table or is not written.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.join(import.meta.dirname, '..');
const MARK = 'PF1 flat plan - until 4.0.0';
const AT_LEAST: Record<string, number> = {
    'stack/hooks/docs-session-hold.mts': 1,
    'stack/hooks/guard-stop-contract-solve-run.mts': 1,
    'stack/hooks/guard-stop-contract-solve-run-constants.mts': 1,
    'stack/hooks/guard-fresh-session-start-hold.mts': 3,
    'stack/hooks/guard-fresh-session-start-mode.mts': 2,
    'stack/hooks/guard-fresh-session-start-ticks.mts': 1,
    'stack/hooks/guard-unapproved-dispatch-steps.mts': 1,
    'stack/hooks/session-status-build.mts': 1,
    'stack/hooks/history-command.mts': 2,
    'stack/hooks/history-start.mts': 2,
    'stack/hooks/layout-plans.mts': 1,
    'stack/hooks/plan-status-view.mts': 2,
    'scripts/analyze-usage/constants.mts': 1,
};
const marked = (rel: string): string[] => fs.readFileSync(path.join(REPO, rel), 'utf8').split(/\r?\n/).filter((l) => l.includes(MARK));

test('each flat reader carries the mark at least as often as the table says, always in a comment', () =>
{
    for (const [rel, n] of Object.entries(AT_LEAST))
    {
        const lines = marked(rel);
        assert.ok(lines.length >= n, `${rel}: ${lines.length} marks, at least ${n} expected`);
        for (const l of lines) assert.ok(/^\s*\/\//.test(l) || l.indexOf('//') >= 0 && l.indexOf('//') < l.indexOf(MARK), `${rel}: the mark sits outside a comment: ${l.trim()}`);
    }
});

test('no other hook carries the mark', () =>
{
    const dir = path.join(REPO, 'stack', 'hooks');
    for (const f of fs.readdirSync(dir).filter((x) => (x.endsWith('.js') || x.endsWith('.mts'))))
    {
        const rel = `stack/hooks/${f}`;
        if (rel in AT_LEAST) continue;
        assert.strictEqual(marked(rel).length, 0, `${rel} carries the mark - add it to the table or drop the flat reader`);
    }
});
