// install-uninstall-account.test.mts - R10 UNINSTALL: a replaced account file, the kept data root, the memory switch-off and the
// generated rules.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as inventory from '../stack/skills/capture-awareness/scripts/awareness-state-command.mts';
import * as uninstall from '../scripts/install/uninstall-command.mts';
import { seedRun, POSIX_ONLY, plantOlderRoot, stepAt as nth, stepAt } from '../scripts/seed-sandbox.mts';
import { LISTING, RECORDING_CLAUDE, REPLACING_STUB, TMP, accountFileOf, olderRegistrations, put } from './install-uninstall-fixture.mts';

const REPLACING_CLAUDE = [`printf '%s\\n' "$*" >> "$CLAUDE_STUB_LOG"`, `"${process.execPath}" "${REPLACING_STUB}" "$1" || exit 1`,
    ...RECORDING_CLAUDE.split('\n').slice(1)].join('\n');
// What every command runs before the installer (source-protocol.md's `claude plugin marketplace update`): a claude call
// that meets the corrupt file first - by the time the installer reads it, it is a fresh, valid one (review 2.1.6 B1).
const snippetCall = (repo: string): void =>
{
    try { execFileSync(process.execPath, [REPLACING_STUB, 'plugin'], { env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(path.dirname(repo), 'acct') }, stdio: 'ignore' }); }
    catch { /* the CLI's own exit 1 on a replaced file */ }
};
// The install a minute before: the stamp's `installed:` second is what a later backup is newer than.
const backdate = (repo: string): void =>
{
    const file = path.join(repo, '.claude', 'alfred-code.stamp');
    const then = new Date(Date.now() - 60000);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^installed: .*$/m, `installed: ${then.toISOString().replace(/\.\d{3}Z$/, 'Z')}`)
        .replace(/^installed-ms: .*$/m, `installed-ms: ${then.getTime()}`));
};

// Review 2.1.6 m3 and re-verify N1: an account file the CLI replaced moved the recorded registrations into its backup, so
// removing nothing and deleting the stamp would leave them with no record. Uninstall refuses before any change, naming the
// backup and the update as the way out - the file unreadable at its start, or replaced since the stamp by a call before it
// - and runs once a whole copy is put back.
test('uninstall over a replaced account file refuses before any change and names the backup; a copy put back lets it run', POSIX_ONLY, () =>
{
    for (const [label, snippet, restored] of [['unreadable at its start', false, false], ['replaced by an earlier call', true, false], ['put back', true, true]])
    {
        const { code, err, calls, result, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
            tools: { claude: REPLACING_CLAUDE }, failOk: true,
            args: [['--scope', 'local'], []],
            each: (repo, i) =>
            {
                if (i !== 0) return null;
                olderRegistrations(repo, { ledgered: ['alfred-navigation', 'alfred-memory'] });
                const whole = fs.readFileSync(accountFileOf(repo), 'utf8');
                fs.writeFileSync(accountFileOf(repo), '{"projects": { "x": [1,2, garbage');
                if (snippet) { snippetCall(repo); backdate(repo); }
                if (restored) fs.writeFileSync(accountFileOf(repo), whole);
                return fs.readFileSync(path.join(path.dirname(repo), 'claude-calls.log'), 'utf8').split('\n').filter(Boolean).length;
            },
            inspect: (repo) => fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')),
        });
        const after = calls.slice(stepAt(steps, 0));
        if (restored)
        {
            assert.strictEqual(code, 0, `${label}: ${err}`);
            assert.strictEqual(after.filter((c) => /^mcp remove /.test(c)).length, 2, after.join('\n'));
            assert.strictEqual(result, false, `${label}: the stamp stays`);
            continue;
        }
        assert.strictEqual(code, 1, `${label}: ${err}`);
        assert.strictEqual(result, true, `${label}: the stamp was removed`);
        assert.match(err, /backups\/\.claude\.json\.corrupted\.\d+/, `${label}: the refusal names the backup:\n${err}`);
        assert.match(err, /\/alfred-code:update/, `${label}: the refusal names the update as a way out:\n${err}`);
        // 2.10.1: no update registers a server, so the way out is the update forgetting what the file no longer holds.
        assert.doesNotMatch(err, /registers them again/, `${label}: ${err}`);
        assert.match(err, /\/alfred-code:update, which drops the record of the registrations it no longer holds/, `${label}: ${err}`);
        assert.ok(!after.some((c) => /^(mcp remove|plugin uninstall)/.test(c)), `${label}: ${after.join('\n')}`);
    }
});

