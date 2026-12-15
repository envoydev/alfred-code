import path from 'node:path';
import { createRequire } from 'node:module';
import * as rt from '../install/runtime.mts';
import { baseOf, dependencyNames, exists, isFile, localPrograms, normalize, posix, projectIndex, readFileOrNull, readTemplate, stripComments, unfilledSeed } from './files.mts';
import type { CheckInput, Finding, PathRead, ReportedFinding, Span, TreeIndex } from './files.mts';

const require = createRequire(import.meta.url);

// A value an earlier bound already proved there; a miss is a broken invariant, not an input.
function present<T>(value: T | undefined): T
{
    if (value === undefined) throw new Error('agents-md-check: a value an earlier check proved is missing');
    return value;
}

// The extensions a code span must end in to count as a FILE name without a '/' in it. Lowercase only:
// `System.Text.Json` is a namespace, `appsettings.json` is a file.
const FILE_EXT = /\.(md|mdc|json|jsonc|ya?ml|toml|xml|ini|cfg|conf|config|lock|txt|csv|cs|csx|csproj|fsproj|vbproj|sln|slnx|props|targets|ruleset|ts|tsx|js|jsx|mjs|cjs|mts|cts|html?|css|scss|sass|less|vue|svelte|py|rb|go|rs|java|kt|kts|gradle|swift|sh|bash|zsh|ps1|psm1|bat|cmd|sql|proto|graphql|dockerfile|tf|bicep|http|resx|xaml|axaml|razor|cshtml|plist|pem)$/;
// A member access that looks like a file name: `this.props`, `console.log`, `process.env`.
const RECEIVER = /^(this|self|window|document|process|console|module|exports|globalThis|req|res|ctx|app|props|state)\./;
const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'fish', 'console', 'terminal', 'powershell', 'pwsh', 'ps1', 'ps', 'cmd', 'bat', 'batch']);
const PROMPT_ONLY_LANGS = new Set(['console', 'terminal']);
// A heading whose section holds commands; its inline code spans of two words or more are read as ones.
const COMMAND_HEADING = /\b(commands?|setup|build(ing)?|run(ning)?|scripts?)\b/i;
// Shell and cmd.exe builtins and keywords - part of the shell, never a program on PATH.
const BUILTINS = new Set(['cd', 'export', 'set', 'unset', 'source', '.', 'echo', 'printf', 'exit', 'return', 'if', 'then', 'else',
    'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'function', 'alias', 'unalias', 'eval', 'exec', 'read',
    'pushd', 'popd', 'true', 'false', 'test', '[', '[[', 'local', 'shift', 'trap', 'wait', 'time', 'type', 'command', 'builtin',
    'ulimit', 'umask', 'cls', 'rem', 'call', 'start', 'setlocal', 'endlocal', 'copy', 'del', 'dir', 'md', 'rd', 'ren', 'move']);
