#!/usr/bin/env node
// A project's AGENTS.md files (and the CLAUDE.md a project already keeps) against the tree they describe.
// Read-only and deterministic - no model call, no network. The AGENTS.md skill runs it as its last step;
// /alfred-code:validate runs it for drift.
//
//   node scripts/agents-md-check.js [--root <dir>] [--file <path> ...] [--template <file>]
//   node scripts/agents-md-check.js --list [--root <dir>]   - the files it would check, each with its size,
//                                                             the untouched seed marked; nothing checked
//   node scripts/agents-md-check.js --outline [--root <dir>] [--file <path> ...]
//                                                           - per file, each numbered section of the template's
//                                                             outline with the heading that holds it, or `lacks`;
//                                                             informational, exit 0 (a lacks row is a candidate
//                                                             addition, never a finding)
//
//   path        - a path the file names does not exist (a code span, an @import, a relative link); a
//                 clause that denies it ('No `x`') claims nothing, a name in a list of glob patterns is a
//                 pattern, and a line placing it in the parent directory is read from there too
//   command     - a command's program does not resolve on PATH or in the project (node_modules/.bin, a
//                 package.json dependency, a dotnet tool manifest, a script in the folder) - a shell
//                 block, or a code span under a commands / setup / build / run heading
//   placeholder - a `__NAME__` placeholder the template seeds is still there
//   todo        - a TODO left in the live text
//   template    - a live line still carries the template's own authoring text
//   stack-rules - a `## Rules` section listing the stack's `alfred-*` rules, which an older template seeded: every
//                 rule loads itself (from `.claude/rules/`, through the plugin where a copy is missing; in Cursor
//                 from `.cursor/rules/`), so the list
//                 only repeats them (the user's ruling of 2026-10-21)
//   shadowed    - a CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md on an AGENTS.md's path keeps Claude Code
//                 from reading it (the project's or any folder above for the root file, a part's own folder for a
//                 part's), unless it imports that AGENTS.md; the row names the CLAUDE.md, line 1
//
// Only the LIVE text is read: HTML comments are stripped from what Claude loads, so they are stripped
// here too, line numbers kept. With no --file it checks the root and .claude/ AGENTS.md and CLAUDE.md and
// every part's own git does not ignore (outside git, the vendored and build folders are skipped by
// name). Exit 1 on any finding, 0 when clean or when the project has neither file, 2 on a usage error.
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { TEMPLATE_DEFAULT, findFiles, normalize, posix, projectIndex, readFileOrNull, stripComments, unfilledSeed } from './agents-md-check/files.mts';
import type { Output, ReportedFinding, Writer } from './agents-md-check/files.mts';
import { checkText, docsRootOf, shadowedRows } from './agents-md-check/check-text.mts';
import { fileURLToPath } from 'node:url';
export { findFiles } from './agents-md-check/files.mts';
export { GENERATED_STEM, checkText, shadowedRows } from './agents-md-check/check-text.mts';
const ENTRY_FILE = fileURLToPath(new URL('./agents-md-check.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);
// A read error as the output names it: its code, else its message.
function readError(e: unknown): string
{
    if (e instanceof Error) return ('code' in e && typeof e.code === 'string' && e.code) || e.message;
    return String(e);
}
const USAGE = 'usage: node agents-md-check.js [--root <dir>] [--file <path> ...] [--template <file>] | --list [--root <dir>] | --outline [--root <dir>] [--file <path> ...]';

function main(argv: string[], { out = (s: string) => process.stdout.write(s), err = (s: string) => process.stderr.write(s) }: Output = {}): number
{
    let root = process.cwd();
    let templateFile = TEMPLATE_DEFAULT;
    const fileArgs: string[] = [];
    let list = false;
    let outline = false;
    for (let i = 0; i < argv.length; i++)
    {
        const flag = argv[i] ?? '';
        const value = argv[i + 1];
        if (flag === '--list') { list = true; continue; }
        if (flag === '--outline') { outline = true; continue; }
        if (['--root', '--file', '--template'].includes(flag) && value && !value.startsWith('--'))
        {
            if (flag === '--root') root = path.resolve(value);
            else if (flag === '--file') fileArgs.push(value);
            else templateFile = path.resolve(value);
            i++;
            continue;
        }
        err(`${USAGE}\n`);
        return 2;
    }
    const files = fileArgs.map((value) => posix(path.relative(root, path.resolve(root, value))));
    if (list) return listMain(root, files.length ? files : findFiles(root), { out, err, template: readFileOrNull(templateFile) });
    if (outline) return outlineMain(root, files.length ? files : findFiles(root), { out, err, template: readFileOrNull(templateFile) });
    const template = readFileOrNull(templateFile);
    if (template === null) err(`agents-md-check: template ${templateFile} unreadable - the template-text check did not run\n`);
    const targets = files.length ? files : findFiles(root);
    if (!targets.length) { out('agents-md-check: no AGENTS.md or CLAUDE.md in this project\n'); return 0; }
    const docsRoot = docsRootOf(root);
    const index = projectIndex(root);
    const findings: ReportedFinding[] = [];
    for (const file of targets)
    {
        let text: string;
        try { text = fs.readFileSync(path.join(root, file), 'utf8'); }
        catch (e) { err(`agents-md-check: ${file} unreadable (${readError(e)})\n`); return 2; }
        findings.push(...checkText({ root, file, text, template, docsRoot, index }));
    }
    findings.push(...shadowedRows(root, targets));
    for (const f of findings) out(`${f.file}:${f.line} ${f.kind}: ${f.what} - ${f.why}\n`);
    if (!findings.length) { out(`agents-md-check: clean (${targets.length} file(s))\n`); return 0; }
    out(`agents-md-check: ${findings.length} finding(s) in ${new Set(findings.map((f) => f.file)).size} file(s)\n`);
    // AC-8 (2026-11-10): the keep marker existed, but this output never named it - a path row is the one a user may
    // have written on purpose. The line starts like the summary, so no `<file>:<line> <kind>:` reader counts it.
    if (findings.some((f) => f.kind === 'path')) out('agents-md-check: a line that names a path on purpose takes <!-- agents-md-check: keep --> and is not checked again\n');
    return 1;
}

function listMain(root: string, targets: string[], { out, err, template = null }: { out: Writer; err: Writer; template?: string | null }): number
{
    if (!targets.length) { out('agents-md-check: no AGENTS.md or CLAUDE.md in this project\n'); return 0; }
    for (const file of targets)
    {
        let text: string;
        try { text = normalize(fs.readFileSync(path.join(root, file), 'utf8')); }
        catch (e) { err(`agents-md-check: ${file} unreadable (${readError(e)})\n`); return 2; }
        const lines = text.replace(/\n$/, '').split('\n').length;
        const seeded = unfilledSeed(text, template);
        out(`${file}: ${lines} lines${seeded ? ', the seeded template (unfilled)' : ''}\n`);
    }
    return 0;
}

// The improve pass's section compare, stated by the script (audit 2026-10-11 SD04, session 5e550049: the compare never
// read the outline and the close said nothing about it). Each numbered section of the template's authoring outline is
// matched against the file's live `##`-`######` headings by its title words or a common heading for it; section 1 is
// the paragraph under the H1. A heuristic listing: `lacks` names a candidate addition, which still needs a fact.
const OUTLINE_STOP = new Set(['what', 'this', 'project', 'is', 'key', 'by', 'the', 'and', 'a', 'of', 'code', 'approach', 'cross', 'cutting']);
const OUTLINE_ALIASES: Record<string, string[]> = {
    stack: ['tech', 'technology', 'dependency', 'dependencies'], setup: ['prerequisite', 'requirement', 'install', 'installation', 'environment', 'env', 'getting'],
    commands: ['build', 'run', 'script', 'usage'], files: ['entry', 'entrypoint'], architecture: ['layer', 'module', 'structure', 'design'],
    patterns: ['idiom'], operational: ['gotcha', 'pitfall', 'caveat', 'runtime'], secrets: ['credential', 'configuration'],
    conventions: ['style'], testing: ['test'], artifact: ['skill'],
};
const stem = (w: string): string => w.toLowerCase().replace(/ing$/, '').replace(/s$/, '');
// Equal stems, or a prefix of four letters or more (`config` / `configuration`) - a shorter one (`run` / `runtime`) lies.
const stemMatch = (a: string, b: string): boolean => { const [s, l]: [string, string] = a.length <= b.length ? [a, b] : [b, a]; return s === l || (s.length >= 4 && l.startsWith(s)); };
function outlineSections(template: string | null): { n: number; title: string }[]
{
    const block = stripComments(normalize(template || '')).comments.find((c) => /Authoring outline/.test(c)) || '';
    return [...block.matchAll(/^\s*(\d+)\.\s+(.+?)\s+-\s/gm)].map((m) => ({ n: Number(m[1]), title: (m[2] ?? '').trim() }));
}
function outlineMain(root: string, targets: string[], { out, err, template = null }: { out: Writer; err: Writer; template?: string | null }): number
{
    const sections = outlineSections(template);
    if (!sections.length) { err('agents-md-check: the template\'s authoring outline is unreadable - no section list to compare against\n'); return 2; }
    if (!targets.length) { out('agents-md-check: no AGENTS.md or CLAUDE.md in this project\n'); return 0; }
    for (const file of targets)
    {
        let text: string;
        try { text = fs.readFileSync(path.join(root, file), 'utf8'); }
        catch (e) { err(`agents-md-check: ${file} unreadable (${readError(e)})\n`); return 2; }
        const lines = stripComments(normalize(text)).live.split('\n');
        const heads: { n: number; text: string; words: string[] }[] = [];
        let intro = 0;
        let seenH1 = false;
        lines.forEach((line, i) =>
        {
            const h = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
            if (h && h[1] === '#') { seenH1 = true; return; }
            if (h) { heads.push({ n: i + 1, text: line.trim(), words: (h[2] ?? '').split(/[^A-Za-z]+/).filter(Boolean).map(stem) }); return; }
            if (seenH1 && !heads.length && !intro && line.trim() && !line.trim().startsWith('@')) intro = i + 1;
        });
        for (const s of sections)
        {
            let where: string | null = null;
            if (s.n === 1) where = intro ? `line ${intro}` : null;
            const keys = s.title.split(/[^A-Za-z]+/).filter((w) => w && !OUTLINE_STOP.has(w.toLowerCase()));
            const want = [...keys, ...keys.flatMap((w) => OUTLINE_ALIASES[w.toLowerCase()] || [])].map(stem);
            if (!where && s.n === 1) want.push(...['overview', 'about', 'purpose', 'introduction'].map(stem));
            const head = where ? null : heads.find((h) => h.words.some((w) => want.some((x) => stemMatch(w, x))));
            if (head) where = `line ${head.n} '${head.text}'`;
            out(`${file}: outline ${s.n}. ${s.title} - ${where ? `has (${where})` : 'lacks'}\n`);
        }
    }
    return 0;
}

if (IS_MAIN)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
