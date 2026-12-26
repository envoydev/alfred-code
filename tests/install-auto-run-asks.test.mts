// install-auto-run-asks.test.mts - an update over a real v3.28.0 install (update-command rule: the change is skill text and hook
// code, so the proof is that it reaches the install). The two skill copies take the new text, a wait parked for its wording alone
// says how a design choice is asked, a second update changes nothing, and a hand-edited copy is named and replaced. The hook runs
// from this tree, as the plugin serves it. Synthetic data only; no tag, no run.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { releaseExport, seedRun, skipWithout, treeHash, outAt } from '../scripts/seed-sandbox.mts';
import { WAIT_DESIGN_HINT } from '../stack/hooks/guard-stop-contract-ask-constants.mts';
import { autoStamp } from './auto-run-fixture.mts';
import { decision, parkText, q, reason, send, typedAgo, type Project } from './auto-run-asks-fixture.mts';

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill mode-auto-run\nskill capture-preferences\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const NOTE = '<!-- my note -->';
const PREFIXLESS = "A design or product choice is asked without the 'waits for you:' prefix";
const DESIGN_WAIT = 'waits for you: a design choice. Which layout?';
const BARE_WAIT = 'waits for you: go on?';
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
// The `over(scope)` shape of install-variables-convert.test.mts: the 3.28.0 install from its own export, then `updates` runs of this tree's installer.
const over = (scope: string, updates: number) =>
{
    const old = releaseExport('v3.28.0') ?? ROOT;
    return {
        plugins: PLUGINS, seed: [installerOf(old), ...Array<string>(updates).fill(installerOf(ROOT))], source: [old, ...Array<string>(updates).fill(ROOT)],
        args: [['--scope', scope], ...Array.from({ length: updates }, () => ['--scope', scope, '--installed-only'])],
    };
};
const skillFile = (repo: string, name: string): string => path.join(repo, '.claude', 'skills', name, 'SKILL.md');
// A sentence of a skill may wrap: it is compared with every run of white space as one space.
const flat = (file: string): string => fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');

// One AskUserQuestion at this tree's stop contract, in the seeded project, under a live auto-run stamp and a user who typed a minute ago.
function parked(repo: string, sid: string, question: string): { verdict: unknown; why: string }
{
    const approvals = path.join(repo, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    const project: Project = { root: repo, gate: path.join(approvals, 'APPROVAL'), blocks: path.join(repo, '.alfred', 'statistics', 'hook-blocks'), logDir: path.join(path.dirname(repo), 'hook-log') };
    autoStamp(project, sid);
    const run = send(project, sid, [q(question, ['Flat (Recommended)', 'Nested'])], typedAgo());
    return { verdict: decision(run), why: reason(run) };
}

interface Step { auto: string; prefs: string; hash?: string; design?: { verdict: unknown; why: string }; bare?: { verdict: unknown; why: string } }

for (const scope of ['project', 'local'])
{
    test(`update over v3.28.0: the skill copies take the new text, the stop contract hints a parked design wait, and a re-run changes nothing (${scope} scope)`, skipWithout('v3.28.0'), () =>
    {
        const { steps, outs } = seedRun<null, Step>(['install', 'update', 'update'], SEL, {
            ...over(scope, 2),
            each: (repo, step): Step =>
            {
                const texts = { auto: flat(skillFile(repo, 'mode-auto-run')), prefs: flat(skillFile(repo, 'capture-preferences')) };
                // The hash is read before the asks below write their stamp and ledger into the project.
                if (step === 2) return { ...texts, hash: treeHash(repo) };
                if (step === 0) return texts;
                const hash = treeHash(repo);
                // One session id per ask and per sandbox: the hook remembers a session's asks in the temp folder and answers a repeat in other words.
                const sandbox = path.basename(path.dirname(repo));
                const design = parked(repo, `design-${sandbox}`, DESIGN_WAIT);
                const bare = parked(repo, `bare-${sandbox}`, BARE_WAIT);
                // The asks' own files are taken out again, so the second update starts from what the first one left.
                fs.rmSync(path.join(repo, '.alfred', 'state', 'approvals', 'APPROVAL'), { force: true });
                fs.rmSync(path.join(repo, '.alfred', 'statistics', 'hook-blocks'), { recursive: true, force: true });
                return { ...texts, hash, design, bare };
            },
        });
        const [before, after, again] = steps as [Step, Step, Step];
        assert.ok(!before.auto.includes('asked without the'), 'the 3.28.0 mode-auto-run copy has no such sentence');
        assert.ok(before.prefs.includes("'waits for you: <reason>'"), 'the 3.28.0 capture-preferences copy holds the free reason');
        assert.ok(after.auto.includes(PREFIXLESS), outs[1]);
        assert.ok(after.prefs.includes("'waits for you: a standing rule.'"), outs[1]);
        assert.ok(!after.prefs.includes('<reason>'), 'the free reason is gone');
        assert.deepStrictEqual(after.design, { verdict: 'deny', why: `${parkText(DESIGN_WAIT)} ${WAIT_DESIGN_HINT}` });
        assert.deepStrictEqual(after.bare, { verdict: 'deny', why: parkText(BARE_WAIT) }, 'a wait that states no design reason carries no hint');
        assert.strictEqual(again.hash, after.hash, `a second update changes nothing:\n${outs[2]}`);
    });

    test(`update over v3.28.0: a hand-edited skill copy is named and takes the new text (${scope} scope)`, skipWithout('v3.28.0'), () =>
    {
        const { steps, outs } = seedRun<null, string>(['install', 'update'], SEL, {
            ...over(scope, 1),
            each: (repo, step): string =>
            {
                const file = skillFile(repo, 'mode-auto-run');
                if (step === 0) fs.appendFileSync(file, `${NOTE}\n`);
                return flat(file);
            },
        });
        assert.ok(steps[0]?.includes(NOTE), 'the note was added to the 3.28.0 copy');
        assert.ok(steps[1]?.includes(PREFIXLESS), outAt(outs, 1));
        assert.ok(!steps[1]?.includes(NOTE), 'the note is gone');
        assert.match(outAt(outs, 1), /overwriting a hand-edited copy: skill mode-auto-run/);
    });
}
