// Cursor rule files, Task 6: the installer calls the pass, gated on the saved Agents pick (alfred-code-hooks.mts writeCursorRules).
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cursorTracked, regularCopies } from '../scripts/install/cursor-rules/effects.mts';
import { sha256 } from '../scripts/install/cursor-rules/plan.mts';
import { mdcText } from '../scripts/install/cursor-rules/text.mts';
import type { Runtime } from '../scripts/install/cursor-rules/types.mts';
import { createReport } from '../scripts/install/report.mts';
import { NEW_CURSOR_SESSION_LINE, NEW_SESSION_LINE, SESSION_KINDS } from '../scripts/install/report-constants.mts';
import { REPORT_KIND } from '../scripts/install/cursor-rules/constants.mts';
import { POSIX_NOT_ROOT } from '../scripts/cursor-rules-sync-fixture.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { POSIX_ONLY, releaseExport, scrubStackEnv, seedRun, skipWithout, treeHash } from '../scripts/seed-sandbox.mts';
import { KID_SEL, RULE_SEL, child, joinApi, lineOf } from './install-store-fixture.mts';

// The update tests spawn the rules-session hook: the suite takes the hook-test containment helper.
isolateHookSuite();

const SEL = RULE_SEL;
const BOTH = ['--agents', 'claude,cursor'];
const STAMP = ['.claude', 'alfred-code.stamp'];
const readOr = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const git = (repo: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
// git's view of `.cursor`; '' where the project is no repository.
const porcelain = (repo: string): string => { try { return git(repo, 'status', '--porcelain', '-uall', '--', '.cursor'); } catch { return ''; } };

// What a run left, read before the sandbox goes: the store's rules, the `.mdc` files, the stamp, the exclude file, git's view.
interface Seen
{
    store: Record<string, string>;
    mdc: Record<string, string>;
    stamp: string;
    exclude: string | null;
    porcelain: string;
    hasCursor: boolean;
    tree: string;
}
function seen(repo: string): Seen
{
    const names = (dir: string, ext: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => f.slice(0, -ext.length)) : []);
    const store: Record<string, string> = {};
    for (const n of names(path.join(repo, '.alfred', 'stack', 'rules'), '.md')) store[n] = fs.readFileSync(path.join(repo, '.alfred', 'stack', 'rules', `${n}.md`), 'utf8');
    const mdc: Record<string, string> = {};
    for (const n of names(path.join(repo, '.cursor', 'rules'), '.mdc')) mdc[n] = fs.readFileSync(path.join(repo, '.cursor', 'rules', `${n}.mdc`), 'utf8');
    return { store, mdc, stamp: readOr(path.join(repo, ...STAMP)) ?? '', exclude: readOr(path.join(repo, '.git', 'info', 'exclude')),
        porcelain: porcelain(repo), hasCursor: fs.existsSync(path.join(repo, '.cursor')), tree: treeHash(repo) };
}
const run = (steps: string[], options: Parameters<typeof seedRun<Seen, Seen>>[2] = {}) => seedRun<Seen, Seen>(steps, SEL, { inspect: seen, each: seen, ...options });
// Every store rule's expected file: its text, or null where a comma in a pattern gives no file.
const wanted = (s: Seen): Record<string, string | null> => Object.fromEntries(Object.entries(s.store).map(([n, raw]) => [n, mdcText(raw, n)]));
const written = (s: Seen): string[] => Object.entries(wanted(s)).filter(([, text]) => text !== null).map(([n]) => n).sort();

test('install: --agents claude,cursor writes one marked .mdc per held rule and records each', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: BOTH });
    const s = r.result;
    assert.ok(written(s).length >= 7);
    assert.deepStrictEqual(Object.keys(s.mdc).sort(), written(s));
    for (const [name, text] of Object.entries(wanted(s))) if (text !== null) assert.strictEqual(s.mdc[name], text, name);
    const record = lineOf(s.stamp, 'cursor-rules') ?? '';
    assert.deepStrictEqual(record.split(',').sort(), written(s).map((n) => `${n}=${sha256(s.mdc[n] as string)}`));
    const created = (lineOf(s.stamp, 'created-dirs') ?? '').split(',');
    assert.ok(created.includes('.cursor') && created.includes('.cursor/rules'), String(created));
    for (const n of written(s)) assert.ok(r.out.includes(`cursor rule written: .cursor/rules/${n}.mdc`), n);
    assert.match(r.out, /^==> cursor rules: \.cursor\/rules - written \d+, updated 0, removed 0$/m);
});

test('install: --agents cursor writes the same files', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: ['--agents', 'cursor'] });
    assert.deepStrictEqual(Object.keys(r.result.mdc).sort(), written(r.result));
    assert.ok(Object.keys(r.result.mdc).length >= 7);
});

