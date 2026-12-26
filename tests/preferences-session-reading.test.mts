// preferences-session-reading.test.mts - what the hook reads out of a doc (its marks, its covers list, its fenced blocks, a byte
// order mark), which shell reads mark a doc or count as a read of code, and a record whose lock cannot be removed.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { clean } from '../stack/hooks/preferences-session-docs.mts';
import { parseDoc } from '../stack/hooks/preferences-session-files.mts';
import { GIT, HOOK, PERSONAL, PREFS, bash, denied, edit, heldRead, project, reason, record, sid, type Payload } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

const CODE = 'PERSONAL-CODE-PREFERENCES.md';
const FENCE = '```';

test('a whole read of a doc marks it by its path and only where the model reads it', () =>
{
    const p = project({ docs: { 'GIT-PREFERENCES.md': GIT } });
    const doc = `${PREFS}/GIT-PREFERENCES.md`;
    const heldAfter = (command: string, tool = 'Bash'): boolean =>
    {
        const s = sid();
        p.hook({ ...bash(command, s), tool_name: tool });
        return denied(p.hook(bash('git commit -m x', s)));
    };
    try
    {
        for (const whole of [`cat ${doc}; grep x src/app.ts`, `cat ${doc} | less`, `cat ${doc} | tee copy.md`, `cat ${doc} 2>/dev/null`, `cat ${PREFS}/*.md`, `cat "$PWD/${doc}"`, `D=${PREFS}; cat $D/GIT-PREFERENCES.md`, `cat "${path.join(p.root, doc)}"`])
            assert.ok(!heldAfter(whole), `${whole}: marks the doc`);
        assert.ok(!heldAfter(`Get-Content ${doc} | Out-String`, 'PowerShell'), 'Out-String prints it whole');
        for (const none of [`cat ${doc} > copy.md`, `cat ${doc} | node -e 0`, `cat ${doc} | cat > copy.md`, `cat ${doc} | head -3`, `(cat ${doc}; cat src/app.ts) | head -3`, `head -3 <(cat ${doc})`, 'cat other/GIT-PREFERENCES.md', `cd src && cat GIT-PREFERENCES.md`])
            assert.ok(heldAfter(none), `${none}: marks nothing`);
    }
    finally { p.rm(); }
});

