// quality-args.mts - the one reader of the arguments of /capture-quality and /loop-quality: types, projects, a target and a commit
// instruction. Pure: the workspace and the paths come in as a `Place`. quality-run-command.mts asks it for a run, and the hooks ask
// it for the types alone (hook-prelude-review.mts), so the words are read in one place. An engine (HOOK_ENGINES): it imports nothing.
export type Skill = 'capture' | 'loop';
export interface Joined { path: string; included: boolean; ok: boolean }
// Where the command was typed. `projects` are the root's joined projects in the record's order (a child gets its root's);
// `target` says what a word is under a project ('' = the folder the command was typed in; at a root that is the root's own code,
// typed '.', and 'joined' is a path of it that lies in a joined project).
export interface Place
{
    kind: 'root' | 'child' | 'lone';
    root: string;
    self: string;
    projects: readonly Joined[];
    fold: (text: string) => string;
    target: (project: string, word: string) => 'ok' | 'absent' | 'outside' | 'joined';
    // The word as the run prints it: a path through a link is written as the real one. Absent: as typed.
    shown?: (project: string, word: string) => string;
}
export interface ArgsRead
{
    resume: '' | 'resume' | 'anyway';
    parts: string[];
    named: boolean;
    projects: string[];
    target: string;
    mode: '' | 'DELEGATED' | 'INLINE';
    staged: boolean;
    commit: '' | 'yes' | 'no';
    commitText: string;
}
export type ArgsResult = { ok: true; read: ArgsRead } | { ok: false; line: string };

// The parts in run order, each with its topic words. Lint 70b holds the tables of both routers to it.
export const QUALITY_TOPICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    'architecture-quality': Object.freeze(['architecture-quality', 'architecture']),
    'code-quality': Object.freeze(['code-quality', 'code']),
    'test-coverage-quality': Object.freeze(['test-coverage-quality', 'test-coverage', 'coverage', 'tests', 'test']),
});
export const PARTS: readonly string[] = Object.freeze(Object.keys(QUALITY_TOPICS));
export const SHORT: Readonly<Record<string, string>> = Object.freeze({ 'architecture-quality': 'architecture', 'code-quality': 'code', 'test-coverage-quality': 'tests' });

const NOUNS = ['type', 'part', 'unit'];
const EACH = NOUNS.flatMap((noun) => [noun, `finished ${noun}`]).flatMap((noun) => [`each ${noun}`, `each ${noun} locally`]);
export const COMMIT_FORMS: { yes: readonly string[]; no: readonly string[] } = Object.freeze({
    yes: Object.freeze(['commit', 'commit locally', 'commit each', ...EACH.flatMap((tail) => [`commit ${tail}`, `commit after ${tail}`])]),
    no: Object.freeze(['do not commit', 'don\'t commit', 'no commit', 'no commits', 'without commits', 'never commit', 'commit nothing', 'commit none']),
});
// hook-prelude-constants.mts MODE_LIKE_RE, which an engine cannot import; tests/hook-prelude-events.test.mts holds the two equal.
export const MODE_FLAG_RE = /^--(?:mode-[a-z][a-z0-9-]*|auto-mode|score-(?:on|off))$/;
const TYPES_LINE = 'the types are architecture, code and tests';

