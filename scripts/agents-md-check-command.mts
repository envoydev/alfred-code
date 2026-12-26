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
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDocsRoot } from './install/copy.mts';
import { parseArguments } from './agents-md-check/arguments.mts';
import { EXIT, NOTHING_TO_CHECK, REPORT, USAGE } from './agents-md-check/constants.mts';
import { TEMPLATE_DEFAULT, checkText, findFiles, projectTree, readFileOrNull, readTarget, shadowedRows } from './agents-md-check/effects.mts';
import { outlineRows, outlineSections } from './agents-md-check/outline.mts';
import { findingLines, sizeLine } from './agents-md-check/report.mts';
import type { Output, ReportedFinding } from './agents-md-check/types.mts';
export { GENERATED_STEM } from './agents-md-check/constants.mts';
export { checkText, findFiles, shadowedRows };

const ENTRY_FILE = fileURLToPath(new URL('./agents-md-check.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// Hands each file's text to `visit` in order; the first one it cannot read stops the run.
function visitFiles(root: string, files: readonly string[], { err }: Output, visit: (file: string, text: string) => void): number
{
    for (const file of files)
    {
        const read = readTarget(path.join(root, file));
        if ('problem' in read) { err(`${REPORT}: ${file} unreadable (${read.problem})\n`); return EXIT.usage; }
        visit(file, read.text);
    }
    return EXIT.clean;
}

function checkMain(root: string, files: readonly string[], template: string | null, output: Output): number
{
    const docsRoot = resolveDocsRoot(root);
    const tree = projectTree(root);
    const findings: ReportedFinding[] = [];
    const code = visitFiles(root, files, output, (file, text) => { findings.push(...checkText({ root, file, text, template, docsRoot, tree })); });
    if (code !== EXIT.clean) return code;
    findings.push(...shadowedRows(root, files));
    for (const line of findingLines(findings, files.length)) output.out(`${line}\n`);
    return findings.length ? EXIT.findings : EXIT.clean;
}

function main(argv: readonly string[], output: Output): number
{
    const args = parseArguments(argv, process.cwd());
    if (args === null) { output.err(`${USAGE}\n`); return EXIT.usage; }
    const { mode, root } = args;
    const templateFile = args.templateFile ?? TEMPLATE_DEFAULT;
    const template = readFileOrNull(templateFile);
    const sections = mode === 'outline' ? outlineSections(template ?? '') : [];
    if (mode === 'outline' && !sections.length) { output.err(`${REPORT}: the template's authoring outline is unreadable - no section list to compare against\n`); return EXIT.usage; }
    if (mode === 'check' && template === null) output.err(`${REPORT}: template ${templateFile} unreadable - the template-text check did not run\n`);
    const files = args.files.length ? args.files : findFiles(root);
    if (!files.length) { output.out(`${NOTHING_TO_CHECK}\n`); return EXIT.clean; }
    if (mode === 'list') return visitFiles(root, files, output, (file, text) => output.out(`${sizeLine(file, text, template)}\n`));
    if (mode === 'outline') return visitFiles(root, files, output, (file, text) => { for (const row of outlineRows(file, text, sections)) output.out(`${row}\n`); });
    return checkMain(root, files, template, output);
}

// The hook prelude puts a project's variables into process.env as it loads, so only the command's own process loads it.
async function start(): Promise<void>
{
    const { blockingStdio } = await import('../stack/hooks/hook-prelude.mts');
    blockingStdio();
    process.exit(main(process.argv.slice(2), { out: (text) => process.stdout.write(text), err: (text) => process.stderr.write(text) }));
}

if (IS_MAIN) void start();
