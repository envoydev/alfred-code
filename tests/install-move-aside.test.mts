// D5.2: a user's own copy of a stack name is listed in the plan, kept by a plain run, and taken over only on a
// `--move-aside` yes - with a backup under the data root, nothing deleted and nothing flagged-but-not-own touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hashItem } from '../scripts/install/library.mts';
import { seedRun, POSIX_ONLY, skipWithout, releaseExport, treeHash, outAt, stepAt } from '../scripts/seed-sandbox.mts';

const ROOT = path.join(import.meta.dirname, '..');
const SKILL = 'csharp';
const SEAT = 'security-auditor';
const BASE = 'skill markdown-style\nagent evidence-gatherer\n';
const OWN_SKILL = '---\nname: csharp\ndescription: my own notes\n---\nthe project\'s own words\n';
const OWN_SEAT = `---\nname: ${SEAT}\ndescription: mine\n---\nMY OWN SEAT\n`;
const ADDS = ['--add', `skill ${SKILL}`, '--add', `agent ${SEAT}`];
const ASIDE = ['--move-aside', `skill ${SKILL}`, '--move-aside', `agent ${SEAT}`];
const MY_SETTINGS = { myKey: { keep: 1 }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } };

const claude = (repo: string, ...rest: string[]): string => path.join(repo, '.claude', ...rest);
const lstat = (p: string): fs.Stats | null => fs.lstatSync(p, { throwIfNoEntry: false }) ?? null;
const read = (p: string): string | null => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const backupRoot = (repo: string): string => path.join(repo, '.alfred', 'backup');
const backups = (repo: string): string[] => (lstat(backupRoot(repo)) ? fs.readdirSync(backupRoot(repo)).sort() : []);
const underBackup = (repo: string, ...rest: string[]): string => path.join(backupRoot(repo), backups(repo)[0] ?? 'none', ...rest);
const scopeArgs = (scope: string, rest: string[] = []): string[] => ['--scope', scope, ...rest];

// The project's own copies, as a user lays them: a skill folder, and a seat as a folder (own text) or a flat file.
const layOwn = (repo: string, seat: 'folder' | 'flat' = 'folder'): void =>
{
    fs.mkdirSync(claude(repo, 'skills', SKILL), { recursive: true });
    fs.writeFileSync(claude(repo, 'skills', SKILL, 'SKILL.md'), OWN_SKILL);
    if (seat === 'folder') { fs.mkdirSync(claude(repo, 'agents', SEAT), { recursive: true }); fs.writeFileSync(claude(repo, 'agents', SEAT, `${SEAT}.md`), OWN_SEAT); }
    else { fs.mkdirSync(claude(repo, 'agents'), { recursive: true }); fs.writeFileSync(claude(repo, 'agents', `${SEAT}.md`), OWN_SEAT); }
};
const laySettings = (repo: string): void => { fs.mkdirSync(claude(repo), { recursive: true }); fs.writeFileSync(claude(repo, 'settings.json'), JSON.stringify(MY_SETTINGS, null, 2)); };
const planOf = (repo: string): { own_copies: { kind: string; name: string }[] } => JSON.parse(fs.readFileSync(path.join(path.dirname(repo), 'plan.json'), 'utf8'));
const planArgs = (repo: string): string[] => ['--installed-only', '--print-plan', '--plan-out', path.join(path.dirname(repo), 'plan.json'), ...ADDS];

