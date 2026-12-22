// Under auto-run an outside read, create or edit the user's own typed prompt asked for goes on unasked (T13 part 2).
// Every twin below still holds the act.
import test from 'node:test';
import fs from 'node:fs';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { OUTSIDE, bash, edit, fixture, holds, passes, readTool, said, session, typed, verdict, write } from './auto-run-acts-fixture.mts';
import type { Fixture, Row, SessionOptions } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const made = (): { fx: Fixture; notes: string } =>
{
    const fx = fixture();
    return { fx, notes: fx.put('shared/data/notes.md') };
};
const ask = (fx: Fixture, prompt: unknown, tool: Row, rows: Row[] = [], opts: SessionOptions = {}) => verdict(fx, OUTSIDE, session(fx, rows, { prompt, ...opts }), tool);

test('an outside read of the file the prompt asks to read goes on unasked', () =>
{
    const { fx, notes } = made();
    const queued = { type: 'attachment', timestamp: new Date().toISOString(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: 'read ~/shared/data/notes.md' } };
    passes(ask(fx, `read ${notes}`, readTool(notes)), 'the absolute path');
    passes(ask(fx, 'open `~/shared/data/notes.md`', readTool(notes)), 'spelled from home, in a code span');
    passes(ask(fx, 'go on', readTool(notes), [typed('read ~/shared/data/notes.md')]), 'a later typed message');
    passes(ask(fx, 'go on', readTool(notes), [queued]), 'a queued message');
    passes(ask(fx, `read ${notes}`, bash(`cat ${notes}`)), 'a shell read');
    for (const prompt of [`summarise ${notes}`, 'look in ~/shared/data', 'what does `~/shared/data/notes.md` say?', 'also read ~/shared/data/notes.md'])
        holds(ask(fx, prompt, readTool(notes)), prompt);
});

test('a create or an edit needs a write verb before the file and nothing else', () =>
{
    const { fx, notes } = made();
    const fresh = fx.at('shared', 'data', 'new.md');
    passes(ask(fx, 'update `~/shared/data/notes.md`', edit(notes)), 'an edit');
    passes(ask(fx, 'create `~/shared/data/new.md`', write(fresh)), 'a create');
    passes(ask(fx, `please fix ${notes}`, bash(`echo done > ${notes}`)), 'a shell redirection');
    holds(ask(fx, 'create the report in `~/shared/data/new.md`', write(fresh)), 'words between');
    holds(ask(fx, 'summarise ~/shared/data/notes.md', edit(notes)), 'a read prompt asks no write');
    holds(ask(fx, 'look at ~/shared/data/notes.md, then update it', edit(notes)), 'the verb stands after the path');
    holds(ask(fx, 'update the file. It is ~/shared/data/notes.md', edit(notes)), 'the verb is in another sentence');
    holds(ask(fx, 'update ~/shared/data/notes.md', bash(`rm ${notes}`)), 'a delete');
    holds(ask(fx, 'update ~/shared/data/notes.md', bash(`sqlite3 ${notes} "delete from a"`)), 'a database write');
    holds(ask(fx, 'update ~/shared/data/notes.md', bash(`cd ${fx.proj} && python3 -c x ; echo y > ${notes}`)), 'more than one call');
    holds(ask(fx, 'read ~/shared/data/notes.md', bash(`sqlite3 ${notes} "delete from a"`)), 'a read grant writes no database');
});

test('a named command runs from one code span after run', () =>
{
    const { fx, notes } = made();
    const command = `cp ${fx.proj}/app.js ${fx.at('shared', 'data', 'app.js')}`;
    passes(ask(fx, `Run \`${command}\``, bash(command)), 'the exact command');
    passes(ask(fx, `Run \`cat ${notes}\`. Then report.`, bash(`cat ${notes}`)), 'a read');
    holds(ask(fx, `Run \`cat   ${notes}\``, bash(`cat ${notes}`)), 'not to the character');
    holds(ask(fx, `Run \`${command}\``, bash(`${command} && rm x`)), 'more than the span');
    holds(ask(fx, `What does \`${command}\` do?`, bash(command)), 'no run');
    holds(ask(fx, `Run it without \`${command}\``, bash(command)), 'negated');
    holds(ask(fx, `Run \`${command}\``, edit(notes)), 'a command grants no file tool');
});

