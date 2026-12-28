// The 3.19.6 G1 seed line (a push the user did not ask for still waits) was reworded after that release. An install that
// took the 3.19.6 seed holds its G1 text, so restoreLocked must read it as an earlier seed and update it, never as a user
// edit. Each test starts from the old state and ends in the new one.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

import * as docs from '../scripts/install/docs.mts';
import * as selection from '../scripts/install/selection.mts';
import { seedGitPreferences } from '../scripts/install/docs-shipped.mts';
import { parseSections } from '../stack/skills/capture-preferences/scripts/preferences-command.mts';

isolateHookSuite();

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-git-seed-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const PREFS = '.alfred/docs/preferences';
const FILE = `${PREFS}/GIT-PREFERENCES.md`;
const SEED_3196 = () => fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'install', 'git-seed-3.19.6.md'), 'utf8').replace(/__TODAY__/g, '2026-11-26');
const CURRENT = () => fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'references', 'git-seed.md'), 'utf8');
const NEW_CLAUSE = /unless the user's typed words in this exchange asked for that push or publish, a go-ahead to it included/;

let seq = 0;
function project(body: string): string
{
    const root = path.join(TMP, `p-${seq++}`);
    fs.mkdirSync(path.join(root, PREFS), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: root });
    fs.writeFileSync(path.join(root, FILE), body);
    return root;
}
interface DomainsOptions { projectRoot: string; docsPath: string; rules: string[]; instructions: string[]; log: (message: string) => void }
const migrateDocsDomains = docs.migrateDocsDomains as (options: DomainsOptions) => ReturnType<typeof docs.migrateDocsDomains>;
const run = (root: string, log: (message: string) => void = () => {}) => migrateDocsDomains({ projectRoot: root, docsPath: '.alfred/docs', rules: selection.generatedRules(root), instructions: selection.instructionFiles(root), log });
const read = (root: string): string => fs.readFileSync(path.join(root, FILE), 'utf8');
const g1Rule = (text: string): string => (/^## G1 [^\n]*\n(?:[^\n]*\n)*?- Rule: ([^\n]*)/m.exec(text) as RegExpExecArray)[1] as string;

test('the 3.19.6 seed file is the text the release shipped, with the old G1 line and no push clause', () =>
{
    const old = SEED_3196();
    assert.doesNotMatch(old, NEW_CLAUSE);
    assert.match(old, /a push or publish still waits for the user\./);
    assert.match(CURRENT(), NEW_CLAUSE, 'the current seed carries the new clause');
});

test('an update over the 3.19.6 G1 entry writes the new line and names it updated, not restored', () =>
{
    const root = project(SEED_3196());
    const logs: string[] = [];
    const out = run(root, (m: string) => logs.push(m));
    assert.match(g1Rule(read(root)), NEW_CLAUSE);
    assert.match(out.preferences.git, /updated consent/);
    assert.doesNotMatch(out.preferences.git, /restored/);
    assert.ok(logs.some((m) => /updated the locked 'consent' entry \(G1\) to this release's text/.test(m)), logs.join(' | '));
    assert.ok(!logs.some((m) => /restored the locked|!!/.test(m)), logs.join(' | '));
});

test('an edited G1 entry is restored as an edited locked entry is today, with the edit named', () =>
{
    const edited = SEED_3196().replace('Do NOT commit or push until', 'My own words: wait to commit or push until');
    assert.notStrictEqual(edited, SEED_3196());
    const root = project(edited);
    const logs: string[] = [];
    const out = run(root, (m: string) => logs.push(m));
    assert.match(out.preferences.git, /restored consent/);
    assert.doesNotMatch(out.preferences.git, /updated consent/);
    assert.match(g1Rule(read(root)), NEW_CLAUSE);
    assert.ok(logs.some((m) => /restored the locked 'consent' entry \(G1\) from the seed; it read: Rule: My own words: wait to commit/.test(m)), logs.join(' | '));
});

test('a second update over the 3.19.6 doc changes nothing', () =>
{
    const root = project(SEED_3196());
    run(root);
    const first = read(root);
    const logs: string[] = [];
    assert.strictEqual(run(root, (m: string) => logs.push(m)).preferences.git, 'present');
    assert.strictEqual(read(root), first);
    assert.ok(!logs.some((m) => /updated|restored/.test(m)), logs.join(' | '));
});

test('an update over the 3.28.0 G1 entry writes the auto-run line and names it updated, not restored', () =>
{
    const old = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'install', 'git-seed-3.28.0.md'), 'utf8').replace(/__TODAY__/g, '2026-12-20');
    assert.match(g1Rule(old), /the run's pick of the local commit is that word/);
    const root = project(old);
    const logs: string[] = [];
    const out = run(root, (m: string) => logs.push(m));
    assert.match(g1Rule(read(root)), /Under auto-run no pick of the run's is that word/);
    assert.match(out.preferences.git, /updated consent/);
    assert.doesNotMatch(out.preferences.git, /restored/);
    assert.ok(!logs.some((m) => /restored the locked|!!/.test(m)), logs.join(' | '));
    const first = read(root);
    assert.strictEqual(run(root).preferences.git, 'present');
    assert.strictEqual(read(root), first);
});

// NO LINE THE USER WROTE IS DROPPED SILENTLY. The five fields are the stack's to restore; every other line of an entry, a
// title of the user's own and a `# ` section below an entry stay, on a locked entry and on one whose lock is gone.
const PREFS_CLI = path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'preferences.js');
const released = (version: string): string => fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'install', `git-seed-${version}.md`), 'utf8').replace(/__TODAY__/g, '2026-12-20').replace(/\r\n/g, '\n');
const current = (): string => CURRENT().replace(/\r\n/g, '\n').replace(/__TODAY__/g, '2026-12-20');
const SEED_KEYS = ['attribution', 'checkpoint', 'checks', 'consent', 'safety'];
const FENCE_LINE = '```sh';