for (const scope of ['project', 'local'])
{
    test(`${scope} scope: own copies are listed by --print-plan and kept by a plain update`, POSIX_ONLY, () =>
    {
        const { outs, result } = seedRun(['install', 'update', 'update'], BASE, {
            args: [scopeArgs(scope), (repo) => scopeArgs(scope, planArgs(repo)), scopeArgs(scope, ['--installed-only', ...ADDS])],
            each: (repo, i) => { if (i === 0) layOwn(repo); return null; },
            inspect: (repo) => ({ plan: planOf(repo), skill: read(claude(repo, 'skills', SKILL, 'SKILL.md')), seat: read(claude(repo, 'agents', SEAT, `${SEAT}.md`)), backups: backups(repo) }),
        });
        const names = result.plan.own_copies.map((e) => `${e.kind} ${e.name}`).sort();
        assert.deepEqual(names, [`agent ${SEAT}`, `skill ${SKILL}`], 'the plan lists both');
        assert.equal(result.skill, OWN_SKILL, 'the user\'s skill is unchanged');
        assert.equal(result.seat, OWN_SEAT, 'the user\'s seat is unchanged');
        assert.deepEqual(result.backups, [], 'a plain run backs nothing up');
        assert.doesNotMatch(outAt(outs, 2), /moved aside/);
        if (scope === 'project')
        {
            assert.match(outAt(outs, 2), new RegExp(`!! skill kept: ${SKILL} - a project skill of that name`));
            assert.match(outAt(outs, 2), new RegExp(`!! agent kept: ${SEAT}\\.md - a project seat of that name`));
        }
        else
        {
            assert.match(outAt(outs, 2), new RegExp(`!! link skipped: \\.claude/skills/${SKILL} - a real folder or file of that name is yours`));
            assert.match(outAt(outs, 2), new RegExp(`!! link skipped: \\.claude/agents/${SEAT} - a real folder or file of that name is yours`));
        }
    });

    test(`${scope} scope: --move-aside moves each, backs up the bytes and links or copies the maintained ones`, POSIX_ONLY, () =>
    {
        const { outs, result } = seedRun(['install', 'update'], BASE, {
            args: [scopeArgs(scope), scopeArgs(scope, ['--installed-only', ...ADDS, ...ASIDE])],
            prepare: (repo) => laySettings(repo),
            each: (repo, i) => { if (i === 0) layOwn(repo); return null; },
            inspect: (repo) => ({
                dates: backups(repo), settings: read(claude(repo, 'settings.json')),
                skill: read(claude(repo, 'skills', SKILL, 'SKILL.md')), seat: read(claude(repo, 'agents', SEAT, `${SEAT}.md`)),
                skillLink: lstat(claude(repo, 'skills', SKILL))?.isSymbolicLink(), seatLink: lstat(claude(repo, 'agents', SEAT))?.isSymbolicLink(),
                bakSkill: read(underBackup(repo, 'skill', SKILL, 'SKILL.md')), bakSeat: read(underBackup(repo, 'agent', SEAT, `${SEAT}.md`)),
                claudeHasBackup: fs.readdirSync(claude(repo)).some((n) => /backup/.test(n)),
            }),
        });
        const out = outAt(outs, 1);
        assert.equal(result.dates.length, 1, 'one dated folder');
        assert.equal(result.bakSkill, OWN_SKILL, 'the skill bytes are in the backup');
        assert.equal(result.bakSeat, OWN_SEAT, 'the seat bytes are in the backup');
        assert.ok(result.skill && result.skill !== OWN_SKILL && /csharp/.test(result.skill), 'the stack\'s skill is in place');
        assert.ok(result.seat && result.seat !== OWN_SEAT, 'the stack\'s seat is in place');
        assert.equal(result.skillLink, scope === 'local', `a link at local scope, a copy at project scope\n${out}`);
        assert.equal(result.seatLink, scope === 'local');
        assert.match(out, new RegExp(`moved aside: skill ${SKILL} -> \\.alfred/backup/\\d{4}-\\d{2}-\\d{2}/skill/${SKILL}\\n`));
        assert.match(out, new RegExp(`moved aside: agent ${SEAT} -> \\.alfred/backup/\\d{4}-\\d{2}-\\d{2}/agent/${SEAT}\\n`));
        assert.match(out, /backup: \.alfred\/backup\/\d{4}-\d{2}-\d{2} - remove it with: node -e "require\('fs'\)\.rmSync\('\.alfred\/backup\/\d{4}-\d{2}-\d{2}',\{recursive:true\}\)"/);
        assert.equal(out.match(/^==> backup: /gm)?.length, 1, 'the backup line is said once');
        assert.match(out, /report: \.: added 2 \(.*\), updated 0, removed 0, kept, yours 0\n/, 'the report keeps nothing as the user\'s');
        assert.equal(result.claudeHasBackup, false, 'nothing lands under .claude');
        assert.deepEqual(JSON.parse(result.settings ?? '{}'), MY_SETTINGS, 'the user\'s settings key and hook entry are as they were');
    });

    test(`${scope} scope: a re-run after a move has nothing left to move and changes nothing`, POSIX_ONLY, () =>
    {
        const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], BASE, {
            args: [scopeArgs(scope), scopeArgs(scope, ['--installed-only', ...ADDS, ...ASIDE]), scopeArgs(scope, ['--installed-only', ...ADDS, ...ASIDE]), scopeArgs(scope, ['--installed-only'])],
            each: (repo, i) => { if (i === 0) layOwn(repo); return i >= 1 ? treeHash(repo) : null; },
        });
        assert.doesNotMatch(outAt(outs, 2), /moved aside/, outAt(outs, 2));
        assert.match(outAt(outs, 2), new RegExp(`move-aside: skill ${SKILL} - not your own copy now, left as it is`));
        assert.match(outAt(outs, 2), new RegExp(`move-aside: agent ${SEAT} - not your own copy now, left as it is`));
        assert.equal(stepAt(steps, 2), stepAt(steps, 1), 'a second run changes nothing');
        assert.equal(stepAt(steps, 3), stepAt(steps, 1), 'a run with no flag changes nothing');
    });
}

