// quality-commit-words.test.mts - each commit form the quality reader takes, held to the commit gate's own reader of a typed command.
import test from 'node:test';
import assert from 'node:assert';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { COMMIT_FORMS } from '../stack/hooks/quality-args.mts';
isolateHookSuite();
const { consentIn } = await import('../stack/hooks/guard-ungated-commit-consent.mts');
const { consentSaid, refusesCommit } = await import('../stack/hooks/guard-ungated-commit-turns.mts');
const tagged = (args: string) => `<command-message>loop-quality</command-message>\n<command-name>/loop-quality</command-name>\n<command-args>${args}</command-args>`;
const opens = (text: string): boolean => { const said = consentSaid(text, false); return Boolean(said?.words && consentIn(said.words, 'COMMIT-GATE')); };

test('each yes form opens the gate from a typed command, with types and projects before it', () =>
{
    for (const form of COMMIT_FORMS.yes)
        for (const lead of ['', 'all ', 'code app, backend ', 'code . ', '., app ', 'resume ', 'resume anyway '])
            for (const text of [`/loop-quality ${lead}${form}`, tagged(`${lead}${form}`)]) assert.ok(opens(text), text);
});
test('each no form opens nothing and reads as a refusal', () =>
{
    for (const form of COMMIT_FORMS.no)
        for (const text of [`/loop-quality all ${form}`, tagged(`all ${form}`), `/loop-quality code . ${form}`])
        {
            assert.ok(!opens(text), text);
            assert.ok(refusesCommit(consentSaid(text, false)?.said ?? ''), text);
        }
});
test('a run with no commit words opens nothing, a path or a name that holds the word included', () => { for (const raw of ['all', 'resume', 'code .', 'code src', 'tests app', 'code src/commit', 'code ./commit', 'code commit-api']) assert.ok(!opens(`/loop-quality ${raw}`), raw); });
