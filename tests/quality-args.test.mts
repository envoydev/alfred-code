// quality-args.test.mts - the one reader of /capture-quality and /loop-quality arguments, on a workspace root, a child and a lone project.
import test from 'node:test';
import assert from 'node:assert';
import { COMMIT_FORMS, PARTS, QUALITY_TOPICS, SHORT, isResume, namedParts, partsOf, pathsOf, readArgs, type ArgsResult, type Joined, type Place, type Skill } from '../stack/hooks/quality-args.mts';

const joined = (path: string, included = true, ok = true): Joined => ({ path, included, ok });
const PATHS = new Set(['.', 'src', 'src/api', 'coverage', 'tests', 'code', 'app', 'app/src', 'backend/src/Orders', 'web/admin/src', 'src/commit', 'commit']);
const root: Place = {
    kind: 'root', root: '/w', self: '', fold: (s) => s.toLowerCase(),
    projects: [joined('app'), joined('backend'), joined('web'), joined('web/admin'), joined('old/admin'), joined('extra', false), joined('gone', true, false), joined('code'), joined('my app')],
    target: (project, word) => (word.includes('..') ? 'outside' : !PATHS.has(`${project ? `${project}/` : ''}${word.replace(/^\.\//, '').replace(/\/$/, '')}`) ? 'absent' : !project && /^app(?:\/|$)/.test(word) ? 'joined' : 'ok'),
};
const lone: Place = { ...root, kind: 'lone', self: 'solo', projects: [] };
const child: Place = { ...root, kind: 'child', self: 'web/admin' };
// 'ac [app,backend] src DELEGATED staged yes': the parts' first letters, the projects ('.' for a root's own code), then what is set.
const show = (r: ArgsResult, kind: Place['kind'] = 'root'): string => (r.ok
    ? [r.read.resume || r.read.parts.map((p) => p[0]).join(''), `[${r.read.projects.map((p) => p || (kind === 'root' ? '.' : '')).join(',')}]`, r.read.target, r.read.mode, r.read.staged ? 'staged' : '', r.read.commit].filter(Boolean).join(' ')
    : `NO ${r.line}`);
const EVERY = '[app,backend,web,web/admin,old/admin,code,my app]';