test('install: --agents claude writes none and makes no .cursor folder', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: ['--agents', 'claude'] });
    assert.strictEqual(r.result.hasCursor, false);
    assert.strictEqual(lineOf(r.result.stamp, 'cursor-rules'), null);
    assert.ok(!r.out.includes('cursor rule written'));
});

test('install: no --agents (key unset) writes none', POSIX_ONLY, () =>
{
    const r = run(['install']);
    assert.match(r.out, /^agents: claude,cursor \(default - both\)$/m);
    assert.strictEqual(r.result.hasCursor, false);
    assert.strictEqual(lineOf(r.result.stamp, 'cursor-rules'), null);
});

// Review I1: a key never saved (`default - both`) is no pick and no un-pick, so the pass skips and changes no file.
test('install: an update with the Agents key stripped leaves committed copies at project scope', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [[...BOTH, '--scope', 'project'], (repo: string) =>
    {
        git(repo, 'add', '-f', '.cursor');
        git(repo, 'commit', '-qm', 'team copies');
        const held = path.join(repo, '.alfred', 'variables.json');
        const data = JSON.parse(fs.readFileSync(held, 'utf8')) as Record<string, unknown>;
        assert.ok('Agents' in data);
        delete data.Agents;
        fs.writeFileSync(held, `${JSON.stringify(data, null, 2)}\n`);
        return ['--installed-only', '--scope', 'project'];
    }] });
    const [first, second] = r.steps as Seen[];
    assert.ok(Object.keys((first as Seen).mdc).length >= 7);
    assert.match(r.outs[1] as string, /^agents: claude,cursor \(default - both\)$/m);
    assert.deepStrictEqual((second as Seen).mdc, (first as Seen).mdc);
    assert.strictEqual((second as Seen).porcelain, '');
    assert.strictEqual(lineOf((second as Seen).stamp, 'cursor-rules'), lineOf((first as Seen).stamp, 'cursor-rules'));
    assert.deepStrictEqual(cursorLines(r.outs[1] as string), []);
});

test('install: dropping Cursor at project scope leaves a committed copy and removes the rest', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [[...BOTH, '--scope', 'project'], (repo: string) =>
    {
        git(repo, 'add', '-f', '.cursor/rules/markdown-docs.mdc');
        git(repo, 'commit', '-qm', 'team copy');
        return ['--installed-only', '--scope', 'project', '--agents', 'claude'];
    }] });
    assert.deepStrictEqual(Object.keys(r.result.mdc), ['markdown-docs']);
    assert.strictEqual(r.result.mdc['markdown-docs'], (r.steps[0] as Seen).mdc['markdown-docs']);
    assert.strictEqual(lineOf(r.result.stamp, 'cursor-rules'), null);
    assert.ok(!(r.outs[1] as string).includes('markdown-docs.mdc - Cursor is not picked'), r.outs[1]);
});

test('install: a re-run changes nothing', POSIX_ONLY, () =>
{
    // The stamp's own action line differs between install and update, so the second update is held against the first.
    const r = run(['install', 'update', 'update'], { args: [BOTH, ['--installed-only'], ['--installed-only']] });
    const [, first, second] = r.steps as Seen[];
    assert.ok(Object.keys((first as Seen).mdc).length >= 7);
    assert.strictEqual((second as Seen).tree, (first as Seen).tree);
    assert.ok(!(r.outs[1] as string).includes('cursor rule'), r.outs[1]);
    assert.ok(!(r.outs[2] as string).includes('cursor rule'), r.outs[2]);
});

test('install: --print-plan writes nothing', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [['--agents', 'claude'], ['--installed-only', '--print-plan', ...BOTH]] });
    assert.strictEqual(r.result.hasCursor, false);
    assert.ok(!(r.outs[1] as string).includes('cursor rule'));
});

test('install: a local install in a repo excludes each file', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: [...BOTH, '--scope', 'local'] });
    const s = r.result;
    const names = written(s);
    assert.ok(names.length >= 7);
    assert.strictEqual(s.porcelain, '');
    const pairs = (s.exclude ?? '').split('\n').filter((l) => l.startsWith('/.cursor/rules/'));
    assert.deepStrictEqual(pairs.sort(), names.map((n) => `/.cursor/rules/${n}.mdc`));
});