const PROGRAM = /^(?:\.{1,2}\/|\/)?[A-Za-z0-9_][A-Za-z0-9._+/-]*$/;
// Where a shell starts a new command: `&&`, `||`, `;` and a whitespace-delimited `|` - never the `&` of a
// redirect (`2>&1`) or a `|` inside an argument (`gulp build:local|develop`).
const COMMAND_SPLIT = /&&|\|\||;|(?<=\s)\|(?=\s|$)/;
// A clause that denies what it names - 'No `x`', 'there is no `x`', 'NOT used here: `x`' - claims nothing exists. A clause
// ends at a sentence stop, a ` - ` aside or a table cell.
const NEGATION = /\b(no|not|never|none|nor|without)\b|n't\b/i;
// An absence word denies only the path that is its SUBJECT - '`x` is absent', '`x` and `y` are missing from this
// checkout', 'the `x` folder is absent' (AC-8) - read from the text right after the path's span. Never a path it governs
// as an object ('the tests missing from `x`', 'Absent a config, ... `x`', '`x` when the var is absent'), nor 'is missing
// nothing' (the final review's M6, 2026-11-10: a clause-wide absence word hid seven real claims).
// The prose read here has its code spans blanked to spaces, so a list's other paths are whitespace between its `and`s.
const SUBJECT_ABSENT = /^(?:\s*(?:,|\band\b|\bor\b)\s*)*\s*(?:(?:folder|directory|dir|file|path)s?\s+|(?:folders|directories)\s+)?(?:is|are)\s+(?:absent|missing)\b(?!\s+nothing\b)/i;
const CLAUSE_END = /[.;!?](?=\s|$)|\s-\s|\|/g;
// A one-dot word that names a kind of copy or a reserved domain (`.template`, `.example`, `.invalid`),
// never a dotfile of its own.
const SUFFIX_WORDS = new Set(['template', 'tmpl', 'example', 'sample', 'dist', 'default', 'local', 'orig', 'bak', 'invalid', 'test', 'localhost']);
const CMDLET = /^[A-Z][a-z]+-[A-Z][A-Za-z]+$/;
const PLACEHOLDER = /__[A-Z][A-Z0-9_]*__/g;
const SHINGLE = 8;

const WHY = {
    path: 'does not exist',
    command: 'not on PATH',
    placeholder: "the template's placeholder was never filled",
    todo: 'a TODO left in the live text',
    template: "still the template's own authoring text - replace it with this project's",
    'stack-rules': "the stack's rules list - every rule loads itself, so this section only repeats them; remove it",
};
type WhyKind = keyof typeof WHY;
const endsWithPath = (list: string[], p: string): boolean => list.some((x) => x === p || x.endsWith(`/${p}`));
// A .NET part folder carries the solution's prefix - `src/Acme.Bot/` - and an instruction file names it by the part
// alone (`Bot/Program.cs`). Only a path with a folder in it: a bare `Settings.json` is never `Acme.Settings.json`.
const endsWithPart = (list: string[], p: string): boolean => p.includes('/') && list.some((x) =>
{
    const at = x.length - p.length - 1;
    return at > 0 && x.endsWith(`.${p}`) && x[at - 1] !== '/';
});

// A line the user kept on purpose carries this marker in a comment, and no row is raised on it again -
// validate re-asked the same kept rows every run (audit 2026-10-10 C24).
const KEEP_MARKER = /<!--\s*agents-md-check:\s*keep\s*-->/;

// Code spans joined only by list separators - `a`, `b` or `c` - are one list; a list holding a glob is a list of attach
// patterns, and a bare name in it (`nuget.config` beside `**/*.csproj`) is a pattern, never a claimed path. Audit
// 2026-10-11 SD04: two such rows on every run in six sessions, all correct text.
const LIST_SEP = /^\s*(?:[,/]\s*)?(?:(?:or|and)\s+)?$/i;
function patternSpans(line: string, spans: Span[]): Set<number>
{
    const out = new Set<number>();
    let group: number[] = [];
    const close = (): void => { if (group.some((k) => spans[k]?.text.includes('*'))) for (const k of group) out.add(k); group = []; };
    spans.forEach((s, k) =>
    {
        const prev = spans[k - 1];
        if (group.length && prev && !LIST_SEP.test(line.slice(prev.col + prev.text.length + 2, s.col))) close();
        group.push(k);
    });
    close();
    return out;
}
// A line that places what it names in the parent directory ('exists at the parent directory', 'one level up') is read
// from there as well (audit 2026-10-11 SD04: a run script beside the repo raised a row on every run of four sessions).
const PARENT_DIR = /\bparent\s+(?:directory|folder|dir)\b|\b(?:one|a)\s+(?:level|folder|directory)\s+(?:up|above)\b/i;
// A line naming a generated rule points at it, as the outline asks - its words are no copied authoring text (audit
// 2026-10-11 SD04, session 5e550050: a correct pointer reworded to silence the row). The generated rules by name
// (scripts/install/selection.mts GENERATED_FILES: the architecture marker an install not yet past the 2026-10-29 merge
// still holds, the one awareness rule of 2026-10-16, the 2.8.0 preferences rule, and the awareness names before the merge) plus the `alfred-project-*` / `project-*` spellings
// before them - every other `alfred-*` stem is the shipped baseline's, never generated. agents-md-check.test.mts holds
// this list to the rules the capture skills write.
// alfred-preferences.md ships since 2026-10-21 (it was the preferences capture's), and project-code-style.md is an older install's.
export const GENERATED_STEM = '(?:alfred-(?:architecture|awareness|related-context|agent-awareness)|(?:alfred-)?project-[a-z0-9-]+)';
const GENERATED_RULE_REF = new RegExp(`(?:^|[\\s\`/])${GENERATED_STEM}\\.md\\b`);