interface Token { text: string; quoted: boolean; join: boolean }
// A quote opens a word only at its start, so an apostrophe inside one ("don't") is a letter. Null: a quote never closes.
function tokensOf(raw: string): Token[] | null
{
    const text = raw.trim();
    const out: Token[] = [];
    let at = 0;
    while (at < text.length)
    {
        const c = text.charAt(at);
        if (/\s/.test(c)) { at++; continue; }
        if (c === ',') { out.push({ text: ',', quoted: false, join: true }); at++; continue; }
        let word = '';
        const quoted = c === '"' || c === '\'';
        if (quoted)
        {
            const end = text.indexOf(c, at + 1);
            if (end < 0) return null;
            word = text.slice(at + 1, end);
            at = end + 1;
        }
        while (at < text.length && !/[\s,]/.test(text.charAt(at))) word += text.charAt(at++);
        out.push({ text: word, quoted, join: !quoted && /^(?:&|and)$/i.test(word) });
    }
    return out;
}
// The paths of a stored target, quotes off: it is written with `quoteWord`, and read by the same reader as the words typed.
export const wordsOf = (raw: string): string[] => (tokensOf(raw) ?? []).filter((t) => !t.join).map((t) => t.text);
const withoutFlags = (words: readonly Token[]): Token[] => words.filter((t) => t.quoted || !MODE_FLAG_RE.test(t.text));
const partOf = (t: Token | undefined): string => (!t || t.quoted || t.join ? '' : PARTS.find((part) => QUALITY_TOPICS[part]?.includes(t.text.toLowerCase())) ?? '');
// The longest list from `from` whose items `take` accepts, joined by commas, 'and' or '&'; `next` is the first word behind it.
function listOf(words: readonly Token[], from: number, take: (t: Token) => boolean): { items: Token[]; next: number }
{
    const items: Token[] = [];
    let next = from;
    for (let at = from; ;)
    {
        const t = words[at];
        if (!t || t.join || !take(t)) return { items, next };
        items.push(t);
        next = ++at;
        while (words[at]?.join) at++;
        if (at === next) return { items, next };
    }
}
function leadingParts(words: readonly Token[]): { parts: string[]; named: boolean; next: number }
{
    const { items, next } = listOf(words, 0, (t) => partOf(t) !== '');
    const typed = new Set(items.map(partOf));
    return { parts: PARTS.filter((part) => !typed.size || typed.has(part)), named: typed.size > 0, next };
}
export const partsOf = (raw: string): string[] => leadingParts(withoutFlags(tokensOf(raw) ?? [])).parts;
// The types a text opens with; none where it names none.
export function namedParts(raw: string): string[] { const { parts, named } = leadingParts(withoutFlags(tokensOf(raw) ?? [])); return named ? parts : []; }
const opensResume = (words: readonly Token[]): boolean => Boolean(words[0] && !words[0].quoted && words[0].text.toLowerCase() === 'resume');
export const isResume = (raw: string): boolean => opensResume(withoutFlags(tokensOf(raw) ?? []));

// The commit instruction that ends the words, read whole; a joiner left before it goes with it.
function commitTail(words: readonly Token[]): { rest: Token[]; commit: '' | 'yes' | 'no'; text: string }
{
    for (let at = 0; at < words.length; at++)
    {
        const tail = words.slice(at);
        if (tail.some((t) => t.quoted || t.join)) continue;
        const said = tail.map((t) => t.text.replace(/\u2019/g, '\'')).join(' ').toLowerCase();
        // a no is a no with its full stop too; a yes is taken in its exact form alone
        const commit = COMMIT_FORMS.yes.includes(said) ? 'yes' : COMMIT_FORMS.no.includes(said.replace(/(?<![.!])[.!]+$/, '')) ? 'no' : '';
        if (!commit) continue;
        const rest = words.slice(0, at);
        while (rest.at(-1)?.join) rest.pop();
        return { rest, commit, text: tail.map((t) => t.text).join(' ') };
    }
    return { rest: [...words], commit: '', text: '' };
}