test('install: a tracked stack copy at local scope is left and not recorded', POSIX_ONLY, () =>
{
    let before = '';
    const r = run(['install', 'update'], { args: [BOTH, (repo: string) =>
    {
        before = fs.readFileSync(path.join(repo, '.cursor', 'rules', 'markdown-docs.mdc'), 'utf8');
        git(repo, 'add', '-f', '.cursor/rules/markdown-docs.mdc');
        git(repo, 'commit', '-qm', 'tracked copy');
        return ['--installed-only', '--scope', 'local'];
    }] });
    const s = r.result;
    assert.ok(before.length > 0);
    assert.strictEqual(s.mdc['markdown-docs'], before);
    assert.ok(!(lineOf(s.stamp, 'cursor-rules') ?? '').split(',').some((e) => e.startsWith('markdown-docs=')));
    assert.ok(!(s.exclude ?? '').includes('markdown-docs.mdc'));
    assert.ok((lineOf(s.stamp, 'cursor-rules') ?? '').includes('alfred-security='));
});

test('install: every copy tracked at local scope drops the whole record, so the stamp carries none', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [BOTH, (repo: string) =>
    {
        git(repo, 'add', '-f', '.cursor/rules');
        git(repo, 'commit', '-qm', 'tracked copies');
        return ['--installed-only', '--scope', 'local'];
    }] });
    assert.ok(Object.keys(r.result.mdc).length >= 7);
    assert.strictEqual(lineOf(r.result.stamp, 'cursor-rules'), null);
    assert.ok(!(r.result.exclude ?? '').includes('.cursor/rules'));
});

test('install: a local install outside a repo writes the files', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: [...BOTH, '--scope', 'local'], prepare: (repo) => fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true }) });
    const s = r.result;
    assert.deepStrictEqual(Object.keys(s.mdc).sort(), written(s));
    assert.ok(Object.keys(s.mdc).length >= 7);
    assert.strictEqual(s.exclude, null);
    assert.ok(!r.out.split('\n').some((l) => l.includes('!!') && l.includes('exclude')), r.out);
});

test('install: cursorTracked reads 1 as untracked and 128 as tracked inside a repo', () =>
{
    const calls: string[][] = [];
    const rtOf = (status: number | null, inside = 'true\n'): Runtime => ({ spawnCommand: (_c, args) =>
    {
        calls.push([...args]);
        return args[0] === 'rev-parse' ? { status: 0, stdout: inside } : { status, stdout: '' };
    } });
    const tracked = (status: number | null): boolean => cursorTracked('/p', rtOf(status), 'local')('.cursor/rules/a.mdc');
    assert.deepStrictEqual([0, 1, 128, null].map(tracked), [true, false, true, true]);
    const ls = calls.filter((a) => a[0] === 'ls-files');
    assert.strictEqual(ls.length, 4);
    assert.deepStrictEqual(ls[0], ['ls-files', '--error-unmatch', '--', '.cursor/rules/a.mdc']);
    calls.length = 0;
    assert.strictEqual(cursorTracked('/p', rtOf(0, 'false\n'), 'local')('.cursor/rules/a.mdc'), false);
    assert.strictEqual(cursorTracked('/p', rtOf(0), 'project')('.cursor/rules/a.mdc'), false);
    assert.strictEqual(calls.some((a) => a[0] === 'ls-files'), false);
});

test('install: an unreadable settings.local.json with --agents writes no file', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: BOTH, failOk: true, prepare: (repo) =>
    {
        fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), '{ not json');
    } });
    assert.match(r.out, /cursor rules: --agents was not saved this run - the Cursor rule files stay as they are/);
    assert.strictEqual(r.result.hasCursor, false);
});

// Fix round 1. A probe that fails is never read as 'untracked': the file is left alone and its record dropped.
test('install: cursorTracked reads a failed or unanswered git probe as tracked, and only \'not a git repository\' as untracked', () =>
{
    type Answer = { status: number | null; stdout?: string; stderr?: string; error?: Error } | 'throw';
    const rtOf = (probe: Answer): Runtime => ({ spawnCommand: (_c, args) =>
    {
        if (args[0] !== 'rev-parse') return { status: 1, stdout: '' };
        if (probe === 'throw') throw new Error('spawn failed');
        return { stdout: '', ...probe };
    } });
    const tracked = (probe: Answer): boolean => cursorTracked('/p', rtOf(probe), 'local')('.cursor/rules/a.mdc');
    assert.strictEqual(tracked({ status: null }), true, 'no status');
    assert.strictEqual(tracked('throw'), true, 'a throw');
    assert.strictEqual(tracked({ status: null, error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) }), true, 'a timeout');
    assert.strictEqual(tracked({ status: 128, stderr: 'fatal: detected dubious ownership in repository at \'/p\'' }), true, 'dubious ownership');
    assert.strictEqual(tracked({ status: 128 }), true, '128 with no reason');
    assert.strictEqual(tracked({ status: null, error: Object.assign(new Error('no git'), { code: 'ENOENT' }) }), true, 'no git');
    assert.strictEqual(tracked({ status: 128, stderr: 'fatal: not a git repository (or any of the parent directories): .git' }), false, 'a real answer: no repository');
    assert.strictEqual(tracked({ status: 0, stdout: 'false\n' }), false, 'git says it is not a work tree');
});