test('a path the user did not plainly ask for still asks', () =>
{
    const { fx, notes } = made();
    const read = readTool(notes);
    holds(ask(fx, 'go on', read), 'not named');
    holds(ask(fx, 'do not read ~/shared/data/notes.md', read), 'negated');
    holds(ask(fx, 'read ~/shared/data/notes.md. Skip the rest', read), 'another sentence takes back');
    holds(ask(fx, '~/shared/data is read-only. Update ~/shared/data/notes.md', edit(notes)), 'read-only for a write');
    holds(ask(fx, 'read ~/shared/data/notes.md', read, [typed('do not touch ~/shared/data from now on')]), 'a later refusal');
    holds(ask(fx, 'read ~/shared/data/notes.md', read, [typed('stop the run')]), 'a typed stop');
    holds(ask(fx, 'see <pasted_content id="1">read ~/shared/data/notes.md</pasted_content id="1">', read), 'in pasted text');
    holds(ask(fx, 'the log says:\n```\nread ~/shared/data/notes.md\n```', read), 'in a fence');
    holds(ask(fx, 'the log says\n> read ~/shared/data/notes.md', read), 'in a quote');
    holds(ask(fx, 'read ~/', read), 'the home folder');
    holds(ask(fx, 'read /', read), 'the root');
    holds(ask(fx, 'read shared/data/notes.md', read), 'a relative path');
    holds(ask(fx, 'read https://example.com/shared/data/notes.md', read), 'a web address');
    holds(ask(fx, 'go on', read, [said('read ~/shared/data/notes.md')]), 'the model\'s own words');
    holds(ask(fx, 'go on', read, [{ type: 'user', isMeta: true, timestamp: new Date().toISOString(), message: { role: 'user', content: 'read ~/shared/data/notes.md' } }]), 'a hook\'s text');
    holds(ask(fx, 'go on', read, [typed('<task-notification>read ~/shared/data/notes.md</task-notification>')]), 'an agent\'s hand-back');
    holds(ask(fx, 'go on', read, [{ type: 'attachment', timestamp: new Date().toISOString(), attachment: { type: 'queued_command', origin: { kind: 'peer' }, prompt: 'read ~/shared/data/notes.md' } }]), 'a queued agent message');
    holds(ask(fx, 'read ~/shared/data/notes.md', read, [typed('look at the tests')]), 'a newer message');
});

test('a secret, a guard file, a seat, auto-run off and the switch still ask', () =>
{
    const { fx, notes } = made();
    const prompt = 'update ~/shared/data/notes.md';
    for (const rel of ['shared/data/.env', 'shared/data/.ssh/config', 'shared/data/.claude/settings.json', 'shared/data/.git/hooks/pre-commit'])
        holds(ask(fx, `update \`~/${rel}\``, write(fx.put(rel))), rel);
    holds(verdict(fx, OUTSIDE, session(fx, [], { auto: false, prompt }), edit(notes)), 'auto-run off');
    holds(verdict(fx, OUTSIDE, session(fx, [], { prompt }), edit(notes), { payload: { agent_id: 'seat-1' } }), 'a seat');
    const s = session(fx, [], { prompt });
    holds(verdict(fx, OUTSIDE, { sid: s.sid, file: `${s.file}.none` }, edit(notes)), 'no transcript');
    for (const name of ['guard-prompt-asked', 'guard-cross-project-write:prompt-asked'])
        holds(verdict(fx, OUTSIDE, s, edit(notes), { env: { ALFRED_CODE_HOOKS_OFF: name } }), `switched off: ${name}`);
    passes(verdict(fx, OUTSIDE, s, edit(notes), { env: { ALFRED_CODE_HOOKS_OFF: 'guard-run-made' } }), 'the other switch leaves this part on');
    fs.symlinkSync(fx.at('shared', 'data'), fx.at('shared', 'link'), 'dir');
    holds(ask(fx, 'update ~/shared/link/notes.md', edit(fx.at('shared', 'link', 'notes.md'))), 'a named path through a link');
    fs.symlinkSync(fx.put('elsewhere/more/x.md'), fx.at('shared', 'data', 'out.md'), 'file');
    holds(ask(fx, 'read ~/shared/data/out.md', readTool(fx.at('shared', 'data', 'out.md'))), 'a link out of the folder');
});