const ROWS: Array<[Place, Skill, string, string | RegExp]> = [
    // section 3's table
    [root, 'capture', '', 'act []'],
    [root, 'capture', 'code app,backend', 'c [app,backend]'],
    [root, 'capture', 'code and architecture app, backend', 'ac [app,backend]'],
    [root, 'loop', 'all', `act ${EVERY}`],
    [root, 'loop', 'all commit after each type', `act ${EVERY} yes`],
    [root, 'loop', 'tests backend/src/Orders', 't [backend] src/Orders'],
    [root, 'loop', 'tests backend src/Orders', 't [backend] src/Orders'],
    [root, 'loop', 'code staged app', 'c [app] staged'],
    // types
    [root, 'loop', 'code', 'c []'],
    [root, 'loop', 'TESTS and Code app', 'ct [app]'],
    [root, 'loop', 'code & tests app & backend', 'ct [app,backend]'],
    [root, 'loop', 'code,code app,app', 'c [app]'],
    [root, 'loop', 'code, app', 'c [app]'],
    [root, 'loop', 'test coverage', 't []'],
    [root, 'loop', 'code tests app', /^NO two types stand without a joiner before 'tests'/],
    [root, 'loop', './code', 'act [code]'],
    [root, 'loop', 'code ./code', 'c [code]'],
    [root, 'loop', '--mode-auto-run-on code app', 'c [app]'],
    // mode words and staged
    [root, 'loop', 'code INLINE app', 'c [app] INLINE'],
    [root, 'loop', 'tests DELEGATED backend src/Orders', 't [backend] src/Orders DELEGATED'],
    [root, 'loop', 'staged app', /^NO 'staged' stands with the code type alone/],
    [root, 'loop', 'code,tests staged app', /^NO 'staged' stands with the code type alone/],
    [root, 'capture', 'code staged app', /^NO 'staged' stands with the code type alone/],
    // projects
    [root, 'loop', 'code web/admin', 'c [web/admin]'],
    [root, 'loop', 'web/admin/src', 'act [web/admin] src'],
    [root, 'loop', 'App,app,all', `act ${EVERY}`],
    [root, 'loop', 'app,,backend', 'act [app,backend]'],
    [root, 'loop', '"my app"', 'act [my app]'],
    [root, 'loop', 'app app/src', 'act [app] src'],
    [root, 'loop', 'code admin', /^NO 'admin' names 2 projects, web\/admin and old\/admin: type the path$/],
    [root, 'loop', 'code extra', /^NO extra is joined but not included: include it with \/alfred-code:configure, or run the command in its folder$/],
    [root, 'loop', 'code gone', /^NO gone has no folder or no install here/],
    [root, 'loop', 'code cod, app', /^NO 'cod' is no joined project: the joined ones are app, backend/],
    [root, 'loop', 'app backend', /^NO two projects stand without a joiner before 'backend'/],
    // a root's own code
    [root, 'loop', 'code .', 'c [.]'],
    [root, 'loop', './', 'act [.]'],
    [root, 'loop', 'code ".", app commit', 'c [.,app] yes'],
    // the types come first
    [{ ...root, projects: [joined('app'), joined('backend')] }, 'loop', 'app code', /^NO 'code' is a type, and the types come first: type it in front of the projects and the target, and a path of that name as \.\/code$/],
    [root, 'loop', 'app, tests', /^NO 'tests' is a type, and the types come first/],
    [root, 'loop', 'code app coverage', /^NO 'coverage' is a type, and the types come first/],
    [lone, 'loop', 'src architecture', /^NO 'architecture' is a type, and the types come first/],
    [root, 'loop', 'code all and .', `c ${EVERY.replace(']', ',.]')}`],
    [root, 'capture', 'code . src/api', 'c [.] src/api'],
    [root, 'loop', 'code . app/src', /^NO 'app\/src' lies in a joined project: name that project in place of '\.'$/],
    [root, 'loop', 'code . app', /^NO two projects stand without a joiner before 'app'/],
    [root, 'loop', 'code ., src', /^NO 'src' is no joined project/],
    [root, 'loop', 'code ., app src', /^NO a target needs one project/],
    [root, 'loop', 'code . cod', /^NO 'cod' is no quality type/],
    [lone, 'loop', 'code .', 'c [] .'],
    [child, 'capture', 'code .', 'c [] .'],
    // targets
    [root, 'loop', 'cod', /^NO 'cod' is no quality type, no project and no path here: the types are architecture, code and tests/],
    [root, 'loop', 'code src', /^NO a target needs one project: name the project, then the path; '\.' is this folder's own code$/],
    [root, 'loop', 'all src', /^NO a target needs one project/],
    [root, 'loop', 'app/src, backend', /^NO the target 'app\/src' needs one project/],
    [root, 'loop', 'code app ../x', /^NO '\.\.\/x' is outside the project/],
    [root, 'loop', 'code "app', /^NO a quote is open and never closed/],
    // commit words
    [root, 'loop', 'app, commit each finished type locally', 'act [app] yes'],
    [root, 'loop', 'app don’t commit', 'act [app] no'],
    [root, 'loop', 'commit nothing', 'act [] no'],
    [root, 'loop', 'app do not commit.', 'act [app] no'],
    [root, 'loop', 'code app, no commit!', 'c [app] no'],
    [root, 'loop', 'app commit.', /^NO /],
    [root, 'loop', 'app commit-api', /^NO 'commit-api' is no quality type/],
    [root, 'loop', 'app commit now', /^NO I cannot read that commit instruction/],
    [root, 'loop', 'all commit after each type and push', /^NO I cannot read that commit instruction/],
    [root, 'loop', './commit', /^NO a target needs one project/],
    [root, 'capture', 'code app commit', /^NO capture-quality makes no commit/],
    // resume
    [root, 'loop', 'resume', 'resume []'],
    [root, 'loop', 'Resume anyway', 'anyway []'],
    [root, 'loop', 'resume commit after each type', 'resume [] yes'],
    [root, 'loop', 'resume anyway do not commit', 'anyway [] no'],
    [root, 'loop', 'resume code', /^NO resume takes its types, projects and target from the run/],
    [root, 'loop', 'resume commit please', /^NO I cannot read that commit instruction/],
    [root, 'capture', 'resume', 'resume []'],
    [root, 'capture', 'resume commit', /^NO capture-quality makes no commit/],
    // a lone project: today's forms do not move
    [lone, 'loop', '', 'act []'],
    [lone, 'loop', 'coverage src/api', 't [] src/api'],
    [lone, 'loop', 'coverage/', 'act [] coverage/'],
    [lone, 'loop', 'code src', 'c [] src'],
    [lone, 'loop', 'code tests', 'c [] tests'],
    [lone, 'loop', 'code src/api, src', 'c [] src/api src'],
    [lone, 'loop', 'code all', 'c []'],
    [lone, 'loop', 'src/commit', 'act [] src/commit'],
    [lone, 'loop', 'code src commit locally', 'c [] src yes'],
    [lone, 'loop', 'code commit src', /^NO I cannot read that commit instruction/],
    [lone, 'loop', 'coverages', /^NO 'coverages' is no quality type/],
    [lone, 'loop', 'code ../x', /^NO '\.\.\/x' is outside the project/],
    // a child
    [child, 'capture', 'code admin', 'c []'],
    [child, 'capture', 'code web/admin', 'c []'],
    [child, 'capture', 'code all', 'c []'],
    [child, 'capture', 'code src', 'c [] src'],
    [child, 'capture', 'code app', /^NO 'app' is another project of this workspace: run the command from the root, \/w$/],
];
test('the reader: every form of the spec, at a root, in a child and in a lone project', () =>
{
    assert.ok(ROWS.length >= 60, `${ROWS.length} rows`);
    for (const [place, skill, raw, want] of ROWS)
    {
        const got = show(readArgs(skill, raw, place), place.kind);
        if (typeof want === 'string') assert.strictEqual(got, want, `${place.kind} ${skill} '${raw}'`);
        else assert.match(got, want, `${place.kind} ${skill} '${raw}'`);
    }
});
test('one included project takes a target with no project named', () =>
{
    const one: Place = { ...root, projects: [joined('app'), joined('extra', false)] };
    assert.strictEqual(show(readArgs('loop', 'code src', one)), 'c [app] src');
});
test('each commit form is read whole, at the end, in any case', () =>
{
    assert.strictEqual(COMMIT_FORMS.no.length, 8);
    for (const [answer, forms] of Object.entries(COMMIT_FORMS))
        for (const form of forms)
            for (const said of [form, form.toUpperCase()])
                assert.strictEqual(show(readArgs('loop', `code app ${said}`, root)), `c [app] ${answer}`, said);
});
test('the hooks read types and resume by the words alone', () =>
{
    assert.deepStrictEqual([...PARTS], Object.keys(QUALITY_TOPICS));
    assert.deepStrictEqual(Object.values(SHORT), ['architecture', 'code', 'tests']);
    assert.deepStrictEqual(partsOf('tests and code app'), ['code-quality', 'test-coverage-quality']);
    for (const raw of ['', 'coverage/', 'coverages', 'src/api', '"code']) assert.deepStrictEqual([partsOf(raw), namedParts(raw)], [[...PARTS], []], raw);
    assert.deepStrictEqual(namedParts('tests, code passed'), ['code-quality', 'test-coverage-quality']);
    assert.ok(isResume(' Resume anyway') && !isResume('./resume') && !isResume('code resume'));
});
test('a list of picked paths holds no type word, and quotes keep a comma and a space', () =>
{
    assert.deepStrictEqual(pathsOf('code, app'), ['code', 'app']);
    assert.deepStrictEqual(pathsOf('my app,"a, b", \'web/admin\' ,./tests/,,it\'s'), ['my app', 'a, b', 'web/admin', 'tests', 'it\'s']);
    assert.deepStrictEqual([pathsOf(' '), pathsOf('., ./')], [[], ['.', '.']]);
});