test('install: the tracked probe of a file is bounded by a timeout', () =>
{
    const seenTimeouts: (number | undefined)[] = [];
    const rt: Runtime = { spawnCommand: (_c, args, options) => { seenTimeouts.push(options.timeout); return args[0] === 'rev-parse' ? { status: 0, stdout: 'true\n' } : { status: 1, stdout: '' }; } };
    cursorTracked('/p', rt, 'local')('.cursor/rules/a.mdc');
    assert.deepStrictEqual(seenTimeouts, [10000, 10000]);
});

test('install: regularCopies gives null for a folder it cannot look at, and [] for an absent one', POSIX_NOT_ROOT, (t) =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-copies-'));
    t.after(() => { fs.chmodSync(path.join(root, '.cursor'), 0o755); fs.rmSync(root, { recursive: true, force: true }); });
    assert.deepStrictEqual(regularCopies(root, ['a']), []);
    fs.mkdirSync(path.join(root, '.cursor', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(root, '.cursor', 'rules', 'a.mdc'), 'x');
    assert.deepStrictEqual(regularCopies(root, ['a', 'b']), ['a']);
    fs.chmodSync(path.join(root, '.cursor'), 0);
    assert.strictEqual(regularCopies(root, ['a']), null);
});

test('install: a local run that cannot look at .cursor/rules keeps the exclude lines byte for byte', POSIX_NOT_ROOT, () =>
{
    let held = '';
    let cursorDir = '';
    const r = run(['install', 'update'], { args: [[...BOTH, '--scope', 'local'], (repo: string) =>
    {
        held = fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8');
        cursorDir = path.join(repo, '.cursor');
        fs.chmodSync(cursorDir, 0);
        return ['--installed-only', '--scope', 'local'];
    }], each: (repo, i) => { if (i === 1) fs.chmodSync(path.join(repo, '.cursor'), 0o755); return seen(repo); } });
    assert.ok(held.includes('/.cursor/rules/markdown-docs.mdc'), held);
    assert.strictEqual(r.result.exclude, held);
});

test('install: the report kind is the pass\'s own, and a run that changed only Cursor files names Cursor', () =>
{
    assert.ok(SESSION_KINDS.includes(REPORT_KIND));
    const only = createReport();
    only.add(REPORT_KIND, 'a');
    only.remove(REPORT_KIND, 'b');
    assert.strictEqual(only.changedSessionItems(), true);
    assert.strictEqual(only.changedOnly(REPORT_KIND), true);
    const both = createReport();
    both.add(REPORT_KIND, 'a');
    both.add('rule', 'b');
    assert.strictEqual(both.changedOnly(REPORT_KIND), false);
    const none = createReport();
    none.keep(REPORT_KIND, 'a');
    assert.strictEqual(none.changedOnly(REPORT_KIND), false);
    assert.ok(NEW_CURSOR_SESSION_LINE.includes('Cursor') && !NEW_CURSOR_SESSION_LINE.includes('/clear'));
    assert.ok(NEW_SESSION_LINE.includes('/clear'));
});

test('install: a run that changed only a Cursor file prints the Cursor new-session line, one that changed a Claude rule too keeps today\'s', POSIX_ONLY, () =>
{
    const lost = (...files: string[]) => (repo: string): string[] =>
    {
        for (const f of files) fs.rmSync(path.join(repo, f));
        return ['--installed-only'];
    };
    const only = run(['install', 'update'], { args: [BOTH, lost('.cursor/rules/markdown-docs.mdc')] });
    assert.ok((only.outs[1] as string).includes('cursor rule written: .cursor/rules/markdown-docs.mdc'));
    assert.ok((only.outs[1] as string).includes(NEW_CURSOR_SESSION_LINE), 'cursor only');
    assert.ok(!(only.outs[1] as string).includes(NEW_SESSION_LINE));
    const both = run(['install', 'update'], { args: [BOTH, lost('.cursor/rules/markdown-docs.mdc', '.claude/rules/markdown-docs.md')] });
    assert.ok((both.outs[1] as string).includes(NEW_SESSION_LINE), 'a Claude rule changed too');
    assert.ok(!(both.outs[1] as string).includes(NEW_CURSOR_SESSION_LINE));
});