// True when the clause holding columns [from, to) of `prose` denies what it names.
function denied(prose: string, from: number, to: number): boolean
{
    let start = 0;
    let end = prose.length;
    for (const m of prose.matchAll(CLAUSE_END))
    {
        if (m.index + m[0].length <= from) start = m.index + m[0].length;
        else if (m.index >= to) { end = m.index; break; }
    }
    return NEGATION.test(prose.slice(start, end)) || SUBJECT_ABSENT.test(prose.slice(to, end));
}

export function docsRootOf(root: string): string
{
    try { return (require('../install/copy.mts') as typeof import('../install/copy.mts')).resolveDocsRoot(root); }
    catch { return '.alfred/docs'; }
}

// A code span that names a path, normalized - `{ path, anchored }` - or null when it names something
// else. An absolute or home path is the machine's, a leading-slash word a slash command (`/config`), a
// bare extension (`.md`) a kind of file: none of them is judged.
function pathOf(span: string, docsRoot: string): PathRead | null
{
    let s = span.trim().replace(/\\/g, '/').replace(/:\d+(:\d+)?$/, '');
    let anchored = false;
    if (s.startsWith('<docs-path>/')) { s = `${docsRoot.replace(/\/+$/, '')}/${s.slice('<docs-path>/'.length)}`; anchored = true; }
    if (!s || /\s/.test(s) || s.includes('...') || s.includes(':')) return null;
    if (/[*?{}<>$%()[\]=|,;"'`!&^~#]/.test(s) || /^[@/-]/.test(s) || /^\.{1,2}$/.test(s)) return null;
    if (RECEIVER.test(s)) return null;
    const last = s.replace(/\/+$/, '').split('/').pop() ?? '';
    if (/^\.[a-z0-9]+$/.test(last) && FILE_EXT.test(`x${last}`)) return null;
    // A bare dot-token of two dots or more is a suffix (`.api.ts`, `.hbm.xml`), and one naming a kind of
    // copy or a reserved domain is a word - neither is a dotfile.
    if (!s.includes('/') && s.startsWith('.') && (s.slice(1).includes('.') || SUFFIX_WORDS.has(s.slice(1).toLowerCase()))) return null;
    if (/^\.{1,2}\//.test(s)) return { path: s, anchored: true };
    if (s.endsWith('/') || /^\.[a-z0-9][a-z0-9._-]*$/.test(last) || FILE_EXT.test(last)) return { path: s, anchored };
    return s.includes('/') ? { path: `?${s}`, anchored } : null;   // a slash alone proves nothing - `?` asks for a first segment that exists
}

function spansOf(line: string): Span[]
{
    const spans: Span[] = [];
    for (const m of line.matchAll(/`([^`\n]+)`/g)) spans.push({ text: m[1] ?? '', col: m.index });
    return spans;
}

// The programs a shell line runs, each with the word as written: a trailing comment dropped, chains
// split, prompts, env assignments, variables and cmdlets passed over.
function programsOf(line: string): string[]
{
    const out: string[] = [];
    for (const segment of line.replace(/(^|\s)#.*$/, '').split(COMMAND_SPLIT))
    {
        const words = segment.trim().replace(/^\(+/, '').split(/\s+/).filter(Boolean);
        let i = 0;
        while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] ?? '') || words[i] === 'sudo' || words[i] === 'env')) i++;
        const word = words[i];
        if (!word || word.startsWith('$') || CMDLET.test(word) || BUILTINS.has(word) || !PROGRAM.test(word)) continue;
        out.push(word);
    }
    return out;
}

export function checkText({ root, file, text, template = null, locate = (cmd: string) => rt.locate(cmd), isIgnored, index, docsRoot }: CheckInput): ReportedFinding[]
{
    const findings: Finding[] = [];
    const add = (line: number, col: number, kind: WhyKind, what: string, why: string = WHY[kind]): number => findings.push({ file, line, col, kind, what, why });
    const { live } = stripComments(normalize(text));
    const lines = live.split('\n');
    const base = baseOf(root, file);
    const fileDir = path.dirname(path.join(root, file));
    const docs = docsRoot || docsRootOf(root);
    const ignored = isIgnored || ((rel: string) => rt.spawnCommand('git', ['-C', root, 'check-ignore', '-q', '--no-index', '--', rel], { stdio: 'ignore' }).status === 0);
    let tree: TreeIndex | undefined = index;
    const somewhere = (p: string): boolean =>
    {
        tree = tree || projectIndex(root);
        const bare = p.replace(/\/+$/, '');
        const lists = p.endsWith('/') ? [tree.dirs] : [tree.files, tree.dirs];
        return lists.some((list) => endsWithPath(list, bare) || endsWithPart(list, bare));
    };
    let bins: Set<string> | null = null;
    const localBin = (program: string): boolean =>
    {
        tree = tree || projectIndex(root);
        bins = bins || localPrograms(root, tree);
        return bins.has(program);
    };

    // A path counts when it exists from a base the file reads from, when it is unanchored and some path
    // in the project ends with it, when it is a package the project depends on (`driver.js`), or when git
    // ignores it (a local file the setup creates - `.env`, `appsettings.Development.json`, a build output) -
    // except a STALE docs pointer, ignored or not: one under the legacy docs root whose twin sits under
    // the configured root (a docs move), or one under the configured root whose folder exists (a capture
    // ran, the file is not there). Audit 2026-10-10 C24: 13 dead `.claude/docs/...` pointers drew 0 rows. A
    // domain no capture has written yet stays quiet. `anchored` - `./x`, `../x`, a resolved `<docs-path>/x`,
    // an @import - is read from its bases only.
    const pathMissing = (p: string, bases: string[], { anchored = false } = {}): boolean =>
    {
        const target = p.replace(/^\?/, '');
        const candidates = bases.map((b) => path.join(b, target));
        if (candidates.some(exists)) return false;
        if (!anchored && !/^\.{1,2}\//.test(target) && somewhere(target)) return false;
        if (p.startsWith('?') && !bases.some((b) => exists(path.join(b, target.split('/')[0] ?? '')))) return false;   // `origin/main`, `application/json`
        if (!anchored && !target.includes('/') && dependency(target)) return false;
        const rels = candidates.map((c) => posix(path.relative(root, c))).filter((r) => r && !r.startsWith('..'));
        return !rels.some((r) => ignored(r) && !staleDoc(r));
    };
    const LEGACY_DOCS = `${(require('../install/docs.mts') as typeof import('../install/docs.mts')).LEGACY_DOCS_ROOT}/`;
    const docsNow = docs.replace(/^\.\//, '').replace(/\/+$/, '');
    const movedTwin = (rel: string): boolean => rel.startsWith(LEGACY_DOCS) && `${docsNow}/` !== LEGACY_DOCS && exists(path.join(root, docsNow, rel.slice(LEGACY_DOCS.length)));
    const staleDoc = (rel: string): boolean => movedTwin(rel) || (rel.startsWith(`${docsNow}/`) && exists(path.dirname(path.join(root, rel))));
    let deps: Set<string> | null = null;
    const dependency = (name: string): boolean =>
    {
        tree = tree || projectIndex(root);
        deps = deps || dependencyNames(root, tree);
        return deps.has(name);
    };
    // A path under the legacy docs root whose twin under the configured one exists: name the move.
    const movedWhy = (target: string): string => (movedTwin(target)
        ? `does not exist - the docs root is \`${docsNow}\` now, where \`${docsNow}/${target.slice(LEGACY_DOCS.length)}\` does`
        : WHY.path);

    // A `## Rules` section naming the stack's own rules is the list an older template seeded (the user's ruling of
    // 2026-10-21: the rules load themselves, so it only repeats them) - one row at its heading, offered for removal.
    const STACK_RULE_REF = /(?:\.claude|\.alfred\/stack)\/rules\/(?:alfred|baseline)-|`(?:\.claude\/rules\/)?alfred-\*/;
    let rules: { line: number; end: number; stack: boolean; open: boolean } | null = null;

    let fence: { mark: string; lang: string } | null = null;
    let heading = '';
    let heredoc: string | null = null;
    for (let i = 0; i < lines.length; i++)
    {
        const n = i + 1;
        const line = lines[i] ?? '';
        const opener = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/.exec(line);
        const openerMark = opener?.[1] ?? '';
        const openerLang = opener?.[2] ?? '';
        if (fence)
        {
            if (opener && openerMark[0] === fence.mark[0] && openerMark.length >= fence.mark.length && !openerLang) { fence = null; continue; }
            if (!SHELL_LANGS.has(fence.lang)) continue;
            if (heredoc) { if (line.trim() === heredoc) heredoc = null; continue; }
            let cmd = line;
            let start = n;
            while (/\\\s*$/.test(cmd) && i + 1 < lines.length) { cmd = cmd.replace(/\\\s*$/, ' ') + lines[++i]; }
            const prompt = /^\s*(\$|>|PS [^>]*>)\s+/.exec(cmd);
            if (PROMPT_ONLY_LANGS.has(fence.lang) && !prompt) continue;
            cmd = cmd.replace(/^\s*(\$|>|PS [^>]*>)\s+/, '');
            if (!cmd.trim() || /^\s*(#|::|REM\b)/i.test(cmd)) continue;
            const doc = /<<-?\s*['"]?(\w+)['"]?/.exec(cmd);
            if (doc) heredoc = doc[1] ?? null;
            for (const program of programsOf(cmd)) checkProgram(program, start, cmd.indexOf(program));
            continue;
        }
        if (opener) { fence = { mark: openerMark, lang: openerLang.toLowerCase() }; continue; }
        const h = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
        if (h)
        {
            heading = h[2] ?? '';
            const level = (h[1] ?? '').length;
            if (level === 2 && /^Rules\b/i.test(heading)) rules = { line: n, end: lines.length, stack: false, open: true };
            else if (level <= 2 && rules && rules.open) { rules.open = false; rules.end = n - 1; }
        }
        if (rules && rules.open && STACK_RULE_REF.test(line)) rules.stack = true;

        const spans = spansOf(line);
        const patterns = patternSpans(line, spans);
        // A code span MENTIONS a placeholder or a TODO (`__DOCS_ROOT__` is stamped by the installer);
        // only the prose around it is left unfilled.
        const prose = line.replace(/`[^`\n]+`/g, (m) => ' '.repeat(m.length));
        for (const m of prose.matchAll(PLACEHOLDER)) add(n, m.index, 'placeholder', m[0]);
        for (const m of prose.matchAll(/\bTODO\b/g)) add(n, m.index, 'todo', 'TODO');
        const bases = PARENT_DIR.test(prose) ? [...new Set([base, root, path.dirname(base), path.dirname(root)])] : [base, root];

        for (const [k, span] of spans.entries())
        {
            // A dot-token written onto a word (appsettings`.local`) is that word's suffix.
            const suffix = span.text.trim().startsWith('.') && /[\w*]/.test(line[span.col - 1] || '');
            const p = suffix || patterns.has(k) ? null : pathOf(span.text, docs);
            if (p && !denied(prose, span.col, span.col + span.text.length + 2) && pathMissing(p.path, bases, { anchored: p.anchored }))
                add(n, span.col, 'path', p.path.replace(/^\?/, ''), movedWhy(p.path.replace(/^\?/, '')));
            if (COMMAND_HEADING.test(heading) && /\s/.test(span.text.trim()))
                for (const program of programsOf(span.text)) checkProgram(program, n, span.col);
        }
        for (const m of prose.matchAll(/(^|\s)@([^\s`]+)/g))
        {
            const target = (m[2] ?? '').replace(/[.,;:)]+$/, '');
            if (!target || target.startsWith('~') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) continue;
            if (!exists(path.resolve(fileDir, target))) add(n, m.index, 'path', target);
        }
        for (const m of prose.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g))
        {
            const target = (m[1] ?? '').replace(/[#?].*$/, '');
            if (!target || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(m[1] ?? '') || m[1]?.startsWith('#')) continue;
            if (pathMissing(target, [fileDir, base, root], { anchored: true })) add(n, m.index, 'path', target);
        }
    }
    if (template) checkTemplateText();
    if (rules && rules.stack) add(rules.line, 0, 'stack-rules', '## Rules');
    if (unfilledSeed(text, template === null ? readTemplate() : template)) add(1, -1, 'template', 'the template', 'never filled: no section of the project\'s own');
    const kept = new Set(normalize(text).split('\n').map((l, k) => (KEEP_MARKER.test(l) ? k + 1 : 0)).filter(Boolean));
    // The flagged section goes whole, so a path it names is no row of its own (the 2026-10-21 matrix: one fix, four rows);
    // a kept heading has the section checked line by line.
    const listed = (f: Finding): boolean | null => rules && rules.stack && !kept.has(rules.line) && f.kind === 'path' && f.line > rules.line && f.line <= rules.end;
    return findings.filter((f) => !kept.has(f.line) && !listed(f)).sort((a, b) => a.line - b.line || a.col - b.col).map(({ col, ...f }) => f);

    function checkProgram(program: string, line: number, col: number): void
    {
        if (/^(\.{1,2}\/|\/)/.test(program) || (program.includes('/') && !path.isAbsolute(program)))
        {
            if (![base, root].some((b) => exists(path.resolve(b, program)))) add(line, col, 'command', program, WHY.path);
            return;
        }
        // A script in the folder the file reads from (cmd.exe runs `setup.bat` from there), or a binary the
        // project installs, is the project's own - never a PATH question.
        if ([base, root].some((b) => isFile(path.join(b, program))) || localBin(program)) return;
        if (!locate(program)) add(line, col, 'command', program);
    }

    // The template's comment blocks as runs of words; a live paragraph sharing a run of SHINGLE words or
    // more with them was written from the outline, not from the project - a whole outline sentence or
    // one cut short alike. Eight words in a row are no accident.
    function checkTemplateText()
    {
        const words = (text: string): string[] => text.replace(/^\s*(\d+\.|[-*]|#{1,6})\s+/gm, '').split(/\s+/).filter(Boolean);
        // Compared without trailing punctuation: 'versions,' in the live text is the outline's 'versions'.
        const key = (w: string): string => w.replace(/[.,;:!?]+$/, '');
        const tw = words(stripComments(normalize(template)).comments.join('\n')).map(key);
        const shingles = new Set<string>();
        for (let k = 0; k + SHINGLE <= tw.length; k++) shingles.add(tw.slice(k, k + SHINGLE).join(' '));
        if (!shingles.size) return;
        let para: { n: number; text: string }[] = [];
        const flush = (): void =>
        {
            const pw: { w: string; k: string; n: number }[] = [];
            for (const p of para) for (const w of words(p.text)) pw.push({ w, k: key(w), n: p.n });
            para = [];
            for (let k = 0; k + SHINGLE <= pw.length; k++)
            {
                if (!shingles.has(pw.slice(k, k + SHINGLE).map((x) => x.k).join(' '))) continue;
                let end = k + SHINGLE;
                while (end < pw.length && shingles.has(pw.slice(end - SHINGLE + 1, end + 1).map((x) => x.k).join(' '))) end++;
                if (pw.slice(k, end).some((x) => GENERATED_RULE_REF.test(lines[x.n - 1] ?? ''))) { k = end - 1; continue; }
                const run = pw.slice(k, end).map((x) => x.w).join(' ');
                add(present(pw[k]).n, 0, 'template', run.length > 80 ? `${run.slice(0, 77)}...` : run);
                k = end - 1;
            }
        };
        let inFence = false;
        lines.forEach((text, i) =>
        {
            if (/^\s*(`{3,}|~{3,})/.test(text)) { inFence = !inFence; flush(); return; }
            if (inFence || !text.trim()) { flush(); return; }
            para.push({ n: i + 1, text });
        });
        flush();
    }
}

// The files that make Claude Code read the CLAUDE.md files instead of an AGENTS.md on their path
// (code.claude.com/docs/en/memory, 'When Claude Code reads AGENTS.md', read 2026-10-16): ~/.claude/CLAUDE.md, a
// managed CLAUDE.md and .claude/rules/ do not count. The seed lives at .claude/AGENTS.md, so the CLAUDE.md the
// harness's own `init` writes, or one a user adds, turns the project's file off with no message (system audit
// 2026-10-16).
const SHADOWING = ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'];

// The files a memory file imports: `@path` on a live line, read from the importing file's folder - never in an
// HTML comment, a fenced block or a code span, which the harness does not import from either.
function importsOf(file: string): Set<string>
{
    const text = readFileOrNull(file);
    if (text === null) return new Set();
    const out = new Set<string>();
    let inFence = false;
    for (const line of stripComments(normalize(text)).live.split('\n'))
    {
        if (/^\s*(`{3,}|~{3,})/.test(line)) { inFence = !inFence; continue; }
        if (inFence) continue;
        for (const m of line.replace(/`[^`\n]+`/g, (s) => ' '.repeat(s.length)).matchAll(/(^|\s)@([^\s`]+)/g))
        {
            const target = (m[2] ?? '').replace(/[.,;:)]+$/, '');
            if (target && !target.startsWith('~')) out.add(path.resolve(path.dirname(file), target));
        }
    }
    return out;
}

// An AGENTS.md a CLAUDE.md keeps from loading. The root file (and .claude/'s) is read only while none of the three sits
// in the project or any folder above it; a part's only while its own folder holds none. A CLAUDE.md that imports the
// AGENTS.md loads it, and one carrying the keep marker is a choice the user made.
export function shadowedRows(root: string, targets: string[]): ReportedFinding[]
{
    const rows: ReportedFinding[] = [];
    const top = path.resolve(root);
    for (const target of targets.filter((t) => path.basename(t) === 'AGENTS.md'))
    {
        const agents = path.join(top, target);
        const own = path.dirname(target) === '.' || target === posix(path.join('.claude', 'AGENTS.md'));
        const dirs: string[] = [];
        if (own) for (let d = top; ; d = path.dirname(d)) { dirs.push(d); if (path.dirname(d) === d) break; }
        else dirs.push(path.join(top, path.dirname(target)));
        for (const dir of dirs)
            for (const name of SHADOWING)
            {
                const file = path.join(dir, name);
                if (!isFile(file) || importsOf(file).has(agents) || KEEP_MARKER.test(readFileOrNull(file) || '')) continue;
                rows.push({ file: posix(path.relative(top, file)), line: 1, kind: 'shadowed', what: target,
                    why: `is not loaded while this file sits on its path - import it (\`@${posix(path.relative(path.dirname(file), agents))}\`) or set Project instructions to claude-md-and-agents-md in /config` });
            }
    }
    return rows;
}
