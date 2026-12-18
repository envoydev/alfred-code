#!/usr/bin/env node
'use strict';
// check-plan-page - the mechanical half of a plan page's check, from habits-explain-topic's plan track:
//
//   node check-plan-page.js <page.html> <plan.md>
//
// It reads the page and the plan and prints PASS, or one line per failure (exit 0 or 1). It checks the tags close,
// the ids are unique, each <svg> has a viewBox and a name that exists, the required sections come in order, the
// summary has its three paragraphs, each plan task has one step in plan order that quotes its acceptance: line and
// shows its estimate, no sentence runs over 20 words in a step or 25 elsewhere, and the page loads nothing from the
// web and holds no script (the spec's D6). What stays judgment: in a diagram, the elements inside the viewBox with no
// overlaps; the diagram labels; the render; the plan's facts against the explanation. Built-ins only, read-only.
import fs from 'node:fs';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EXIT, MESSAGE } from './check-plan-page-constants.mts';
import { idProblems, offlineProblems, parsePage, svgProblems } from './check-plan-page-html.mts';
import { planTasks } from './check-plan-page-plan.mts';
import { procedureProblems, sectionProblems, summaryProblems } from './check-plan-page-structure.mts';
import { languageProblems } from './check-plan-page-text.mts';

export { SECTION_IDS } from './check-plan-page-constants.mts';
export { planTasks } from './check-plan-page-plan.mts';

const ENTRY_FILE = fileURLToPath(new URL('./check-plan-page.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// The failure lines for a page against its plan's Markdown; empty for a pass.
export function checkPage(html: string, planMarkdown: string): string[]
{
    const { tokens, elements, tagProblems } = parsePage(html);
    return [
        ...tagProblems,
        ...idProblems(elements),
        ...svgProblems(elements),
        ...sectionProblems(elements),
        ...summaryProblems(elements),
        ...procedureProblems(tokens, elements, planTasks(planMarkdown)),
        ...languageProblems(tokens, elements),
        ...offlineProblems(tokens),
    ];
}

export function main(argv: string[]): number
{
    const [pagePath, planPath] = argv;
    if (argv.length !== 2 || pagePath === undefined || planPath === undefined)
    {
        process.stdout.write(`${MESSAGE.usage}\n`);
        return EXIT.fail;
    }
    const texts: string[] = [];
    for (const file of [pagePath, planPath])
    {
        try { texts.push(fs.readFileSync(file, 'utf8')); }
        catch { process.stdout.write(`cannot read ${file}\n`); return EXIT.fail; }
    }
    const failures = checkPage(texts[0] ?? '', texts[1] ?? '');
    process.stdout.write(`${failures.length === 0 ? MESSAGE.pass : failures.join('\n')}\n`);
    return failures.length === 0 ? EXIT.pass : EXIT.fail;
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