// Task 7: removal where Agents leaves Cursor out, and at uninstall.
const CLAUDE_ONLY = ['--installed-only', '--agents', 'claude'];
const mdcPath = (repo: string, name: string): string => path.join(repo, '.cursor', 'rules', `${name}.mdc`);
const cursorLines = (out: string): string[] => out.split('\n').filter((l) => l.includes('cursor rule'));

test('install: switching Agents to claude removes only the stack\'s copies', POSIX_ONLY, () =>
{
    const r = run(['install', 'update', 'update'], { args: [BOTH, (repo: string) =>
    {
        fs.writeFileSync(mdcPath(repo, 'mine'), '# mine\n');
        fs.appendFileSync(mdcPath(repo, 'markdown-docs'), 'my edit\n');
        return CLAUDE_ONLY;
    }, CLAUDE_ONLY] });
    const s = r.result;
    assert.deepStrictEqual(Object.keys(s.mdc).sort(), ['markdown-docs', 'mine']);
    assert.strictEqual(s.mdc.mine, '# mine\n');
    assert.ok(s.mdc['markdown-docs']?.endsWith('my edit\n'));
    const record = (lineOf(s.stamp, 'cursor-rules') ?? '').split(',');
    assert.strictEqual(record.length, 1);
    assert.ok(record[0]?.startsWith('markdown-docs='));
    const first = r.outs[1] as string;
    assert.strictEqual(cursorLines(first).filter((l) => l.includes('cursor rule kept') && l.includes('markdown-docs.mdc')).length, 1, first);
    assert.ok(cursorLines(first).some((l) => l.includes('cursor rule removed: .cursor/rules/alfred-security.mdc - Cursor is not picked here (Agents)')), first);
    assert.ok(!cursorLines(first).some((l) => l.includes('mine.mdc')));
    assert.deepStrictEqual(cursorLines(r.outs[2] as string), [], 'a second update names nothing');
});

test('install: switching Agents to claude with local docs versioning leaves no .cursor and no contradiction', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [[...BOTH, '--docs-versioning', 'local'], CLAUDE_ONLY] });
    assert.ok(Object.keys((r.steps[0] as Seen).mdc).length >= 7);
    assert.strictEqual(r.result.hasCursor, false);
    assert.strictEqual(lineOf(r.result.stamp, 'cursor-rules'), null);
    assert.ok(!(r.outs[1] as string).includes('stays - it holds files of yours'), r.outs[1]);
});

test('install: switching Agents to claude with local docs versioning and a user file keeps .cursor and says so once', POSIX_ONLY, () =>
{
    const r = run(['install', 'update', 'update'], { args: [[...BOTH, '--docs-versioning', 'local'], (repo: string) =>
    {
        fs.writeFileSync(mdcPath(repo, 'mine'), '# mine\n');
        return CLAUDE_ONLY;
    }, CLAUDE_ONLY] });
    assert.deepStrictEqual(Object.keys(r.result.mdc), ['mine']);
    const said = (out: string): number => out.split('\n').filter((l) => l.includes('.cursor stays - it holds files of yours')).length;
    assert.strictEqual(said(r.outs[1] as string), 1, r.outs[1]);
    assert.strictEqual(said(r.outs[2] as string), 0, r.outs[2]);
});

test('install: switching back to claude,cursor writes them again', POSIX_ONLY, () =>
{
    const r = run(['install', 'update', 'update'], { args: [BOTH, CLAUDE_ONLY, ['--installed-only', ...BOTH]] });
    const [, off, on] = r.steps as Seen[];
    assert.deepStrictEqual(Object.keys((off as Seen).mdc), []);
    assert.deepStrictEqual(Object.keys((on as Seen).mdc).sort(), written(on as Seen));
    assert.ok(Object.keys((on as Seen).mdc).length >= 7);
});

test('uninstall: the recorded copies and their folders go, an unrecorded marked copy stays and is named', POSIX_ONLY, () =>
{
    const r = run(['install', 'uninstall'], { args: [BOTH, (repo: string) =>
    {
        fs.writeFileSync(mdcPath(repo, 'late'), fs.readFileSync(mdcPath(repo, 'markdown-docs'), 'utf8'));
        return [];
    }] });
    assert.deepStrictEqual(Object.keys(r.result.mdc), ['late']);
    assert.ok(r.out.includes('cursor rule kept: .cursor/rules/late.mdc - the stamp does not record it, so it stays'), r.out);
    assert.strictEqual(r.result.hasCursor, true);
});

test('uninstall: with every copy recorded, .cursor/rules and .cursor are both gone', POSIX_ONLY, () =>
{
    const r = run(['install', 'uninstall'], { args: [BOTH, []] });
    assert.strictEqual(r.result.hasCursor, false);
    assert.ok(cursorLines(r.out).some((l) => l.includes('cursor rule removed: .cursor/rules/markdown-docs.mdc - the install is removed')), r.out);
});