const clean = (text: string): string => text.replace(/\\/g, '/').replace(/^(?:\.\/)+(?=.)/, '').replace(/\/+$/, '');
const baseOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
export const quoteWord = (text: string): string => (/[\s,]/.test(text) ? `"${text}"` : text);
// The items of a list of exact paths, split at the commas outside quotes: the picks of the project ask. No type word is read here.
export const pathsOf = (raw: string): string[] => (raw.match(/\s*"[^"]*"|\s*'[^']*'|[^,]+/g) ?? [])
    .map((item) => clean(item.trim().replace(/^(["'])(.*)\1$/, '$2'))).filter(Boolean);
// Why a joined project takes no run; '' where it does.
export const statusLine = (p: Joined): string => (!p.ok ? `${p.path} has no folder or no install here: install it, or take it out with /alfred-code:configure`
    : !p.included ? `${p.path} is joined but not included: include it with /alfred-code:configure, or run the command in its folder` : '');

export function readArgs(skill: Skill, raw: string, place: Place): ArgsResult
{
    const no = (line: string): ArgsResult => ({ ok: false, line });
    const all = tokensOf(raw);
    if (!all) return no('a quote is open and never closed: close it, or type the path without quotes');
    const tail = commitTail(withoutFlags(all));
    const words = tail.rest;
    const loose = words.some((t) => !t.quoted && /^commits?$/i.test(t.text));
    if (skill === 'capture' && (tail.commit || loose)) return no('capture-quality makes no commit: leave the commit words out, or type a path of that name as ./commit');
    if (loose) return no('I cannot read that commit instruction: end the command with \'commit after each type\' or \'do not commit\', or type a path of that name as ./commit');
    const read: ArgsRead = { resume: '', parts: [...PARTS], named: false, projects: [], target: '', mode: '', staged: false, commit: tail.commit, commitText: tail.text };
    if (opensResume(words))
    {
        const anyway = words.length === 2 && words[1]?.text.toLowerCase() === 'anyway';
        if (words.length > 1 && !anyway) return no('resume takes its types, projects and target from the run: type \'resume\' or \'resume anyway\', and a path of that name as ./resume');
        return { ok: true, read: { ...read, resume: anyway ? 'anyway' : 'resume' } };
    }
    const names = place.projects.map((p) => p.path).join(', ');
    const late = (word: string): boolean => PARTS.some((part) => QUALITY_TOPICS[part]?.includes(word.toLowerCase()));
    const leftover = (word: string): string => (word.toLowerCase() === 'staged' ? '\'staged\' stands with the code type alone, in the loop: /loop-quality code staged'
        : late(word) ? `'${word}' is a type, and the types come first: type it in front of the projects and the target, and a path of that name as ./${word}`
        : `'${word}' is no quality type, no project and no path here: ${TYPES_LINE}${names && place.kind === 'root' ? `, the projects are ${names}` : ''}`);
    const named = (text: string): Joined[] =>
    {
        const want = place.fold(clean(text));
        const exact = place.projects.filter((p) => place.fold(p.path) === want);
        return exact.length || want.includes('/') ? exact : place.projects.filter((p) => place.fold(baseOf(p.path)) === want);
    };
    // The deepest joined project a path lies in, with the rest of the path.
    const inside = (text: string): { project: Joined; rest: string } | null =>
    {
        const at = clean(text);
        const [project] = place.projects.filter((p) => place.fold(at).startsWith(`${place.fold(p.path)}/`)).sort((a, b) => b.path.length - a.path.length);
        return project ? { project, rest: at.slice(project.path.length + 1) } : null;
    };
    const lead = leadingParts(words);
    read.parts = lead.parts;
    read.named = lead.named;
    let at = lead.next;
    // A second type word is a path of today outside a root (`code tests`), and a project's name at one.
    const here = (t: Token): boolean => (place.kind === 'root' ? named(t.text).length > 0 : place.target('', t.text) === 'ok');
    for (let t = words[at]; lead.named && t && !t.join && !t.quoted; t = words[at])
    {
        if (!read.mode && (t.text === 'DELEGATED' || t.text === 'INLINE')) { read.mode = t.text; at++; continue; }
        if (skill === 'loop' && !read.staged && lead.parts.join() === 'code-quality' && t.text.toLowerCase() === 'staged') { read.staged = true; at++; continue; }
        const part = partOf(t);
        if (!part || here(t)) break;
        if (lead.parts.join() !== part) return no(`two types stand without a joiner before '${t.text}': join types with a comma or 'and', and type a path of that name as ./${t.text}`);
        at++;
    }
    while (words[at]?.join) at++;
    const list = listOf(words, at, () => true);
    const targets: string[] = [];
    const found = new Set<string>();
    const isAll = (t: Token): boolean => !t.quoted && t.text.toLowerCase() === 'all';
    if (place.kind === 'root')
        for (const item of list.items)
        {
            if (isAll(item)) { for (const p of place.projects) if (p.included && p.ok) found.add(p.path); continue; }
            if (clean(item.text) === '.') { found.add(''); continue; }
            const hits = named(item.text);
            if (hits.length > 1) return no(`'${item.text}' names ${hits.length} projects, ${hits.map((p) => p.path).join(' and ')}: type the path`);
            const held = hits[0] ? null : inside(item.text);
            const project = hits[0] ?? held?.project;
            if (!project)
            {
                if (list.items.length > 1) return no(late(item.text) ? leftover(item.text) : `'${item.text}' is no joined project: the joined ones are ${names}`);
                targets.push(item.text);
                continue;
            }
            if (held && list.items.length > 1) return no(`the target '${item.text}' needs one project: name one project, then the path`);
            const why = statusLine(project);
            if (why) return no(why);
            found.add(project.path);
            if (held) targets.push(held.rest);
        }
    else
    {
        const self = [place.fold(place.self), place.fold(baseOf(place.self))];
        const own = (t: Token): boolean => isAll(t) || (!here(t) && self.includes(place.fold(clean(t.text))));
        if (!list.items.every(own)) targets.push(...list.items.map((t) => t.text));
        found.add('');
    }
    targets.push(...words.slice(list.next).filter((t) => !t.join).map((t) => t.text));
    // A mode word counts directly behind the types alone: further on it is refused with the command in that order.
    const lateAt = words.findIndex((t, i) => i >= at && !t.quoted && /^(?:DELEGATED|INLINE)$/.test(t.text) && !here(t));
    if (!read.mode && lateAt >= 0)
    {
        const rest = words.slice(lead.next).filter((_, i) => i !== lateAt - lead.next).map((t) => (t.quoted ? quoteWord(t.text) : t.text)).join(' ').replace(/ ,/g, ',');
        const command = [`/${skill}-quality`, read.parts.map((p) => SHORT[p]).join(','), words[lateAt]?.text, rest.replace(/^(?:,|&|and)\s+/i, ''), tail.text].filter(Boolean).join(' ');
        return no(`'${words[lateAt]?.text}' stands behind the types and in front of the projects: ${command}`);
    }
    if (targets.length && !found.size)
    {
        const usable = place.projects.filter((p) => p.included && p.ok);
        const lost = targets.find((word) => place.target('', word) === 'absent');
        if (usable.length === 1 && usable[0]) found.add(usable[0].path);
        else return no(lost === undefined ? 'a target needs one project: name the project, then the path; \'.\' is this folder\'s own code' : leftover(lost));
    }
    if (targets.length && found.size > 1) return no('a target needs one project: name one project, then the path');
    const [project = ''] = found;
    for (const [i, word] of targets.entries())
    {
        const own = place.kind === 'root' ? inside(word) : null;
        const rel = own && own.project.path === project ? own.rest : word;
        // A path of one project that lies in a joined project below it is held to that project's status too.
        const deeper = place.kind === 'root' && project ? inside(`${project}/${clean(rel)}/.`) : null;
        const why = deeper && deeper.project.path !== project ? statusLine(deeper.project) : '';
        if (why) return no(why);
        const state = place.target(project, rel);
        if (state === 'outside') return no(`'${word}' is outside the project: a target stays inside it`);
        if (state !== 'ok')
        {
            const other = named(word).length > 0;
            if (other && place.kind === 'child') return no(`'${word}' is another project of this workspace: run the command from the root, ${place.root}`);
            return no(other ? `two projects stand without a joiner before '${word}': join projects with a comma or 'and'`
                : state === 'joined' ? `'${word}' lies in a joined project: name that project in place of '.'` : leftover(word));
        }
        targets[i] = quoteWord(place.shown?.(project, rel) ?? rel);
    }
    return { ok: true, read: { ...read, projects: [...found], target: targets.join(' ') } };
}