test('local scope: a second move the same day goes to <name>-2 and overwrites nothing', POSIX_ONLY, () =>
{
    const args = scopeArgs('local', ['--installed-only', ...ADDS, ...ASIDE]);
    const { outs, result } = seedRun(['install', 'update', 'update'], BASE, {
        args: [scopeArgs('local'), args, args],
        each: (repo, i) =>
        {
            if (i === 0) layOwn(repo);
            if (i === 1) { fs.rmSync(claude(repo, 'skills', SKILL)); fs.mkdirSync(claude(repo, 'skills', SKILL)); fs.writeFileSync(claude(repo, 'skills', SKILL, 'SKILL.md'), `${OWN_SKILL}second\n`); }
            return null;
        },
        inspect: (repo) => ({ first: read(underBackup(repo, 'skill', SKILL, 'SKILL.md')), second: read(underBackup(repo, 'skill', `${SKILL}-2`, 'SKILL.md')), dates: backups(repo) }),
    });
    assert.equal(result.first, OWN_SKILL, 'the first backup is untouched');
    assert.equal(result.second, `${OWN_SKILL}second\n`, 'the second goes beside it');
    assert.equal(result.dates.length, 1);
    assert.match(outAt(outs, 2), new RegExp(`moved aside: skill ${SKILL} -> \\.alfred/backup/[\\d-]+/skill/${SKILL}-2\\n`));
});

test('a stale flag moves nothing: a skill the stamp records and a name the run does not install', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update'], BASE, {
        args: [scopeArgs('local'), scopeArgs('local', ['--installed-only', '--move-aside', 'skill markdown-style', '--move-aside', `skill ${SKILL}`, '--move-aside', 'rule alfred-unknown', '--move-aside', 'hook guard-unknown'])],
        each: (repo, i) => { if (i === 0) layOwn(repo); return null; },
        inspect: (repo) => ({ tree: treeHash(repo), ownSkill: read(claude(repo, 'skills', SKILL, 'SKILL.md')), backups: backups(repo), md: lstat(claude(repo, 'skills', 'markdown-style'))?.isSymbolicLink() }),
    });
    const out = outAt(outs, 1);
    assert.match(out, /move-aside: skill markdown-style - not your own copy now, left as it is/);
    assert.match(out, new RegExp(`move-aside: skill ${SKILL} - .*left as it is`), 'an own copy this run does not install stays too');
    assert.match(out, /move-aside: rule alfred-unknown - not your own copy now, left as it is/);
    assert.match(out, /move-aside: hook guard-unknown - not your own copy now, left as it is/);
    assert.equal(result.ownSkill, OWN_SKILL);
    assert.deepEqual(result.backups, []);
    assert.equal(result.md, true, 'the maintained link stays');
});