test('uninstall: a local install\'s exclude pairs go with the files', POSIX_ONLY, () =>
{
    const r = run(['install', 'uninstall'], { args: [[...BOTH, '--scope', 'local'], []] });
    assert.ok(((r.steps[0] as Seen).exclude ?? '').includes('/.cursor/rules/markdown-docs.mdc'));
    assert.ok(!(r.result.exclude ?? '').includes('.cursor/rules'), r.result.exclude ?? '');
    assert.strictEqual(r.result.hasCursor, false);
    assert.strictEqual(r.result.porcelain, '');
});

test('uninstall: a link at .cursor/rules removes nothing behind it', POSIX_ONLY, () =>
{
    let behind = '';
    let left = 0;
    run(['install', 'uninstall'], { args: [BOTH, (repo: string, work: string) =>
    {
        behind = path.join(work, 'elsewhere');
        fs.renameSync(path.join(repo, '.cursor', 'rules'), behind);
        fs.symlinkSync(behind, path.join(repo, '.cursor', 'rules'));
        return [];
    }], inspect: (repo) => { left = fs.readdirSync(behind).length; return seen(repo); } });
    assert.ok(left >= 7, String(left));
});

test('uninstall: a tracked copy at local scope is left and only its record goes', POSIX_ONLY, () =>
{
    const r = run(['install', 'uninstall'], { args: [[...BOTH, '--scope', 'local'], (repo: string) =>
    {
        git(repo, 'add', '-f', '.cursor/rules/markdown-docs.mdc');
        git(repo, 'commit', '-qm', 'tracked copy');
        return [];
    }] });
    assert.deepStrictEqual(Object.keys(r.result.mdc), ['markdown-docs']);
    assert.strictEqual(r.result.mdc['markdown-docs'], (r.steps[0] as Seen).mdc['markdown-docs']);
});

test('uninstall: a committed copy at project scope is left and the rest go', POSIX_ONLY, () =>
{
    const r = run(['install', 'uninstall'], { args: [[...BOTH, '--scope', 'project'], (repo: string) =>
    {
        git(repo, 'add', '-f', '.cursor/rules/markdown-docs.mdc');
        git(repo, 'commit', '-qm', 'team copy');
        return ['--scope', 'project'];
    }] });
    assert.deepStrictEqual(Object.keys(r.result.mdc), ['markdown-docs']);
    assert.strictEqual(r.result.mdc['markdown-docs'], (r.steps[0] as Seen).mdc['markdown-docs']);
});

test('uninstall: an unreadable recorded copy stays, is named with !!, and the stamp stays', POSIX_NOT_ROOT, () =>
{
    const r = run(['install', 'uninstall'], { args: [BOTH, (repo: string) =>
    {
        fs.chmodSync(mdcPath(repo, 'markdown-docs'), 0);
        return [];
    }], each: (repo, i) =>
    {
        if (i === 1) fs.chmodSync(mdcPath(repo, 'markdown-docs'), 0o644);
        return seen(repo);
    } });
    assert.ok(r.out.includes('!! cursor rule left: .cursor/rules/markdown-docs.mdc - it could not be read'), r.out);
    assert.match(r.out, /stamp kept - alfred-code\.stamp still lists what is left/);
    assert.ok(r.result.stamp.includes('cursor-rules:'), 'the stamp still records the copies');
});

// ---- Task 11: /alfred-code:update over a real 3.28.0 install. The 3.28.0 install runs from its own release export and installer, then this tree's `update --installed-only`. ----
const ROOT = path.join(import.meta.dirname, '..');
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
const oldTree = (): string => releaseExport('v3.28.0') ?? ROOT;
// A Cursor session start as the hook answers it for the project: the `additional_context` text of part 1 to the last part, joined.
function cursorStart(repo: string, cwd = repo): string
{
    const env = scrubStackEnv({ ...process.env, HOME: path.dirname(repo), CLAUDE_CONFIG_DIR: path.join(path.dirname(repo), 'acct'), CLAUDE_PROJECT_DIR: repo });
    let all = '';
    for (let part = 1; part <= 8; part++)
    {
        const res = spawnSync(process.execPath, [path.join(ROOT, 'stack', 'hooks', 'rules-session.js'), '--part', String(part)], { input: JSON.stringify({ session_id: 's1', cwd, hook_event_name: 'sessionStart', cursor_version: '1.7.0' }), encoding: 'utf8', env });
        assert.strictEqual(res.status, 0, res.stderr);
        const text = res.stdout ? String((JSON.parse(res.stdout) as { additional_context?: string }).additional_context ?? '') : '';
        if (text === '') break;
        all += text;
    }
    return all;
}
// What each step of an update test reads: the project's files, the hook's Cursor start text, and the saved variables file.
interface Step { seen: Seen; start: string; variables: string | null; rulesDir: boolean; hooksJson: string | null }
const stepOf = (repo: string): Step => ({ seen: seen(repo), start: cursorStart(repo), variables: readOr(path.join(repo, '.alfred', 'variables.json')),
    rulesDir: fs.existsSync(path.join(repo, '.cursor', 'rules')), hooksJson: readOr(path.join(repo, '.cursor', 'hooks.json')) });