test('a read of code after a cd, and one through PowerShell or Monitor, brings a judge its next part', () =>
{
    const p = project({ docs: { [CODE]: PERSONAL } });
    const who = { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' };
    const brings = (command: string, tool = 'Bash'): boolean => heldRead(p.hook({ ...bash(command, sid(), who), tool_name: tool }));
    try
    {
        for (const command of ['cd src && cat app.ts', `cd "${path.join(p.root, 'src')}" && sed -n 1,5p app.ts`, 'cd src && cat *.ts', 'cd src && find . -exec cat {} +'])
            assert.ok(brings(command), command);
        assert.ok(brings('Get-Content src/app.ts', 'PowerShell'), 'PowerShell');
        assert.ok(brings('tail -f src/app.ts', 'Monitor'), 'Monitor');
        for (const command of [`cd ${PREFS} && cat ${CODE}`, `cd ${PREFS} && rg Rule`, 'cd src && cat absent.ts'])
            assert.ok(!brings(command), `${command}: no read of code`);
    }
    finally { p.rm(); }
});

test('two headings with no id keep a mark each, in any script', () =>
{
    const long = 'stays put. '.repeat(300);
    const doc = ['Правило', 'Стиль', 'Тесты', 'C#', 'Names', 'C++'].map((h, i) => `## ${h}\n- Rule: RULE${i} ${long}\n`).join('\n');
    const p = project({ docs: { [CODE]: `# Personal code preferences\n\n${doc}` } });
    try
    {
        const s = sid();
        const handed: string[] = [];
        for (let r = p.hook(edit('src/app.ts', s)); denied(r) && handed.length < 9; r = p.hook(edit('src/app.ts', s))) handed.push(...(reason(r).match(/RULE\d/g) ?? []));
        assert.deepStrictEqual(handed, ['RULE0', 'RULE1', 'RULE2', 'RULE3', 'RULE4', 'RULE5'], 'each entry is handed over once');
    }
    finally { p.rm(); }
});

test('a covers glob keeps the space of its folder name', () =>
{
    const doc = '# Project\n\n## one\n<!-- id: one -->\n<!-- covers: src/My App/**, src/Web/** src/Site/index.ts, Makefile scripts/** -->\nCOVERED text.\n';
    assert.deepStrictEqual(parseDoc(doc).sections[0]?.covers, ['src/My', 'App/**', 'src/My App/**', 'src/Web/**', 'src/Site/index.ts', 'Makefile', 'scripts/**']);
    const p = project({ docs: { 'PROJECT-CODE-PREFERENCES.md': doc } });
    try
    {
        assert.match(reason(p.hook(edit('src/My App/a.cs', sid()))), /COVERED text/);
        assert.ok(!denied(p.hook(edit('src/app.ts', sid()))), 'a file outside it');
    }
    finally { p.rm(); }
});

test('a doc saved with a byte order mark keeps its first entry', () =>
{
    const p = project({ docs: { [CODE]: '\uFEFF## C1 - A\n<!-- id: c1 -->\n- Rule: FIRST.\n' } });
    try
    {
        const s = sid();
        assert.match(reason(p.hook(edit('src/app.ts', s))), /FIRST/);
        assert.deepStrictEqual(Object.keys(JSON.parse(p.read(record(s)))), ['PERSONAL-CODE#c1']);
    }
    finally { p.rm(); }
});

test('a block fenced with four marks holds the three-mark block it shows', () =>
{
    const block = [`${FENCE}` + '`md', `${FENCE}markdown`, '## Shown', '- Check: shown', '<!-- shown -->', FENCE, FENCE + '`'].join('\n');
    const doc = `# Personal\n\n## C1 - A\n<!-- id: c1 -->\n- Rule: ONE.\n\n${block}\n- Check: dropped\n\n## C2 - B\n<!-- id: c2 -->\n- Rule: TWO.\n`;
    const [first, ...rest] = parseDoc(doc, true).sections;
    assert.deepStrictEqual(rest.map((s) => s.id), ['c2'], 'the shown heading is no entry');
    assert.ok(first?.text.includes('- Check: shown') && !first.text.includes('- Check: dropped'), first?.text);
    assert.ok(clean(block).includes('<!-- shown -->'), 'a comment inside the block is text');
    assert.strictEqual(parseDoc(`## A\n\n${FENCE}x${FENCE} is inline code.\n\n## B\n`).sections.length, 2, 'code on one line opens no block');
});

// A folder in the lock's place stands for a lock no call can remove, on every system; a link to nothing is there to an exclusive
// create and gone to a stat.
for (const kind of ['a folder', 'a link to nothing']) test(`a dead lock ends in the next place, not in a loop: ${kind}`, () =>
{
    const p = project({ docs: { [CODE]: PERSONAL } });
    try
    {
        const s = sid();
        const lock = path.join(p.root, `${record(s)}.lock`);
        const old = new Date(Date.now() - 60_000);
        fs.mkdirSync(path.dirname(lock), { recursive: true });
        if (kind === 'a folder') { fs.mkdirSync(lock); fs.utimesSync(lock, old, old); }
        else { fs.symlinkSync(path.join(p.root, 'gone'), lock, 'junction'); fs.lutimesSync(lock, old, old); }
        const payload: Payload = { cwd: p.root, ...edit('src/app.ts', s) };
        const r = spawnSync(process.execPath, [HOOK], { cwd: p.root, input: JSON.stringify(payload), encoding: 'utf8', timeout: 8000, env: { ...process.env, CLAUDE_PROJECT_DIR: p.root, CLAUDE_CONFIG_DIR: p.config } });
        assert.strictEqual(r.signal, null, 'the hook ended on its own');
        assert.ok(denied(r), r.stderr);
        assert.match(reason(r), /put behaviour on the type/);
    }
    finally { p.rm(); }
});
