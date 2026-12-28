// The check of one instruction file against the project it describes (scripts/agents-md-check/). Pure: every question about
// the disk, git and the machine goes to the ProjectTree the caller hands in.
import path from 'node:path';
import { CLAUDE_DIR, COMMAND_HEADING, HEADING, HEREDOC, KEEP_MARKER, LINE_CONTINUED, LINK, NEVER_FILLED, PARENT_DIR, PLACEHOLDER, PROGRAM_PATH, PROMPT,
    PROMPT_ONLY_LANGS, RELATIVE_PATH, RULES_HEADING, SHELL_COMMENT_LINE, SHELL_LANGS, STACK_RULE_REF, TODO_MARK, URL_SCHEME, WHY } from './constants.mts';
import { isInside, relPosix } from '../core/paths.mts';
import { decodedTarget, isDenied, pathIn, patternSpans, programsOf, trimSlashes } from './claims.mts';
import { fenceAfter, importsIn, normalize, proseOf, spanEnd, spansOf, stripComments } from './markdown.mts';
import { templateRuns, unfilledSeed } from './template.mts';
import type { Fence, FileToCheck, Finding, FindingKind, PathRead, ProjectTree, ProseLine, ReportedFinding, RulesSection, ShellLine } from './types.mts';

// The folder a file's relative paths are read from: its own, except `.claude/AGENTS.md` and
// `.claude/CLAUDE.md`, which are the project's own file and names paths from the project root.
function baseOf(root: string, file: string): string
{
    const dir = path.dirname(path.join(root, file));
    return path.basename(dir) === CLAUDE_DIR ? path.dirname(dir) : dir;
}

const endsWithPath = (list: readonly string[], wanted: string): boolean => list.some((known) => known === wanted || known.endsWith(`/${wanted}`));
// A .NET part folder carries the solution's prefix - `src/Acme.Bot/` - and an instruction file names it by the part
// alone (`Bot/Program.cs`). Only a path with a folder in it: a bare `Settings.json` is never `Acme.Settings.json`.
const endsWithPart = (list: readonly string[], wanted: string): boolean => wanted.includes('/') && list.some((known) =>
{
    const at = known.length - wanted.length - 1;
    return at > 0 && known.endsWith(`.${wanted}`) && known[at - 1] !== '/';
});