test('project scope: a flat own seat file moves to the backup as a file and the stack\'s folder takes its place', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], BASE, {
        args: [scopeArgs('project'), scopeArgs('project', ['--installed-only', '--add', `agent ${SEAT}`]), scopeArgs('project', ['--installed-only', '--add', `agent ${SEAT}`, '--move-aside', `agent ${SEAT}`])],
        each: (repo, i) => { if (i === 0) layOwn(repo, 'flat'); return null; },
        inspect: (repo) => ({ flat: lstat(claude(repo, 'agents', `${SEAT}.md`)), folder: read(claude(repo, 'agents', SEAT, `${SEAT}.md`)), bak: read(underBackup(repo, 'agent', `${SEAT}.md`)) }),
    });
    assert.match(outAt(outs, 2), new RegExp(`moved aside: agent ${SEAT} -> \\.alfred/backup/[\\d-]+/agent/${SEAT}\\.md\\n`), outAt(outs, 2));
    assert.equal(result.bak, OWN_SEAT);
    assert.equal(result.flat, null, 'the flat file is gone from .claude/agents');
    assert.ok(result.folder && result.folder !== OWN_SEAT, 'the stack\'s seat folder is installed');
});

test('local scope: a real folder where a stack link was, listed in the stamp, is own and moves aside', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], `${BASE}skill ${SKILL}\n`, {
        args: [scopeArgs('local'), scopeArgs('local', ['--installed-only']), scopeArgs('local', ['--installed-only', '--move-aside', `skill ${SKILL}`])],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.rmSync(claude(repo, 'skills', SKILL), { recursive: true, force: true });
            fs.mkdirSync(claude(repo, 'skills', SKILL));
            fs.writeFileSync(claude(repo, 'skills', SKILL, 'SKILL.md'), OWN_SKILL);
            return null;
        },
        inspect: (repo) => ({ link: lstat(claude(repo, 'skills', SKILL))?.isSymbolicLink(), bak: read(underBackup(repo, 'skill', SKILL, 'SKILL.md')) }),
    });
    assert.match(outAt(outs, 1), /link skipped: \.claude\/skills\/csharp - a real folder or file of that name is yours/);
    assert.equal(result.bak, OWN_SKILL);
    assert.equal(result.link, true, `the maintained skill is linked\n${outAt(outs, 2)}`);
});

const OLDER = 'v3.26.0';
test(`an update over a ${OLDER} install keeps own copies, then moves them aside on the flag`, skipWithout(OLDER), () =>
{
    const old = releaseExport(OLDER) as string;
    const seed = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
    const { outs, steps, result } = seedRun(['install', 'update', 'update'], BASE, {
        seed: [seed(old), seed(ROOT), seed(ROOT)], source: [old, ROOT, ROOT],
        args: [scopeArgs('local'), scopeArgs('local', ['--installed-only', ...ADDS]), scopeArgs('local', ['--installed-only', ...ADDS, ...ASIDE])],
        each: (repo, i) => { if (i === 0) layOwn(repo, 'flat'); return i === 1 ? { skill: read(claude(repo, 'skills', SKILL, 'SKILL.md')), seat: read(claude(repo, 'agents', `${SEAT}.md`)) } : null; },
        inspect: (repo) => ({ skill: read(claude(repo, 'skills', SKILL, 'SKILL.md')), bakSkill: read(underBackup(repo, 'skill', SKILL, 'SKILL.md')), bakSeat: read(underBackup(repo, 'agent', `${SEAT}.md`)) }),
    });
    assert.deepEqual(stepAt(steps, 1), { skill: OWN_SKILL, seat: OWN_SEAT }, `the first run on this tree keeps both as they are\n${outAt(outs, 1)}`);
    assert.equal(result.bakSkill, OWN_SKILL);
    assert.equal(result.bakSeat, OWN_SEAT);
    assert.ok(result.skill !== OWN_SKILL, 'the stack\'s skill is in place');
});

test('fresh install: own copies laid before any stamp are kept, then a second run with the flag moves them', POSIX_ONLY, () =>
{
    const picks = `${BASE}skill ${SKILL}\nagent ${SEAT}\n`;
    const { outs, steps, result } = seedRun(['install', 'update'], picks, {
        args: [scopeArgs('project'), scopeArgs('project', ['--installed-only', ...ADDS, ...ASIDE])],
        prepare: (repo) => layOwn(repo, 'flat'),
        each: (repo, i) => (i === 0 ? { skill: read(claude(repo, 'skills', SKILL, 'SKILL.md')), seat: read(claude(repo, 'agents', `${SEAT}.md`)), backups: backups(repo) } : null),
        inspect: (repo) => ({ skill: read(claude(repo, 'skills', SKILL, 'SKILL.md')), bakSkill: read(underBackup(repo, 'skill', SKILL, 'SKILL.md')), bakSeat: read(underBackup(repo, 'agent', `${SEAT}.md`)) }),
    });
    assert.deepEqual(stepAt(steps, 0), { skill: OWN_SKILL, seat: OWN_SEAT, backups: [] }, `a fresh install keeps both\n${outAt(outs, 0)}`);
    assert.equal(result.bakSkill, OWN_SKILL);
    assert.equal(result.bakSeat, OWN_SEAT);
    assert.ok(result.skill !== OWN_SKILL && /csharp/.test(result.skill ?? ''), 'the stack\'s skill is in place');
});

