// install-store suite, part 'seats' - the setup the parts share is in install-store-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as stamp from '../scripts/install/stamp-command.mts';
import { seedRun, POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { COPY, stampOf, store, claude, lstat, statOf, tree, bare, type EnvVars } from './install-store-fixture.mts';

const UPDATE_ROUTES: [string, EnvVars, string][] = [['plugin', {}, 'library'], ['copy', COPY, 'copy']];
// A settings file the run wrote: the keys this file reads.
interface SettingsFile { permissions?: { deny?: string[] }; skillOverrides?: unknown }
// --- Seats leave the core: every picked seat is a store folder and a link, and no Agent deny row is written. ---
const SEAT_PICKS = 'skill markdown-style\nagent evidence-gatherer\nagent security-auditor\n';
const CORE_LISTING = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.17.0', scope: 'local', enabled: true }]);
const readText = (p: string): string | null => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const jsonOf = (repo: string, name: string): SettingsFile | null => { try { return JSON.parse(fs.readFileSync(path.join(repo, '.claude', name), 'utf8')); } catch { return null; } };
// The read-back's `left_out` list in a --plan-out file: a failure where the file holds none.
const leftOutOf = (file: string): string[] =>
{
    const plan: unknown = JSON.parse(present(readText(file), file));
    assert.ok(typeof plan === 'object' && plan !== null && 'left_out' in plan && Array.isArray(plan.left_out), `${file} holds a left_out list`);
    return plan.left_out.map(String);
};
const denyOf = (repo: string, name: string): string[] => (((jsonOf(repo, name) || {}).permissions || {}).deny || []);
const agentDenies = (repo: string): string[] => ['settings.json', 'settings.local.json'].flatMap((name) => denyOf(repo, name).filter((d) => d.startsWith('Agent(')));
const stampText = (repo: string) => fs.readFileSync(stampOf(repo), 'utf8').replace(/^(#.*|action: .*|installed: .*|installed-ms: .*|sha: .*)$/gm, '');
const stampLine = (repo: string, key: string) => ((new RegExp(`^${key}: (.*)$`, 'm').exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1] || '');
const seatState = (repo: string, name: string) => ({
    link: lstat(claude(repo, 'agents', name)) && (statOf(claude(repo, 'agents', name)).isSymbolicLink() ? fs.readlinkSync(claude(repo, 'agents', name)) : 'real'),
    stored: fs.existsSync(store(repo, 'agents', `${name}/${name}.md`)),
    flat: lstat(claude(repo, 'agents', `${name}.md`)) && fs.readFileSync(claude(repo, 'agents', `${name}.md`), 'utf8'),
});
test('a fresh install writes no Agent deny', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SEAT_PICKS, {
        args: ['--scope', 'local'],
        inspect: (repo) => ({ denies: agentDenies(repo), route: stamp.readSeatsRoute(stampOf(repo)), picked: stampLine(repo, 'picked-agents'),
            seats: ['evidence-gatherer', 'security-auditor', 'wpf-verifier'].map((n) => seatState(repo, n)) }),
    });
    assert.deepStrictEqual(result.denies, [], 'no seat is denied: an unpicked seat has no copy');
    assert.strictEqual(result.route, 'library');
    assert.deepStrictEqual(result.picked.split(',').sort(), ['evidence-gatherer', 'security-auditor'], 'bare names, no @alfred-code home');
    assert.deepStrictEqual(result.seats.map((s) => [s.link, s.stored]), [
        ['../../.alfred/stack/agents/evidence-gatherer', true], ['../../.alfred/stack/agents/security-auditor', true], [null, false]]);
});
test('readSeatsRoute reads library back, and a second update over a library stamp changes nothing', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update', 'update'], SEAT_PICKS, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']], plugins: CORE_LISTING,
        each: (repo) => ({ route: stamp.readSeatsRoute(stampOf(repo)), stamp: stampText(repo), tree: tree(repo), local: jsonOf(repo, 'settings.local.json') }),
    });
    const [first, again, third] = [stepAt(steps, 0), stepAt(steps, 1), stepAt(steps, 2)];
    assert.deepStrictEqual([first.route, again.route, third.route], ['library', 'library', 'library']);
    assert.deepStrictEqual([third.stamp, third.tree, third.local], [again.stamp, again.tree, again.local], 'the second update changes nothing');
    assert.deepStrictEqual([again.stamp, again.tree], [first.stamp, first.tree], 'and the first one kept what the install wrote');
});
// A copy-route install as 3.17.0 wrote it: each picked seat a flat `.claude/agents/<name>.md`, recorded in the ledger at its hash.
const planFlatCopyInstall = (repo: string, edited: string): void =>
{
    const links = stamp.readLinks(stampOf(repo)).filter((e) => !e.path.startsWith('agents/'));
    for (const n of ['evidence-gatherer', 'security-auditor'])
    {
        const text = fs.readFileSync(store(repo, 'agents', `${n}/${n}.md`), 'utf8');
        fs.rmSync(store(repo, 'agents', n), { recursive: true });
        fs.unlinkSync(claude(repo, 'agents', n));
        fs.writeFileSync(claude(repo, 'agents', `${n}.md`), n === edited ? `${text}\nMY EDIT\n` : text);
    }
    stamp.markLine(stampOf(repo), 'links', stamp.linksValue(links));
};
const KEPT_EDITED_SEAT = /^==> {3}agent kept: \.claude\/agents\/security-auditor\.md - edited since it was copied from the store, so it is yours$/gm;
for (const [route, updateEnv, seatsRoute] of UPDATE_ROUTES)
test(`an update from a copy-route stamp on the ${route} route moves each copy at its ledger hash into the store and keeps an edited copy as the user\'s`, POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEAT_PICKS, {
        env: [COPY, updateEnv, updateEnv], args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']], plugins: CORE_LISTING,
        each: (repo, i) =>
        {
            if (i === 0) { planFlatCopyInstall(repo, 'security-auditor'); return null; }
            return { route: stamp.readSeatsRoute(stampOf(repo)), unedited: seatState(repo, 'evidence-gatherer'), edited: seatState(repo, 'security-auditor'), tree: tree(repo), picked: stampLine(repo, 'picked-agents') };
        },
    });
    const [first, again] = [stepAt(steps, 1), stepAt(steps, 2)];
    assert.strictEqual((outAt(outs, 1).match(KEPT_EDITED_SEAT) || []).length, 1, `the edited flat copy is named once as kept:\n${outAt(outs, 1)}`);
    assert.deepStrictEqual(first.picked.split(',').sort(), ['evidence-gatherer'], 'and it is no pick: the others stay');
    assert.strictEqual(first.route, seatsRoute);
    assert.deepStrictEqual([first.unedited.link, first.unedited.stored, first.unedited.flat], ['../../.alfred/stack/agents/evidence-gatherer', true, null], 'the unedited copy moved into the store as a folder and is linked');
    assert.match(present(first.edited.flat, 'the edited copy'), /MY EDIT/, 'the edited copy stays the user\'s, untouched');
    assert.strictEqual(first.edited.link, null, 'and nothing is linked over it');
    assert.match(outAt(outs, 1), /agent moved to a folder: evidence-gatherer$/m);
    assert.ok(!/agent moved to a folder: security-auditor/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.deepStrictEqual(again.tree, first.tree, 'a second update changes nothing');
});
// A plugin-route install as 3.17.0 wrote it: the core carried every seat, one seat picked, another switched off by a deny row.
const planPluginInstall = (repo: string, { deny = [], ledgerDeny = [], scope = 'local' }: { deny?: string[]; ledgerDeny?: string[]; scope?: string } = {}): void =>
{
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    fs.writeFileSync(stampOf(repo), ['version: 3.17.0', 'sha: b5164e63', `scope: ${scope}`, 'hooks-route: plugin', 'seats-route: plugin',
        'picked-skills: ', 'picked-agents: wpf-implementer@alfred-code', 'library-skills: ', 'library-agents: ', 'library-rules: ',
        ...(ledgerDeny.length ? [`managed-deny: ${ledgerDeny.map((r) => `settings.local.json:${r}`).join(',')}`] : []), ''].join('\n'));
    if (scope === 'local') fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/\n');
    fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), `${JSON.stringify({ permissions: { deny } }, null, 2)}\n`);
};
test('an update from a plugin-route stamp keeps every seat that ran and writes it as a linked folder', POSIX_ONLY, () =>
{
    const rows = ['Agent(alfred-code:aspnet-verifier)'];
    const { out, result } = seedRun('update', '', {
        args: ['--installed-only', '--scope', 'local'], plugins: CORE_LISTING, prepare: (repo) => planPluginInstall(repo, { deny: [...rows, 'Bash(rm -rf:*)'], ledgerDeny: rows }),
        inspect: (repo) => ({ ran: seatState(repo, 'wpf-implementer'), denied: seatState(repo, 'aspnet-verifier'), denies: agentDenies(repo), other: denyOf(repo, 'settings.local.json').filter((d) => !d.startsWith('Agent(')),
            route: stamp.readSeatsRoute(stampOf(repo)), picked: stampLine(repo, 'picked-agents') }),
    });
    assert.deepStrictEqual([result.ran.link, result.ran.stored], ['../../.alfred/stack/agents/wpf-implementer', true], out);
    assert.deepStrictEqual([result.denied.link, result.denied.stored, result.denied.flat], [null, false, null], 'the seat the user switched off is absent');
    assert.deepStrictEqual(result.denies, [], 'no Agent deny is left');
    assert.ok(result.other.includes('Bash(rm -rf:*)'), 'the user\'s other rows stay');
    assert.strictEqual(result.route, 'library');
    assert.ok(result.picked.split(',').includes('wpf-implementer') && !result.picked.includes('aspnet-verifier'), `picks = the seats that ran: ${result.picked}`);
    assert.match(out, /settings\.local\.json: agent deny rows removed[^\n]*aspnet-verifier/);
});
test('a deny row naming no shipped or retired seat stays', POSIX_ONLY, () =>
{
    const { result } = seedRun('update', '', {
        args: ['--installed-only', '--scope', 'local'], plugins: CORE_LISTING,
        prepare: (repo) => planPluginInstall(repo, { deny: ['Agent(alfred-code:my-own)', 'Agent(alfred-code:aspnet-verifier)', 'Agent(alfred-code:angular-verifier)', 'Agent(other-plugin:aspnet-verifier)'], ledgerDeny: ['Agent(alfred-code:aspnet-verifier)'] }),
        inspect: (repo) => agentDenies(repo),
    });
    assert.deepStrictEqual(result.sort(), ['Agent(alfred-code:my-own)', 'Agent(other-plugin:aspnet-verifier)'], 'a shipped and a retired seat\'s rows go, ledgered or not; another seat\'s and another plugin\'s stay');
});
test('a user\'s own flat seat file the stamp does not record is kept by an update, not pruned as carried by a plugin', POSIX_ONLY, () =>
{
    const OWN = '---\nname: aspnet-verifier\ndescription: mine\n---\nMY OWN SEAT\n';
    const { out, result } = seedRun('update', '', {
        args: ['--installed-only', '--scope', 'project'], plugins: JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.17.0', scope: 'project', enabled: true }]),
        prepare: (repo) =>
        {
            planPluginInstall(repo, { scope: 'project' });
            fs.mkdirSync(claude(repo, 'agents'), { recursive: true });
            fs.writeFileSync(claude(repo, 'agents', 'aspnet-verifier.md'), OWN);
        },
        inspect: (repo) => ({ mine: readText(claude(repo, 'agents', 'aspnet-verifier.md')), ran: fs.existsSync(claude(repo, 'agents', 'wpf-implementer/wpf-implementer.md')) }),
    });
    assert.strictEqual(result.mine, OWN, `the user's file stays on disk:\n${out}`);
    assert.ok(!/agent pruned[^\n]*aspnet-verifier/.test(out), out);
    assert.ok(result.ran, 'the seat that ran is copied beside it');
});
// A shipped seat's deny row only settings.json holds, at local scope: that run never writes the file, so the row stays - but
// on a library stamp it switches nothing off, so the read-back must not list the seat as left out, and the run says so once.
test('at local scope a seat deny row only settings.json holds is no off-switch on a library stamp, is named once, and the file is left as it was', POSIX_ONLY, () =>
{
    const ROW = 'Agent(alfred-code:aspnet-verifier)';
    const SHARED = `${JSON.stringify({ permissions: { deny: [ROW, 'Bash(rm -rf:*)'] } }, null, 2)}\n`;
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEAT_PICKS, {
        args: [['--scope', 'local'], ['--installed-only', '--scope', 'local'], ['--installed-only', '--scope', 'local', '--print-plan', '--plan-out', 'plan.json']], plugins: CORE_LISTING,
        each: (repo, i) =>
        {
            if (i === 0) { fs.writeFileSync(claude(repo, 'settings.json'), SHARED); return null; }
            return { shared: readText(claude(repo, 'settings.json')), leftOut: i === 2 ? leftOutOf(path.join(repo, 'plan.json')) : null, picked: stampLine(repo, 'picked-agents') };
        },
    });
    const [update, planned] = [stepAt(steps, 1), stepAt(steps, 2)];
    assert.strictEqual(update.shared, SHARED, 'a local run never writes settings.json');
    assert.strictEqual((outAt(outs, 1).match(/settings\.json still holds 1 seat deny row\(s\) \(aspnet-verifier\) that do nothing now/g) || []).length, 1, outAt(outs, 1));
    const leftOut = present(planned.leftOut, 'the plan file\'s left_out');
    assert.ok(!leftOut.includes('agent aspnet-verifier'), `the seat is not read as left out: ${JSON.stringify(leftOut)}`);
    assert.deepStrictEqual(update.picked.split(',').sort(), ['evidence-gatherer', 'security-auditor'], 'the picks come from the stamp');
});
// The copy route twin of the plugin route's `projectFlatSeat`: a user's flat `.claude/agents/<name>.md` of a seat nothing recorded
// is the seat's definition, so a seat picked through `--add` writes no store folder beside it, records none, and names it once.
test('on the copy route a seat added over the user\'s own flat copy writes no store folder and no record, and says it is kept once', POSIX_ONLY, () =>
{
    const OWN = '---\nname: security-auditor\n---\nMY OWN SEAT\n';
    const { outs, steps } = seedRun(['install', 'update', 'update'], 'skill markdown-style\n', {
        env: [COPY, COPY, COPY], args: [['--scope', 'local'], ['--installed-only', '--scope', 'local', '--add', 'agent security-auditor'], ['--installed-only', '--scope', 'local']], plugins: CORE_LISTING,
        each: (repo, i) =>
        {
            if (i === 0) { fs.mkdirSync(claude(repo, 'agents'), { recursive: true }); fs.writeFileSync(claude(repo, 'agents', 'security-auditor.md'), OWN); return null; }
            return { state: seatState(repo, 'security-auditor'), stampText: stampText(repo), storeAgents: fs.existsSync(store(repo, 'agents')) ? fs.readdirSync(store(repo, 'agents')) : [] };
        },
    });
    const [added, again] = [stepAt(steps, 1), stepAt(steps, 2)];
    assert.strictEqual(added.state.flat, OWN, 'the user\'s file is untouched');
    assert.deepStrictEqual([added.state.stored, added.state.link, added.storeAgents], [false, null, []], 'no store folder, no link');
    assert.doesNotMatch(added.stampText, /^(managed-files|library-agents):.*security-auditor/m, 'and no ledger row or library hash records it');
    assert.strictEqual((outAt(outs, 1).match(/^==> {3}agent kept: \.claude\/agents\/security-auditor\.md - edited since it was copied from the store, so it is yours$/gm) || []).length, 1, outAt(outs, 1));
    assert.deepStrictEqual(again.stampText, added.stampText, 'a second update changes no record');
});