// Is a named path missing, and why. It exists from a base the file reads from; unanchored, also where some path in the
// project ends with it or a package bears its name; and it is no finding where git ignores it (a local file the setup creates
// - `.env`, a build output) - except a STALE docs pointer, ignored or not: one under the legacy docs root whose twin sits
// under the configured root (a docs move), or one under the configured root whose folder exists (a capture ran, the file is
// not there). A domain no capture has written yet stays quiet.
function pathJudge({ root, docsRoot, legacyDocsRoot }: FileToCheck, tree: ProjectTree)
{
    const docs = trimSlashes(docsRoot.replace(/^\.\//, ''));
    const legacy = `${legacyDocsRoot}/`;
    const isSomewhere = (named: string): boolean =>
    {
        const { files, dirs } = tree.index();
        const bare = trimSlashes(named);
        return (named.endsWith('/') ? [dirs] : [files, dirs]).some((list) => endsWithPath(list, bare) || endsWithPart(list, bare));
    };
    const hasMovedTwin = (rel: string): boolean => rel.startsWith(legacy) && `${docs}/` !== legacy && tree.exists(path.join(root, docs, rel.slice(legacy.length)));
    const isStaleDoc = (rel: string): boolean => hasMovedTwin(rel) || (rel.startsWith(`${docs}/`) && tree.exists(path.dirname(path.join(root, rel))));
    return {
        isMissing({ path: named, anchored, needsFirstSegment }: PathRead, bases: readonly string[]): boolean
        {
            const candidates = bases.map((base) => path.join(base, named));
            if (candidates.some(tree.exists)) return false;
            if (!anchored && !RELATIVE_PATH.test(named) && isSomewhere(named)) return false;
            // `origin/main`, `application/json`
            if (needsFirstSegment && !bases.some((base) => tree.exists(path.join(base, named.split('/')[0] ?? '')))) return false;
            if (!anchored && !named.includes('/') && tree.packages().has(named)) return false;
            const inProject = candidates.filter((file) => isInside(root, file)).map((file) => relPosix(root, file)).filter((rel) => rel);
            return !inProject.some((rel) => tree.isIgnored(rel) && !isStaleDoc(rel));
        },
        // A path under the legacy docs root whose twin under the configured one exists: name the move.
        why: (named: string): string => (hasMovedTwin(named)
            ? `${WHY.path} - the docs root is \`${docs}\` now, where \`${docs}/${named.slice(legacy.length)}\` does`
            : WHY.path),
    };
}

// Why a program does not resolve, or null when it does. A script in the folder the file reads from (cmd.exe runs `setup.bat`
// from there) and a binary the project installs are the project's own - never a PATH question.
function programProblem(program: string, bases: readonly string[], tree: ProjectTree): string | null
{
    if (PROGRAM_PATH.test(program) || (program.includes('/') && !path.isAbsolute(program)))
        return bases.some((base) => tree.exists(path.resolve(base, program))) ? null : WHY.path;
    if (bases.some((base) => tree.isFile(path.join(base, program))) || tree.programs().has(program)) return null;
    return tree.locate(program) ? null : WHY.command;
}

// The live lines sorted by how they are read: the commands of the shell blocks, their continuations joined and their heredoc
// bodies left out, and the prose outside every fence with the heading it stands under.
function readLines(lines: readonly string[]): { commands: ShellLine[]; prose: ProseLine[] }
{
    const commands: ShellLine[] = [];
    const prose: ProseLine[] = [];
    let fence: Fence | null = null;
    let heading = '';
    let heredoc: string | null = null;
    for (let at = 0; at < lines.length; at++)
    {
        const text = lines[at] ?? '';
        const number = at + 1;
        const before = fence;
        fence = fenceAfter(text, before);
        if (before === null)
        {
            if (fence !== null) continue;
            heading = HEADING.exec(text)?.[2] ?? heading;
            prose.push({ number, text, heading });
            continue;
        }
        if (fence === null) heredoc = null;
        if (fence === null || !SHELL_LANGS.has(fence.lang)) continue;
        if (heredoc !== null)
        {
            if (text.trim() === heredoc) heredoc = null;
            continue;
        }
        let command = text;
        while (LINE_CONTINUED.test(command) && at + 1 < lines.length) command = command.replace(LINE_CONTINUED, ' ') + (lines[++at] ?? '');
        if (PROMPT_ONLY_LANGS.has(fence.lang) && !PROMPT.test(command)) continue;
        command = command.replace(PROMPT, '');
        if (!command.trim() || SHELL_COMMENT_LINE.test(command)) continue;
        heredoc = HEREDOC.exec(command)?.[1] ?? null;
        commands.push({ number, command });
    }
    return { commands, prose };
}

// The `## Rules` section that names the stack's own rules: the list an older template seeded, which only repeats rules that
// load themselves - one row at its heading, offered for removal.
function stackRulesSection(prose: readonly ProseLine[], lineCount: number): RulesSection | null
{
    let section: RulesSection | null = null;
    let isOpen = false;
    let namesStack = false;
    for (const { number, text } of prose)
    {
        const heading = HEADING.exec(text);
        const level = heading?.[1]?.length ?? 0;
        if (level === 2 && RULES_HEADING.test(heading?.[2] ?? ''))
        {
            section = { line: number, end: lineCount };
            isOpen = true;
            namesStack = false;
        }
        else if (section && isOpen && level > 0 && level <= 2)
        {
            section.end = number - 1;
            isOpen = false;
        }
        if (isOpen && STACK_RULE_REF.test(text)) namesStack = true;
    }
    return namesStack ? section : null;
}

export function checkFile(input: FileToCheck, tree: ProjectTree): ReportedFinding[]
{
    const { root, file, text, template, seedTemplate, docsRoot } = input;
    const findings: Finding[] = [];
    const add = (line: number, col: number, kind: FindingKind, what: string, why: string = WHY[kind]): void => { findings.push({ file, line, col, kind, what, why }); };
    const lines = stripComments(normalize(text)).live.split('\n');
    const fileDir = path.dirname(path.join(root, file));
    const base = baseOf(root, file);
    const paths = pathJudge(input, tree);
    const addPrograms = (command: string, line: number, colOf: (program: string) => number): void =>
    {
        for (const program of programsOf(command))
        {
            const problem = programProblem(program, [base, root], tree);
            if (problem !== null) add(line, colOf(program), 'command', program, problem);
        }
    };
    const { commands, prose } = readLines(lines);

    for (const { number, command } of commands) addPrograms(command, number, (program) => command.indexOf(program));
    for (const { number, text: line, heading } of prose)
    {
        const spans = spansOf(line);
        const patterns = patternSpans(line, spans);
        // A code span MENTIONS a placeholder or a TODO (`__DOCS_ROOT__` is stamped by the installer);
        // only the prose around it is left unfilled.
        const words = proseOf(line);
        for (const match of words.matchAll(PLACEHOLDER)) add(number, match.index, 'placeholder', match[0]);
        for (const match of words.matchAll(TODO_MARK)) add(number, match.index, 'todo', match[0]);
        const bases = PARENT_DIR.test(words) ? [...new Set([base, root, path.dirname(base), path.dirname(root)])] : [base, root];
        for (const [at, span] of spans.entries())
        {
            // A dot-token written onto a word (appsettings`.local`) is that word's suffix.
            const isSuffix = span.text.trim().startsWith('.') && /[\w*]/.test(line[span.col - 1] ?? '');
            const named = isSuffix || patterns.has(at) ? null : pathIn(span.text, docsRoot);
            if (named && !isDenied(words, span.col, spanEnd(span)) && paths.isMissing(named, bases)) add(number, span.col, 'path', named.path, paths.why(named.path));
            if (COMMAND_HEADING.test(heading) && /\s/.test(span.text.trim())) addPrograms(span.text, number, () => span.col);
        }
        for (const { target, col } of importsIn(words))
            if (!URL_SCHEME.test(target) && !tree.exists(path.resolve(fileDir, target))) add(number, col, 'path', target);
        for (const match of words.matchAll(LINK))
        {
            const written = match[1] ?? '';
            const target = written.replace(/[#?].*$/, '');
            if (!target || URL_SCHEME.test(written)) continue;
            const isMissing = (name: string): boolean => paths.isMissing({ path: name, anchored: true, needsFirstSegment: false }, [fileDir, base, root]);
            if (isMissing(target) && isMissing(decodedTarget(target))) add(number, match.index, 'path', target);
        }
    }
    if (template) for (const run of templateRuns(lines, template)) add(run.line, 0, 'template', run.text);
    const rules = stackRulesSection(prose, lines.length);
    if (rules) add(rules.line, 0, 'stack-rules', '## Rules');
    if (unfilledSeed(text, seedTemplate)) add(1, -1, 'template', 'the template', NEVER_FILLED);

    const kept = new Set(normalize(text).split('\n').flatMap((line, at) => (KEEP_MARKER.test(line) ? [at + 1] : [])));
    // The flagged section goes whole, so a path it names is no row of its own; a kept heading has the section checked line by line.
    const isCovered = ({ kind, line }: Finding): boolean => rules !== null && !kept.has(rules.line) && kind === 'path' && line > rules.line && line <= rules.end;
    return findings.filter((finding) => !kept.has(finding.line) && !isCovered(finding))
        .sort((one, other) => one.line - other.line || one.col - other.col).map(({ col, ...reported }) => reported);
}