// M4: the kept-data line read ALFRED_CODE_DATA_PATH after the settings pass had removed it, so a custom root was
// named as the default .alfred/ - the folder the user would then look in is the wrong one.
test('uninstall: the kept data root is the one in effect - an older custom root named, never the default', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', { args: [['--scope', 'project'], []], each: (repo, i) => (i === 0 ? void plantOlderRoot(repo, '.data') : null) });
    assert.match(nth(outs, 1), /kept, yours or your data: .*the data root \.data\/ - /, nth(outs, 1));
    assert.doesNotMatch(nth(outs, 1), /navigation index|browser profiles|memory database/, 'the kept line names no server data');
});

// The stack switched Claude's own memory off for its memory server until 2.10.1 (init's import). An uninstall over an
// install that never updated past it takes that switch-off back - the run's own settings file only - and one set since
// is the user's: kept, and said.
test('uninstall lifts the memory switch-off a pre-2.10.1 stack wrote, and keeps one set after it', POSIX_ONLY, () =>
{
    for (const [version, after] of [['2.10.0', undefined], ['2.10.1', false]])
    {
        const { outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
            args: [['--scope', 'project'], []],
            each: (repo, i) =>
            {
                const settings = path.join(repo, '.claude', 'settings.json');
                if (i === 0)
                {
                    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
                    fs.writeFileSync(stampFile, fs.readFileSync(stampFile, 'utf8').replace(/^version: .*$/m, `version: ${version}`));
                    // That release wrote the switch-off to settings.json at project scope; mode v2 stage 2's install writes no settings.json.
                    const data = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : {};
                    fs.writeFileSync(settings, JSON.stringify({ ...data, autoMemoryEnabled: false, mine: 1 }, null, 2));
                }
                return fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : null;
            },
        });
        assert.strictEqual(stepAt(steps, 1).autoMemoryEnabled, after, `${version}\n${nth(outs, 1)}`);
        assert.strictEqual(stepAt(steps, 1).mine, 1, `${version}: the user's own key went`);
        if (after === undefined) assert.match(nth(outs, 1), /settings\.json: autoMemoryEnabled: false removed - /, nth(outs, 1));
        else assert.match(nth(outs, 1), /autoMemoryEnabled: false stays in settings\.json - yours/, nth(outs, 1));
    }
});

// Custom memory (spec P2) wrote the switch-off ledgered, so uninstall takes it back and names nothing as the user's.
test('uninstall takes a ledgered switch-off back and names none as yours', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        args: [['--scope', 'project', '--memory', 'custom'], []],
        // Mode v2 stage 2: the ledgered switch-off is written to settings.local.json at project scope.
        each: (repo, i) =>
        {
            const settings = path.join(repo, '.claude', 'settings.local.json');
            const data = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : null;
            if (i === 0) fs.writeFileSync(settings, JSON.stringify({ ...data, mine: 1 }, null, 2));
            return data;
        },
    });
    assert.strictEqual(stepAt(steps, 0).autoMemoryEnabled, false, nth(outs, 0));
    assert.match(nth(outs, 0), /settings\.local\.json: autoMemoryEnabled: false written - /, nth(outs, 0));
    assert.strictEqual(stepAt(steps, 1).mine, 1, 'the user\'s own key went');
    assert.strictEqual(stepAt(steps, 1).autoMemoryEnabled, undefined, nth(outs, 1));
    assert.doesNotMatch(nth(outs, 1), /autoMemoryEnabled: false stays/, nth(outs, 1));
    assert.match(nth(outs, 1), /attribution \/ worktree \/ auto-compact \/ memory keys removed/, nth(outs, 1));
});

// Review Focus 5: a settings file the run cannot read was not written, so its ledger row stands as recorded.
test('an update over an unreadable settings file keeps the switch-off\'s ledger row', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], 'rule markdown-docs\n', {
        args: [['--scope', 'project', '--memory', 'custom'], ['--installed-only', '--scope', 'project'], ['--installed-only', '--scope', 'project']],
        // Mode v2 stage 2: the file the stack writes, and so the one that breaks, is settings.local.json.
        each: (repo, i) =>
        {
            const settings = path.join(repo, '.claude', 'settings.local.json');
            const stamp = fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8');
            if (i === 0) { const text = fs.readFileSync(settings, 'utf8'); fs.writeFileSync(settings, '{ not json'); fs.writeFileSync(`${settings}.good`, text); }
            if (i === 1) fs.renameSync(`${settings}.good`, settings);
            return { row: /^managed-settings: .*settings\.local\.json:autoMemoryEnabled=/m.test(stamp), off: i === 2 ? JSON.parse(fs.readFileSync(settings, 'utf8')).autoMemoryEnabled : null };
        },
    });
    assert.deepStrictEqual(steps.map((s) => s.row), [true, true, true], outs.join('\n---\n'));
    assert.strictEqual(stepAt(steps, 2).off, false, 'the restored file still holds the stack\'s switch-off');
});