// D5.4: a copy under a retired name that the stamp does not record is kept as the project's own, and the flag takes it too. Its
// item is not in the run's lists - nothing replaces it - so the run installs nothing under that name and the move still holds.
const RETIRED_SKILL = 'frontend';
const RETIRED_HOOK = 'monitor-session.js';
const RETIRED_RULE = 'baseline-agents-skills.md';
const OWN_HOOK = '// the project\'s own hook\n';
const OWN_RULE = 'the project\'s own rule\n';
const layRetired = (repo: string): void =>
{
    fs.mkdirSync(claude(repo, 'skills', RETIRED_SKILL), { recursive: true });
    fs.writeFileSync(claude(repo, 'skills', RETIRED_SKILL, 'SKILL.md'), OWN_SKILL);
    fs.mkdirSync(claude(repo, 'hooks'), { recursive: true });
    fs.writeFileSync(claude(repo, 'hooks', RETIRED_HOOK), OWN_HOOK);
    fs.mkdirSync(claude(repo, 'rules'), { recursive: true });
    fs.writeFileSync(claude(repo, 'rules', RETIRED_RULE), OWN_RULE);
};

test('--move-aside moves a kept retired copy', POSIX_ONLY, () =>
{
    const flags = ['--move-aside', `skill ${RETIRED_SKILL}`, '--move-aside', `hook ${RETIRED_HOOK}`, '--move-aside', `rule ${RETIRED_RULE}`];
    const { outs, result } = seedRun(['install', 'update', 'update'], BASE, {
        args: [scopeArgs('project'), scopeArgs('project', ['--installed-only']), scopeArgs('project', ['--installed-only', ...flags])],
        each: (repo, i) => { if (i === 0) layRetired(repo); return i === 1 ? { skill: read(claude(repo, 'skills', RETIRED_SKILL, 'SKILL.md')), hook: read(claude(repo, 'hooks', RETIRED_HOOK)) } : null; },
        inspect: (repo) => ({
            skill: lstat(claude(repo, 'skills', RETIRED_SKILL)), hook: lstat(claude(repo, 'hooks', RETIRED_HOOK)), rule: lstat(claude(repo, 'rules', RETIRED_RULE)),
            bakSkill: read(underBackup(repo, 'skill', RETIRED_SKILL, 'SKILL.md')), bakHook: read(underBackup(repo, 'hook', RETIRED_HOOK)), bakRule: read(underBackup(repo, 'rule', RETIRED_RULE)),
        }),
    });
    const first = outAt(outs, 1);
    assert.match(first, new RegExp(`!! skill kept: ${RETIRED_SKILL} - retired upstream, but the stamp does not record it`), `the plain run keeps and names it\n${first}`);
    assert.match(first, new RegExp(`!! hook kept: ${RETIRED_HOOK} - retired upstream, but the stamp does not record it`));
    const out = outAt(outs, 2);
    assert.equal(result.bakSkill, OWN_SKILL, 'the skill bytes are in the backup');
    assert.equal(result.bakHook, OWN_HOOK, 'the hook bytes are in the backup');
    assert.equal(result.bakRule, OWN_RULE, 'the rule bytes are in the backup');
    assert.equal(result.skill, null, 'the retired skill is gone from .claude');
    assert.equal(result.hook, null);
    assert.equal(result.rule, null);
    assert.match(out, new RegExp(`moved aside: skill ${RETIRED_SKILL} -> \\.alfred/backup/[\\d-]+/skill/${RETIRED_SKILL}\\n`), out);
    assert.match(out, new RegExp(`moved aside: hook ${RETIRED_HOOK} -> \\.alfred/backup/[\\d-]+/hook/${RETIRED_HOOK}\\n`), out);
    assert.doesNotMatch(out, /kept: (frontend|monitor-session)/, 'nothing is kept once it is moved');
});