// `user`: the lines the user wrote. `keys`: the locked keys the updated doc holds, the seed's five unless said; 'missing'
// where an open fence may keep some out.
interface Input { name: string, edit: (doc: string, locked: boolean) => string, user: string[], keys?: ((locked: boolean) => string[]) | 'missing' }

// `add` under the G1 line that starts with `at`.
const under = (at: string, add: string) => (doc: string): string =>
{
    const from = doc.indexOf('\n## G1 ');
    const start = doc.indexOf(`\n${at}`, from) + 1;
    const end = doc.indexOf('\n', start) + 1;
    assert.ok(from >= 0 && start > 0, at);
    return `${doc.slice(0, end)}${add}\n${doc.slice(end)}`;
};
const beforeG2 = (add: string) => (doc: string): string => doc.replace(/\n(?=## G3 )/, () => `\n${add}\n\n`);
const atEnd = (add: string) => (doc: string): string => `${doc.trimEnd()}\n\n${add}\n`;
const linesOf = (text: string): string[] => text.split('\n').filter((l) => l.trim());

function inputs(): Input[]
{
    const note = '- Note: ask me on Fridays';
    const out: Input[] = [];
    const add = (name: string, edit: (doc: string) => string, text: string, keys?: Input['keys']): void => { out.push({ name, edit, user: linesOf(text), ...(keys ? { keys } : {}) }); };
    for (const at of ['## G1', '<!-- id', '<!-- locked', '- Rule', '- Scope', '- Why']) add(`a note under ${at}`, under(at, note), note);
    const paragraph = 'Also never on a Friday.\n\nNor on a Monday.';
    add('a paragraph', under('- Why', `\n${paragraph}`), paragraph);
    const mine = '### Mine\n\nmy own step\n\n- and a second paragraph';
    add('a ### block', under('- Why', `\n${mine}`), mine);
    const fence = '```sh\n# not a heading\n\n## nor this one\n- Rule: quoted\ngit status\n```';
    add('a fenced block', under('- Rule', fence), fence);
    const section = '# My section\n\nkeep me\n\nand me';
    add('a # section after a middle entry', beforeG2(section), section);
    add('a # section after the last entry', atEnd(section), section);
    const fields = '# MYSEC\n\n- Except: x\n- Rule: mine';
    add('fields in a # section after G1', under('- Why', `\n${fields}`), fields);
    add('fields in a # section at the end', atEnd(fields), fields);
    add('an own title', (doc) => doc.replace(/## G1 - [^\n]*/, '## G1 - My own title'), '## G1 - My own title');
    const second = '- Rule: mine too\n- Except: a\n- Except: b\n- Check: mine';
    add('a second field line', under('- Why', second), second);
    add('a continuation line', under('- Rule', '  and never on a Friday either.'), '  and never on a Friday either.');
    out.push({ name: 'an edited field', edit: (doc) => doc.replace('Do NOT commit', `My words ${'and then more '.repeat(40)}: commit`), user: [`My words ${'and then more '.repeat(40)}: commit`] });
    const quotedMark = '```md\n<!-- locked: consent -->\n```';
    add('a mark quoted in a fence', under('- Why', quotedMark), quotedMark);
    add('a mark quoted mid-line', under('- Why', 'write `<!-- locked: consent -->` to lock it'), 'write `<!-- locked: consent -->` to lock it');
    const quotedId = '```md\n<!-- id: quoted -->\n<!-- locked: consent -->\n```';
    add('a quoted id before the real one', under('## G1', quotedId), quotedId);
    add('a second id line', under('<!-- id', '<!-- id: x -->'), '<!-- id: x -->');
    add('a Retired: line quoted in a fence', under('- Why', '```\nRetired: G9\n```'), '```\nRetired: G9\n```');
    add('a lone fence in the head', (doc) => doc.replace(/^Updated:[^\n]*\n/m, `$&${FENCE_LINE}\n`), FENCE_LINE, 'missing');
    add('a lone fence under G1 Rule', under('- Rule', FENCE_LINE), FENCE_LINE, 'missing');
    add('a lone fence under G1 Why', under('- Why', FENCE_LINE), FENCE_LINE, 'missing');
    const open = `## G9 - My own\n<!-- id: g9 -->\n- Rule: mine\n${FENCE_LINE}\nrun this`;
    add('a lone fence in an own last entry', atEnd(open), open, 'missing');
    add('CRLF', (doc) => under('- Why', note)(doc).replace(/\n/g, '\r\n'), note);
    add('a BOM', (doc) => `\uFEFF${under('- Why', note)(doc)}`, note);
    add('no final newline', (doc) => atEnd(section)(doc).trimEnd(), section);
    const twin = current().split(/\n(?=## )/)[1]!.trimEnd().replace('## G1 -', '## G9 -').replace('id: g1', 'id: g9');
    out.push({ name: 'two entries locked consent', edit: atEnd(twin), user: ['## G9 - Ask before any commit or push'], keys: (locked) => (locked ? [...SEED_KEYS, 'consent'].sort() : SEED_KEYS) });
    return out;
}

test('every input, seed and lock state: no user line lost, each key once, four updates settle', () =>
{
    const failures: string[] = [];
    for (const input of inputs())
        for (const version of ['2.9.0', '3.19.6', '3.28.0'])
            for (const locked of [true, false])
            {
                const label = `${input.name} | ${version} | ${locked ? 'locked' : 'lock gone'}`;
                try
                {
                    // the lock line goes first, so a mark the input quotes stays
                    const seed = released(version);
                    const body = input.edit(locked ? seed : seed.replace('<!-- locked: consent -->\n', '<!-- gone -->\n'), locked).replace(/<!-- gone -->\r?\n/, '');
                    const root = path.join(TMP, `t-${seq++}`);
                    const file = path.join(root, FILE);
                    fs.mkdirSync(path.dirname(file), { recursive: true });
                    fs.writeFileSync(file, body);
                    const logs: string[] = [];
                    const states = [1, 2, 3, 4].map(() => { const status = seedGitPreferences(root, file, (m) => logs.push(m)); return { status, raw: fs.readFileSync(file, 'utf8') }; });
                    const raw = states[0]!.raw;
                    states.slice(1).forEach((s, i) => assert.strictEqual(s.raw, raw, `update ${i + 2} changed the doc`));
                    const text = raw.replace(/\r\n/g, '\n');
                    const said = logs.join('\n');
                    // an edited field's line may leave the doc; the log then holds it whole
                    const field = /^(- (Rule|Scope|Why|Except|Check):|My words)/;
                    for (const line of input.user) assert.ok(text.includes(line) || (field.test(line) && said.includes(line.replace(/^- /, ''))), `lost ${JSON.stringify(line)}`);
                    const keys = parseSections(text).flatMap((s) => (s.locked ? [s.locked] : [])).sort();
                    if (input.keys === 'missing')
                    {
                        assert.deepStrictEqual(keys, [...new Set(keys)], 'a key twice');
                        const gone = SEED_KEYS.filter((k) => !keys.includes(k));
                        const at = text.split('\n').indexOf(FENCE_LINE) + 1;
                        const told = logs.filter((m) => m.startsWith('  !!') && new RegExp(`line ${at}\\b.*close the fence`).test(m));
                        // 2.9.0's own fenced block closes a lone fence above it, and its closer then opens the one left open
                        if (gone.length && version !== '2.9.0') assert.strictEqual(told.length, 4, said);
                        if (gone.length) assert.ok(logs.some((m) => m.startsWith('  !!') && /line \d+.*close the fence.*\/alfred-code:update/.test(m)), said);
                        // nothing leaves that the merge cannot put back
                        if (gone.includes('consent')) assert.match(text, /^- Rule: Do NOT commit/m);
                    }
                    else assert.deepStrictEqual(keys, input.keys ? input.keys(locked) : SEED_KEYS, 'locked keys');
                }
                catch (err) { failures.push(`${label}: ${(err as Error).message.split('\n').slice(0, 3).join(' ').slice(0, 300)}`); }
            }
    assert.deepStrictEqual(failures, []);
});

test('a restored entry holds the seed body, then the user\'s own lines in order with their paragraphs, and the log counts them', () =>
{
    const mine = 'first of mine\nstill first\n\nsecond paragraph\n- Rule: a second rule';
    const doc = under('- Why', `- Except: on Fridays\n\n${mine}`)(under('<!-- id', 'a note above the fields')(current())).replace('Do NOT commit', 'Commit');
    const root = project(doc);
    const logs: string[] = [];
    run(root, (m: string) => logs.push(m));
    const seeded = current().split(/\n(?=## )/)[1]!.trimEnd();
    assert.strictEqual(read(root).split(/\n(?=## )/)[1]!.trimEnd(), `${seeded}\n\na note above the fields\n\n${mine}`);
    assert.ok(logs.some((m) => /restored the locked 'consent' entry \(G1\).*it read: Rule: Commit.*; Except: on Fridays; 5 line\(s\) of your own were kept$/.test(m)), logs.join(' | '));
});

test('two entries locked with one key: a !! line names both, and the lint and the twin line say to move words out first', () =>
{
    const copy = current().split(/\n(?=## )/)[1]!.trimEnd().replace('## G1 -', '## G9 -').replace('id: g1', 'id: g9');
    const root = project(`${current().trimEnd()}\n\n${copy}\n`);
    const logs: string[] = [];
    run(root, (m: string) => logs.push(m));
    assert.ok(logs.some((m) => /^ {2}!! .*G1 and G9 are both locked as 'consent' - move your own words out and remove one of them/.test(m)), logs.join(' | '));
    const bare = project(`${current().trimEnd()}\n\n${copy.replace('<!-- locked: consent -->\n', '')}\n`);
    const said: string[] = [];
    run(bare, (m: string) => said.push(m));
    const advice = /G9 repeats the locked 'consent' entry's title without its lock.*move any words of your own out of (it|G9), then remove it/;
    assert.ok(said.some((m) => advice.test(m)), said.join(' | '));
    assert.match(spawnSync(process.execPath, [PREFS_CLI, 'lint'], { cwd: bare, encoding: 'utf8' }).stdout, advice);
});

test('an entry the seed dropped stays with a title or a line of the user\'s, and its removal is named for what it is', () =>
{
    const old = released('2.9.0');
    const root = project(old.replace('- Scope: new branches', '- Scope: new branches\n- Note: mine').replace('## G7 - One logical', '## G7 - My logical'));
    const logs: string[] = [];
    run(root, (m: string) => logs.push(m));
    for (const id of ['G5', 'G7']) assert.strictEqual(logs.filter((m) => m.startsWith('  !!') && m.includes(` ${id} `)).length, 1, logs.join(' | '));
    assert.match(read(root), /^## G5 - Branch names[\s\S]*^## G7 - My logical/m);
    assert.doesNotMatch(read(root), /^## G8 /m);
    // an unchanged G1 whose lock line is gone comes back under a new id
    const bare = project(released('3.28.0').replace('<!-- locked: consent -->\n', ''));
    const said: string[] = [];
    assert.strictEqual(run(bare, (m: string) => said.push(m)).preferences.git, 'retired G1; merged consent');
    assert.ok(said.some((m) => m.includes("replaced G1 with this release's text")) && !said.some((m) => /no longer carries/.test(m)), said.join(' | '));
    assert.match(read(bare), /^Retired: G1$/m);
    // beside a locked G1 the old copy goes, and G1 stays in use
    const beside = project(`${released('3.28.0').replace('<!-- locked: consent -->\n', '').trimEnd()}\n\n${current().split(/\n(?=## )/)[1]}\n`);
    assert.strictEqual(run(beside).preferences.git, 'removed G1');
    assert.doesNotMatch(read(beside), /^Retired:/m);
    assert.strictEqual(read(beside).match(/^## G1 /gm)?.length, 1);
});

// The two inputs a first try broke. The capture's parser is as it was: a `# ` line ends no entry.
test('a code entry with an unfenced # line between its fields reads whole in check and reach', () =>
{
    const entry = '## C1 - no console\n<!-- id: c1 -->\n- Rule: log through the logger\n# build first\n- Scope: `src/**/*.ts`\n- Check: regex `console\\.log` in `src/**/*.ts`\n';
    const root = project(current());
    fs.writeFileSync(path.join(root, PREFS, 'PERSONAL-CODE-PREFERENCES.md'), `# Code\n\nUpdated: 2026-12-20\n\n${entry}`);
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'console.log(1);\n');
    execFileSync('git', ['add', '-A'], { cwd: root });
    const cli = (command: string): string => spawnSync(process.execPath, [PREFS_CLI, command], { cwd: root, encoding: 'utf8' }).stdout;
    assert.match(cli('check'), /src\/a\.ts:1/);
    assert.match(cli('reach'), /C1.*src\/\*\*\/\*\.ts.*1 file/);
});

test('the untouched 3.28.0 doc with an own last entry holding a never closed fence gets the new consent text', () =>
{
    const root = project(`${released('3.28.0').trimEnd()}\n\n## G6 - Mine\n<!-- id: g6 -->\n- Rule: mine\n\`\`\`sh\nrun this\n`);
    assert.strictEqual(run(root).preferences.git, 'updated consent');
    assert.match(read(root), /Under auto-run no pick of the run's is that word/);
});

// An editor's hard wrap: the parser reads a field's first line only, and the rest of the released text is not the user's.
const wrapped = (doc: string, width: number, indent: string): string =>
{
    let fenced = false;
    return doc.split('\n').flatMap((line) =>
    {
        if (line.startsWith('```')) fenced = !fenced;
        if (fenced || !line.startsWith('- ')) return [line];
        const out: string[] = [];
        let cur = '';
        for (const word of line.split(' '))
        {
            if (cur && `${cur} ${word}`.length > width) { out.push(cur); cur = `${indent}${word}`; }
            else cur = cur ? `${cur} ${word}` : word;
        }
        return [...out, cur];
    }).join('\n');
};
// Four updates of `body`: the doc after each, and what they logged.
function updates(body: string): { docs: string[], said: string }
{
    const root = path.join(TMP, `w-${seq++}`);
    const file = path.join(root, FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    const logs: string[] = [];
    const docs = [1, 2, 3, 4].map(() => { seedGitPreferences(root, file, (m) => logs.push(m)); return fs.readFileSync(file, 'utf8'); });
    return { docs, said: logs.join('\n') };
}
const settled = (body: string): { doc: string, said: string } =>
{
    const { docs, said } = updates(body);
    for (const doc of docs) assert.strictEqual(doc, docs[0], said);
    return { doc: docs[0]!, said };
};

test('a released seed an editor hard-wrapped ends byte for byte as the unwrapped one does', () =>
{
    const failures: string[] = [];
    for (const version of ['2.9.0', '3.19.6', '3.28.0'])
    {
        const want = settled(released(version)).doc;
        for (const [width, indent] of [[80, '  '], [100, '  '], [120, '  '], [80, '']] as const)
        {
            const body = wrapped(released(version), width, indent);
            assert.notStrictEqual(body, released(version));
            const got = settled(body);
            if (got.doc !== want || /line\(s\) of your own|!!/.test(got.said)) failures.push(`${version} at ${width} indent ${indent.length}`);
        }
    }
    assert.deepStrictEqual(failures, []);
});

test('a hand-made break inside a released G1 Rule leaves no old sentence behind', () =>
{
    for (const indent of ['  ', ''])
    {
        const got = settled(released('3.28.0').replace('A commit ask always marks one option, ', `$&\n${indent}`));
        assert.strictEqual(got.doc, settled(released('3.28.0')).doc);
        assert.match(got.said, /updated the locked 'consent' entry \(G1\) to this release's text$/m);
    }
});

test('a note typed directly under a wrapped released field is all that is kept of it', () =>
{
    for (const note of ['  and ask me on Fridays', 'and ask me on Fridays'])
    {
        const doc = wrapped(released('3.28.0'), 80, '  ').replace('\n- Scope:', () => `\n${note}\n- Scope:`);
        const [head, ...rest] = settled(released('3.28.0')).doc.split(/\n(?=## G2 )/);
        assert.strictEqual(settled(doc).doc, [`${head!.trimEnd()}\n\n${note}\n`, ...rest].join('\n'));
    }
});

test('an edited field takes every line right under it into the log, list items included, and the log says so', () =>
{
    const edit = (under: string): string => current().replace(/- Rule: Do NOT[^\n]*/, () => `- Rule: Never commit\n${under}`);
    for (const under of ['  on Fridays, and never push', 'on Fridays, and never push', '- on Fridays, and never push', '  1. on Fridays, and never push'])
    {
        const got = settled(edit(under));
        assert.strictEqual(got.doc, settled(current()).doc);
        assert.ok(got.said.split('\n').some((l) => l.endsWith(`it read: Rule: Never commit ${under.trim()}; 1 line(s) right under an edited field are in the text above, not in the entry`)), got.said);
    }
    // after a blank line an item is the user's own, under an edited field too
    const apart = settled(edit('on Fridays\n\n- my item'));
    assert.match(apart.said, /it read: Rule: Never commit on Fridays; 1 line\(s\) right under an edited field are in the text above, not in the entry; 1 line\(s\) of your own were kept$/m);
    assert.ok(apart.doc.includes('- Why: the user owns what leaves the working tree.\n\n- my item\n'), apart.doc);
    assert.doesNotMatch(apart.doc, /on Fridays/);
});

const fold = (text: string): string => text.replace(/\s+/g, ' ');
test('an edited G1 Rule wrapped with no indent leaves no old line behind, and the log holds it whole', () =>
{
    const old = released('3.28.0').replace('Do NOT commit', 'Never commit');
    const rule = g1Rule(old);
    const got = settled(wrapped(old, 80, ''));
    assert.strictEqual(got.doc, settled(released('3.28.0')).doc);
    assert.ok(got.said.includes(`it read: Rule: ${rule}`), got.said);
});

test('a word added at any gap of a wrapped G1 Rule never leaves the old auto-run sentence in the doc', () =>
{
    const sentence = "there the run's pick of the local commit is that word";
    assert.ok(g1Rule(released('3.28.0')).includes(`${sentence} for`));
    const words = g1Rule(released('3.28.0')).split(' ');
    const root = path.join(TMP, `gaps-${seq++}`);
    const file = path.join(root, FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const failures: string[] = [];
    for (let gap = 1; gap <= words.length; gap++)
    {
        const rule = [...words.slice(0, gap), 'XX', ...words.slice(gap)].join(' ');
        const body = released('3.28.0').replace(g1Rule(released('3.28.0')), () => rule);
        // where the word splits the sentence, its longer half
        const half = new RegExp(sentence.split(' ').join(' (?:XX )?')).exec(rule)![0].split(' XX ').sort((x, y) => y.length - x.length)[0]!;
        for (const width of [72, 80, 92, 100, 120])
            for (const indent of ['', '  '])
            {
                fs.writeFileSync(file, wrapped(body, width, indent));
                seedGitPreferences(root, file, () => {});
                if (fold(fs.readFileSync(file, 'utf8')).includes(half)) failures.push(`gap ${gap} at ${width} indent ${indent.length}`);
            }
    }
    assert.deepStrictEqual(failures, []);
});

test('each released seed wrapped at every width from 40 to 160 ends as the unwrapped one does', () =>
{
    const root = path.join(TMP, `widths-${seq++}`);
    const file = path.join(root, FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const failures: string[] = [];
    for (const version of ['2.9.0', '3.19.6', '3.28.0'])
    {
        const want = settled(released(version)).doc;
        for (let width = 40; width <= 160; width++)
            for (const indent of ['', '  '])
            {
                fs.writeFileSync(file, wrapped(released(version), width, indent));
                seedGitPreferences(root, file, () => {});
                if (fs.readFileSync(file, 'utf8') !== want) failures.push(`${version} at ${width} indent ${indent.length}`);
            }
    }
    assert.deepStrictEqual(failures, []);
});

test('a hand break before any dash of a released field ends as the unbroken seed does', () =>
{
    for (const version of ['2.9.0', '3.19.6', '3.28.0'])
    {
        const want = settled(released(version)).doc;
        const lines = released(version).split('\n');
        let breaks = 0;
        lines.forEach((line, i) =>
        {
            if (!/^- (Rule|Scope|Why):/.test(line)) return;
            for (const dash of line.matchAll(/ - /g))
                for (const indent of ['', '  '])
                {
                    const broken = `${line.slice(0, dash.index)}\n${indent}${line.slice(dash.index + 1)}`;
                    assert.strictEqual(settled(lines.with(i, broken).join('\n')).doc, want, `${version} line ${i + 1} indent ${indent.length}`);
                    breaks++;
                }
        });
        assert.ok(breaks > 0, version);
    }
});

test('an own note right under a wrapped released field stays, as text or as a list item', () =>
{
    for (const note of ['and ask me on Fridays', '- and ask me on Fridays', '1. ask me on Fridays', '  - a picked nit'])
        for (const indent of ['', '  '])
        {
            const got = settled(wrapped(released('3.28.0'), 80, indent).replace('\n- Scope:', () => `\n${note}\n- Scope:`));
            assert.ok(got.doc.includes(`- Why: the user owns what leaves the working tree.\n\n${note}\n\n## G2 `), `${note} indent ${indent.length}\n${got.doc}`);
        }
});

test('8000 lines under one field cost under a second of CPU time', () =>
{
    for (const rule of ['Never commit', g1Rule(current())])
    {
        const body = current().replace(/- Rule: Do NOT[^\n]*/, () => `- Rule: ${rule}\n${Array.from({ length: 8000 }, (_, i) => `line ${i} of mine`).join('\n')}`);
        const root = path.join(TMP, `long-${seq++}`);
        const file = path.join(root, FILE);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
        const before = process.cpuUsage();
        seedGitPreferences(root, file, () => {});
        const used = process.cpuUsage(before);
        assert.ok((used.user + used.system) / 1e6 < 1, `${(used.user + used.system) / 1e6} s`);
    }
});

test('an added or a dropped field wrapped with an indent loses no word', () =>
{
    const added = settled(current().replace('- Why: the user owns', '- Except:\n  on Fridays\n$&'));
    assert.match(added.doc, /on Fridays/);
    const except = settled(current().replace('- Why: the user owns', '- Except: hotfix\n  on Fridays\n$&'));
    assert.match(except.said, /Except: hotfix on Fridays/);
    const dropped = settled(released('2.9.0').replace('- Scope: new branches', '$&\n  and tags of mine'));
    assert.match(dropped.doc, /## G5 - Branch names[\s\S]*and tags of mine/);
});

test('a seed whose locked entry has no text of its own is named, not reported in the words of a JavaScript error', (t) =>
{
    // the made-up seed: the parser passes over the lock quoted in the fence, the split into texts takes it for the entry's own
    const seed = '# Git\n\n## G1 - Consent\n```\n<!-- locked: quoted -->\n```\n<!-- locked: consent -->\n- Rule: ask first\n';
    const file = path.join(project(seed.replace('ask first', 'my own')), FILE);
    const real = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', ((at: string, ...rest: []) => (path.basename(String(at)) === 'git-seed.md' ? seed : real(at, ...rest))) as typeof fs.readFileSync);
    assert.throws(() => seedGitPreferences(path.join(file, '../../../..'), file, () => {}), /^Error: the git seed's 'consent' entry has no text of its own$/);
});