// Final review I1, end to end: a local-scope custom install moved to project scope keeps the choice and its switch-off
// in settings.local.json; the committed settings.json never switches the team's memory off.
test('a local custom install moved to project scope keeps memory off in settings.local.json alone', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], 'rule markdown-docs\n', {
        args: [['--scope', 'local', '--memory', 'custom'], ['--installed-only', '--scope', 'project'], ['--installed-only', '--scope', 'project']],
        each: (repo) =>
        {
            const read = (n: string) => { try { return JSON.parse(fs.readFileSync(path.join(repo, '.claude', n), 'utf8')); } catch { return null; } };
            return { shared: read('settings.json'), local: read('settings.local.json'), stamp: fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8') };
        },
    });
    for (const i of [1, 2])
    {
        const step = stepAt(steps, i);
        assert.ok(!step.shared || !Object.hasOwn(step.shared, 'autoMemoryEnabled'), `step ${i}: ${JSON.stringify(step.shared)}\n${outs[i]}`);
        assert.strictEqual(step.local && step.local.autoMemoryEnabled, false, `step ${i}: ${JSON.stringify(step.local)}\n${outs[i]}`);
        assert.strictEqual(step.local.env.ALFRED_CODE_MEMORY, 'custom');
        assert.match(step.stamp, /settings\.local\.json:autoMemoryEnabled=/, step.stamp);
    }
    assert.ok(!/autoMemoryEnabled/.test(nth(outs, 2)), `the second update said: ${nth(outs, 2)}`);
});

// F26 (the 2026-10-28 workspace run): a rule a capture generated is the user's file, so uninstall kept it - and with
// the docs it names left behind it still loaded in every session. One its generator would write as is now goes.
const REPO_ROOT = path.join(import.meta.dirname, '..');
// The 3.3.0 marker byte for byte: the doc-shapes section that held it left with the capture-awareness merge (2026-10-29).
const ARCH_TEXT = '---\ndescription: Project architecture capture marker - generated by /capture-architecture; edit via a re-run.\n---\n\n' // legacy
    + 'The architecture docs are captured for this project - read them before a structural change.\n';
// The awareness rule the generator writes for a project, which the check asserts it writes.
function composedRule(projectRoot: string, docs: string): string
{
    const { text } = inventory.composeAwarenessRule({ projectRoot, docs });
    assert.ok(text !== null, `the generator writes a rule for ${docs}`);
    return text;
}
let genSeq = 0;
function genProject(rules: Record<string, string | ((root: string) => string)>, { awareness = false }: { awareness?: boolean } = {})
{
    const root = path.join(TMP, `gen-${genSeq++}`);
    if (awareness) put(path.join(root, '.alfred', 'docs', 'awareness', 'PROJECT-AWARENESS.md'), '# Project awareness\n\nRun `npm test`.\n');
    for (const [name, body] of Object.entries(rules)) put(path.join(root, '.claude', 'rules', `${name}.md`), typeof body === 'function' ? body(root) : body);
    const lines: string[] = [];
    uninstall.removeGeneratedRules({ claudeDir: path.join(root, '.claude'), projectRoot: root, sourceDir: REPO_ROOT, docsPath: '.alfred/docs', log: (l) => lines.push(l) });
    return { root, lines, has: (name: string) => fs.existsSync(path.join(root, '.claude', 'rules', `${name}.md`)) };
}

test('F26: a fresh architecture rule goes, CRLF and all', () =>
{
    const g = genProject({ 'alfred-architecture': ARCH_TEXT.replace(/\n/g, '\r\n') });
    assert.ok(!g.has('alfred-architecture'), g.lines.join('\n'));
    assert.deepStrictEqual(g.lines, ['  rule removed: alfred-architecture (generated)']);
});

test('F26: an edited architecture rule stays and is named', () =>
{
    const g = genProject({ 'alfred-architecture': `${ARCH_TEXT}\nMy own note.\n` });
    assert.ok(g.has('alfred-architecture'));
    assert.deepStrictEqual(g.lines, ['  kept: .claude/rules/alfred-architecture.md - edited since it was generated']);
});

// The 3.5.0 review, M4: a 3.5.0 update re-spelled the marker's description on a project with no map (measured
// 2026-10-30), so that text is the stack's own too - unedited it goes, edited it is still kept and named.
const ARCH_TEXT_350 = ARCH_TEXT.replace('/capture-architecture;', '/capture-awareness architecture;'); // legacy
test('removeGeneratedRules removes a marker 3.5.0 respelled', () =>
{
    const g = genProject({ 'alfred-architecture': ARCH_TEXT_350 });
    assert.ok(!g.has('alfred-architecture'), g.lines.join('\n'));
    assert.deepStrictEqual(g.lines, ['  rule removed: alfred-architecture (generated)']);
    const edited = genProject({ 'alfred-architecture': `${ARCH_TEXT_350}\nMy own note.\n` });
    assert.ok(edited.has('alfred-architecture'));
    assert.deepStrictEqual(edited.lines, ['  kept: .claude/rules/alfred-architecture.md - edited since it was generated']);
});