// Deferred minor (prompt-closable, task 4): a retired hook or rule that git tracks is the project's own commit. The prune kept it with the
// `!! ... the stamp does not record it` line, so the close counted it in `retired-kept:` and offered a move, and the move then said 'not
// your own copy now' - an offer that did nothing. A tracked copy is now kept the way a tracked skill or seat is: named, never offered.
test('a retired hook or rule git tracks is kept without the move-aside offer line, an untracked one still gets it', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update'], BASE, {
        args: [scopeArgs('project'), scopeArgs('project', ['--installed-only'])],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            layRetired(repo);
            // A plain `git add` of two files: it runs no hook, so the paths are named on their own line - the hook-suite discovery
            // (hook-prelude-setup.test.mts) reads a spawn call that names a hooks folder as a suite that runs one.
            const tracked = [`.claude/hooks/${RETIRED_HOOK}`, `.claude/rules/${RETIRED_RULE}`];
            const added = spawnSync('git', ['add', '-f', '--', ...tracked], { cwd: repo, encoding: 'utf8' });
            assert.equal(added.status, 0, added.stderr);
            return null;
        },
        inspect: (repo) => ({ hook: read(claude(repo, 'hooks', RETIRED_HOOK)), rule: read(claude(repo, 'rules', RETIRED_RULE)), skill: read(claude(repo, 'skills', RETIRED_SKILL, 'SKILL.md')) }),
    });
    const out = outAt(outs, 1);
    assert.equal(result.hook, OWN_HOOK, 'the tracked hook stays');
    assert.equal(result.rule, OWN_RULE, 'the tracked rule stays');
    assert.doesNotMatch(out, new RegExp(`!! hook kept: ${RETIRED_HOOK} - retired upstream, but the stamp does not record it`), `a tracked hook is no move-aside offer\n${out}`);
    assert.doesNotMatch(out, new RegExp(`!! rule kept: ${RETIRED_RULE} - retired upstream, but the stamp does not record it`), `a tracked rule is no move-aside offer\n${out}`);
    assert.match(out, new RegExp(`hook kept \\(retired upstream, tracked in git\\): ${RETIRED_HOOK}`), out);
    assert.match(out, new RegExp(`rule kept \\(retired upstream, tracked in git\\): ${RETIRED_RULE}`), out);
    assert.match(out, new RegExp(`!! skill kept: ${RETIRED_SKILL} - retired upstream, but the stamp does not record it`), 'an untracked copy keeps the offer line');
});

test('a retired copy the stamp records is pruned as today, never moved', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update'], BASE, {
        args: [scopeArgs('project'), scopeArgs('project', ['--installed-only', '--move-aside', `skill ${RETIRED_SKILL}`])],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            layRetired(repo);
            const stamp = claude(repo, 'alfred-code.stamp');
            // The stamp's library-skills line, with the retired copy recorded at its hash: the stack wrote it.
            const row = `${RETIRED_SKILL}=${hashItem(claude(repo, 'skills', RETIRED_SKILL))}`;
            const text = fs.readFileSync(stamp, 'utf8');
            fs.writeFileSync(stamp, /^library-skills: /m.test(text) ? text.replace(/^library-skills: (.*)$/m, (_l, rest: string) => `library-skills: ${rest ? `${rest},` : ''}${row}`) : `${text.replace(/\n*$/, '\n')}library-skills: ${row}\n`);
            return null;
        },
        inspect: (repo) => ({ skill: lstat(claude(repo, 'skills', RETIRED_SKILL)), backups: backups(repo) }),
    });
    const out = outAt(outs, 1);
    assert.match(out, new RegExp(`skill pruned \\(retired upstream\\): ${RETIRED_SKILL}`), out);
    assert.equal(result.skill, null, 'the recorded copy is pruned');
    assert.deepEqual(result.backups, [], 'nothing is moved aside');
    assert.match(out, new RegExp(`move-aside: skill ${RETIRED_SKILL} - not your own copy now, left as it is`));
});