// The line that opens a rule's text in the hook's answer.
const headingOf = (name: string): string => `## ${name} (.alfred/stack/rules/${name}.md)`;

test('update over v3.28.0 with --agents claude,cursor writes the files and the hook stands down', skipWithout('v3.28.0'), () =>
{
    const old = oldTree();
    const r = seedRun<Seen, Step>(['install', 'update'], SEL, { plugins: PLUGINS, seed: [installerOf(old), installerOf(ROOT)], source: [old, ROOT],
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only', ...BOTH]], inspect: seen, each: stepOf });
    const [before, after] = [r.steps[0] as Step, r.steps[1] as Step];
    assert.strictEqual(before.seen.hasCursor, false, 'the 3.28.0 install holds no .cursor');
    assert.ok(/"Agents": \[\s*"claude",\s*"cursor"\s*\]/.test(after.variables ?? ''), String(after.variables));
    const s = r.result;
    assert.deepStrictEqual(Object.keys(s.mdc).sort(), written(s));
    assert.ok(written(s).length >= 7, String(written(s)));
    for (const [name, text] of Object.entries(wanted(s))) if (text !== null) assert.strictEqual(s.mdc[name], text, name);
    const record = lineOf(s.stamp, 'cursor-rules') ?? '';
    assert.deepStrictEqual(record.split(',').sort(), written(s).map((n) => `${n}=${sha256(s.mdc[n] as string)}`));
    for (const n of written(s))
    {
        const heading = headingOf(n);
        assert.ok(before.start.includes(heading), `before the update the hook sends ${n}`);
        assert.ok(!after.start.includes(heading), `after the update the hook stands down for ${n}`);
    }
});

test('update over v3.28.0 with no --agents writes no .mdc', skipWithout('v3.28.0'), () =>
{
    const old = oldTree();
    const hooks = '{ "version": 1, "hooks": {} }\n';
    const r = seedRun<Seen, Step>(['install', 'update'], SEL, { plugins: PLUGINS, seed: [installerOf(old), installerOf(ROOT)], source: [old, ROOT],
        args: [['--scope', 'project', '--docs-versioning', 'local'], ['--scope', 'project', '--installed-only']], inspect: seen,
        each: (repo, i) =>
        {
            if (i === 0)
            {
                fs.mkdirSync(path.join(repo, '.cursor'), { recursive: true });
                fs.writeFileSync(path.join(repo, '.cursor', 'hooks.json'), hooks);
            }
            return stepOf(repo);
        } });
    const after = r.steps[1] as Step;
    assert.strictEqual(after.rulesDir, false, '.cursor/rules does not exist');
    assert.strictEqual(after.hooksJson, hooks, '.cursor/hooks.json is unchanged byte for byte');
    assert.deepStrictEqual(Object.keys(r.result.mdc), []);
    assert.strictEqual(lineOf(r.result.stamp, 'cursor-rules'), null);
    assert.ok(!r.out.includes('cursor rule written'), r.out);
    assert.strictEqual(after.variables === null || !/"Agents"/.test(after.variables), true, String(after.variables));
});

// ---- Task 11, case 11: a workspace root writes only its own held rules. A rule only a member picked is in the root's store, but its
// text stays with the hook at the root (the spec's non-goal). ----
const MEMBER_RULE = 'typescript-conventions';
const KID_WITH_MEMBER_RULE = `${KID_SEL}rule ${MEMBER_RULE}\n`;
const mdcNamesAt = (dir: string): string[] => (fs.existsSync(path.join(dir, '.cursor', 'rules')) ? fs.readdirSync(path.join(dir, '.cursor', 'rules')).filter((f) => f.endsWith('.mdc')).map((f) => f.slice(0, -4)).sort() : []);
const rootAnswer = (ws: string) => ({ names: mdcNamesAt(ws), sends: cursorStart(ws).includes(headingOf(MEMBER_RULE)), record: Object.keys(recordAt(ws)) });
const recordAt = (dir: string): Record<string, string> =>
    Object.fromEntries((lineOf(readOr(path.join(dir, ...STAMP)) ?? '', 'cursor-rules') ?? '').split(',').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));

test('workspace root: a rule only a member picked gets no .mdc at the root, and the hook keeps sending it there', POSIX_ONLY, () =>
{
    const r = child([
        { act: 'install', args: BOTH },
        { at: 'api', sel: KID_WITH_MEMBER_RULE, before: joinApi, args: BOTH },
        { at: '.', act: 'update', args: BOTH, after: (ws) => rootAnswer(ws) },
    ]);
    const root = r.steps[2] as ReturnType<typeof rootAnswer>;
    assert.ok(root.names.includes('alfred-security'), String(root.names));
    assert.ok(!root.names.includes(MEMBER_RULE), `the root holds a copy of the member's rule: ${root.names}`);
    assert.ok(!root.record.includes(MEMBER_RULE), 'and records it');
    assert.ok(root.sends, 'the hook still sends the member rule at the root');
});

test('workspace root: a recorded copy of a member-only rule is removed at the next update, and the hook then sends its text', POSIX_ONLY, () =>
{
    const r = child([
        { act: 'install', args: BOTH },
        { at: 'api', sel: KID_WITH_MEMBER_RULE, before: joinApi, args: BOTH },
        { at: '.', act: 'update', args: BOTH, before: (ws) =>
        {
            // What an earlier build left: the member's rule written at the root, marked and recorded.
            const text = mdcText(fs.readFileSync(path.join(ws, '.alfred', 'stack', 'rules', `${MEMBER_RULE}.md`), 'utf8'), MEMBER_RULE) as string;
            fs.mkdirSync(path.join(ws, '.cursor', 'rules'), { recursive: true });
            fs.writeFileSync(path.join(ws, '.cursor', 'rules', `${MEMBER_RULE}.mdc`), text);
            const stamp = path.join(ws, ...STAMP);
            const held = fs.readFileSync(stamp, 'utf8');
            fs.writeFileSync(stamp, held.replace(/^cursor-rules: (.*)$/m, (_all, list: string) => `cursor-rules: ${list},${MEMBER_RULE}=${sha256(text)}`));
            assert.ok(cursorStart(ws).includes(headingOf(MEMBER_RULE)) === false, 'set-up: the planted copy stands the root hook down');
        }, after: (ws) => rootAnswer(ws) },
    ]);
    const root = r.steps[2] as ReturnType<typeof rootAnswer>;
    assert.ok(!root.names.includes(MEMBER_RULE), `the copy stays: ${root.names}`);
    assert.ok(!root.record.includes(MEMBER_RULE), 'its record stays');
    assert.ok(root.sends, 'the hook sends the rule\'s text at the root');
    assert.ok(root.names.includes('alfred-security'), 'the root\'s own copies stay');
});

// L1: the installer hands the pass the member-only names (`memberOnly`), so a byte-exact marked copy no record names is removed too.
test('workspace root: an unrecorded byte-exact marked copy of a member-only rule is removed at the next update, and the hook then sends its text', POSIX_ONLY, () =>
{
    const r = child([
        { act: 'install', args: BOTH },
        { at: 'api', sel: KID_WITH_MEMBER_RULE, before: joinApi, args: BOTH },
        { at: '.', act: 'update', args: BOTH, before: (ws) =>
        {
            // A copy an earlier run wrote and a crash or a lost stamp left unrecorded: marked, byte for byte the text this run would write.
            const text = mdcText(fs.readFileSync(path.join(ws, '.alfred', 'stack', 'rules', `${MEMBER_RULE}.md`), 'utf8'), MEMBER_RULE) as string;
            fs.mkdirSync(path.join(ws, '.cursor', 'rules'), { recursive: true });
            fs.writeFileSync(path.join(ws, '.cursor', 'rules', `${MEMBER_RULE}.mdc`), text);
            assert.ok(!(lineOf(readOr(path.join(ws, ...STAMP)) ?? '', 'cursor-rules') ?? '').includes(MEMBER_RULE), 'set-up: no record names the copy');
            assert.ok(!cursorStart(ws).includes(headingOf(MEMBER_RULE)), 'set-up: the planted copy stands the root hook down');
        }, after: (ws) => rootAnswer(ws) },
    ]);
    const root = r.steps[2] as ReturnType<typeof rootAnswer>;
    assert.ok(!root.names.includes(MEMBER_RULE), `the copy stays: ${root.names}`);
    assert.ok(!root.record.includes(MEMBER_RULE), 'the copy is recorded');
    assert.ok(root.sends, 'the hook sends the rule\'s text at the root');
    assert.ok(root.names.includes('alfred-security'), 'the root\'s own copies stay');
});