test('F26: an awareness rule equal to its generator goes; one with no docs left is kept', () =>
{
    const text = (root: string): string => composedRule(root, '.alfred/docs');
    const g = genProject({ 'alfred-awareness': text }, { awareness: true });
    assert.ok(!g.has('alfred-awareness'), g.lines.join('\n'));
    assert.deepStrictEqual(g.lines, ['  rule removed: alfred-awareness (generated)']);
    const bare = genProject({ 'alfred-awareness': '---\ndescription: x\n---\n\n@.alfred/docs/awareness/PROJECT-AWARENESS.md\n' });
    assert.ok(bare.has('alfred-awareness'));
    assert.deepStrictEqual(bare.lines, ['  kept: .claude/rules/alfred-awareness.md - its generator writes nothing here now']);
});

test('F26: a legacy name is kept and named; an absent rule writes no line', () =>
{
    const g = genProject({ 'project-code-style': '# style\n' });
    assert.ok(g.has('project-code-style'));
    assert.deepStrictEqual(g.lines, ['  kept: .claude/rules/project-code-style.md - no generator to compare it with']);
    assert.deepStrictEqual(genProject({}).lines, []);
});

test('F26: uninstall under an older custom data root removes the awareness rule the capture wrote under .data/docs', POSIX_ONLY, () =>
{
    const { result, outs } = seedRun(['install', 'uninstall'], 'skill csharp\n', {
        plugins: LISTING,
        args: [[], []],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            plantOlderRoot(repo, '.data');
            put(path.join(repo, '.data', 'docs', 'awareness', 'PROJECT-AWARENESS.md'), '# Project awareness\n\nRun `npm test`.\n');
            put(path.join(repo, '.claude', 'rules', 'alfred-awareness.md'), composedRule(repo, '.data/docs'));
            return null;
        },
        inspect: (repo) => ({ rule: fs.existsSync(path.join(repo, '.claude', 'rules', 'alfred-awareness.md')) }),
    });
    assert.strictEqual(result.rule, false, nth(outs, 1));
    assert.match(nth(outs, 1), /rule removed: alfred-awareness \(generated\)/);
    assert.doesNotMatch(nth(outs, 1), /edited since it was generated/);
});

// Workspace stage 4c: the canary is a files row of the ledger, living in .claude/rules.
test('uninstall: the canary goes at its hash and stays when edited; .claude/rules stays when the user\'s rule is in it', POSIX_ONLY, () =>
{
    const at = (repo: string, f: string): string => path.join(repo, '.claude', 'rules', f);
    for (const edit of [false, true])
    {
        const { result, outs } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
            each: (repo, i) => { if (i !== 0) return; put(at(repo, 'mine.md'), '# my own rule\n'); if (edit) fs.appendFileSync(at(repo, 'alfred-rules.md'), '\nmy note\n'); },
            inspect: (repo) => ({ canary: fs.existsSync(at(repo, 'alfred-rules.md')), mine: fs.existsSync(at(repo, 'mine.md')) }),
        });
        assert.deepStrictEqual(result, { canary: edit, mine: true }, nth(outs, 1));
    }
});

// A canary the user moved and linked back is theirs: its ledger row goes with the run that says so.
test('uninstall: a canary the user moved and linked back is said once, then the link and its target stay', POSIX_ONLY, () =>
{
    const link = (repo: string): string => path.join(repo, '.claude', 'rules', 'alfred-rules.md');
    const target = (repo: string): string => path.join(repo, 'mine.md');
    const { result, outs } = seedRun(['install', 'update', 'update', 'uninstall'], 'rule markdown-docs\n', {
        args: [[], ['--installed-only'], ['--installed-only'], []],
        each: (repo, i) => { if (i !== 0) return; fs.renameSync(link(repo), target(repo)); fs.symlinkSync('../../mine.md', link(repo)); },
        inspect: (repo) => ({ link: fs.existsSync(link(repo)) ? fs.readlinkSync(link(repo)) : 'removed', target: fs.existsSync(target(repo)) }),
    });
    assert.deepStrictEqual([1, 2].map((i) => nth(outs, i).match(/alfred-rules\.md is a link/g)?.length ?? 0), [1, 0]);
    assert.deepStrictEqual(result, { link: '../../mine.md', target: true }, nth(outs, 3));
});
