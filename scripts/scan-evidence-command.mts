#!/usr/bin/env node
// Deterministic evidence scan (Component A of the evidence layer): read the project's
// package manifests and catalog-named files, match them against the signal definitions in
// meta/evidence.json, and emit the `found` map the selection engine and
// the guided commands consume. Text over checked-in files only - no restore, no network.
// The conclusions are computed per run; the catalog ships only signal DEFINITIONS.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { subtree } from './install/workspace.mts';
import * as childValues from './scan-evidence-children/constants.mts';
import * as children from './scan-evidence-children/merge.mts';
import type { ChildPlan } from './scan-evidence-children/types.mts';
import { EXIT, FLAG } from './scan-evidence/constants.mts';
import { captureInTheWay, detectedStacks, findVersionConflicts, orientation, rootLines, scan, walkOutside } from './scan-evidence/effects.mts';
import type { Catalog, Judgment } from './scan-evidence/types.mts';
import { LIBRARIES_ONLY_LINE, NONE_WORD, STACKS_LINE, STACK_AT_LINE } from './scan-evidence-stacks/constants.mts';
import { folderList, mergeReports, underFolder } from './scan-evidence-stacks/detect.mts';
import type { StackReport } from './scan-evidence-stacks/types.mts';

export { SIGNAL_KINDS } from './scan-evidence/constants.mts';
export { scan, walk } from './scan-evidence/effects.mts';

type Reader = (name: string) => string | null | undefined;

const ENTRY_FILE = fileURLToPath(new URL('./scan-evidence.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

function stop(line: string, code: number = EXIT.failed): never
{
    console.error(line);
    process.exit(code);
}

// --out is the file the session-start block pushes.
function orientationMain(arg: Reader): void
{
    const root = arg(FLAG.root);
    if (!root) stop('usage: scan-evidence.js --orientation --root <project> [--out <docs>/awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md]', EXIT.usage);
    if (!fs.existsSync(root)) stop(`scan-evidence: no such root ${root}`);
    const out = arg(FLAG.out);
    const refusal = out ? captureInTheWay(out) : null;
    if (refusal !== null) stop(`scan-evidence: ${refusal}`);
    const doc = orientation(root);
    if (doc === null) stop(`scan-evidence: no manifest recognized under ${root} - nothing to orient from`);
    if (!out) { process.stdout.write(doc); return; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, doc);
    process.stdout.write(`wrote ${out} (${Buffer.byteLength(doc)} bytes):\n\n${doc}`);
}

// What a failed read says: the error's code where it has one (ENOENT), else its message.
const failureOf = (error: unknown): string => (error instanceof Error ? ('code' in error && typeof error.code === 'string' && error.code !== '' ? error.code : error.message) : String(error));

function readCatalog(file: string, name: string): ReturnType<typeof JSON.parse>
{
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { stop(`scan-evidence: cannot read ${name} ${file}: ${failureOf(error)}`); }
}

function childPlan(argv: readonly string[], arg: Reader, root: string): ChildPlan | null
{
    if (!argv.includes(childValues.FLAG_CHILDREN)) return null;
    const value = arg(childValues.FLAG_CHILDREN);
    if (!value) stop(`usage: scan-evidence.js ${childValues.FLAG_CHILDREN} <csv|${childValues.NONE}> --root <project> --catalog <evidence.json>`, EXIT.usage);
    return children.planChildren(value, subtree(root, { log: (line) => console.error(line) }));
}

// The root and each child read, walked once each and handed to both the evidence scan and the stack detection.
function readProjects(root: string, catalog: Catalog, plan: ChildPlan | null, nested: string[]): { found: ReturnType<typeof children.mergeFound>; stacks: StackReport }
{
    const files = walkOutside(root, plan?.rootExclude ?? [], nested);
    const reads = (plan?.reads ?? []).map((read) => ({ rel: read.rel, root: read.root, files: walkOutside(read.root, read.exclude) }));
    const own = scan(root, catalog, null, { files });
    const stacks = mergeReports([detectedStacks(root, { files }), ...reads.map((read) => underFolder(detectedStacks(read.root, { files: read.files }), read.rel))]);
    return { found: children.mergeFound(own, reads.map((read) => ({ rel: read.rel, found: scan(read.root, catalog, null, { files: read.files }) }))), stacks };
}

function stackLines(stacks: StackReport): string[]
{
    return [
        `${STACKS_LINE}${stacks.stacks.join(', ') || NONE_WORD}`,
        ...stacks.stacks.map((stack) => `${STACK_AT_LINE}${stack}=${folderList(stacks.folders[stack] ?? [])}`),
        ...(stacks.dotnetLibrariesOnly ? [LIBRARIES_ONLY_LINE] : []),
    ];
}

function main(argv: string[]): void
{
    const arg: Reader = (name) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
    if (argv.includes(FLAG.orientation)) return orientationMain(arg);
    const root = arg(FLAG.root);
    const catalogPath = arg(FLAG.catalog);
    if (!root || !catalogPath) stop('usage: scan-evidence.js --root <project> --catalog <evidence.json> [--out <file>] [--role root] [--children <csv|none>] | --orientation --root <project> [--out <file>]', EXIT.usage);
    const catalog: Catalog = readCatalog(catalogPath, 'catalog');
    if (!fs.existsSync(root)) stop(`scan-evidence: no such root ${root}`);

    const plan = childPlan(argv, arg, root);
    const nested: string[] = [];
    const { found, stacks } = readProjects(root, catalog, plan, nested);
    const said = [...rootLines(root, nested, arg(FLAG.role) || ''), ...stackLines(stacks), ...(plan?.reads ?? []).map(({ rel }) => `${childValues.CHILD_LINE}${rel}`)];
    for (const rel of plan?.unknown ?? []) console.error(`scan-evidence: ${childValues.FLAG_CHILDREN} ${rel} is not a joined child of ${root} - skipped`);
    const judgmentPath = arg(FLAG.judgment);
    const judgment: Judgment | null = judgmentPath ? readCatalog(judgmentPath, 'judgment catalog') : null;
    const result = JSON.stringify({
        stacks: stacks.stacks, stackFolders: stacks.folders, found,
        ...(stacks.dotnetLibrariesOnly ? { dotnetLibrariesOnly: true } : {}),
        ...(judgment ? { judgment: { versionConflicts: findVersionConflicts(root, judgment) } } : {}),
    }, null, 2);
    // With --out the JSON goes to the file and the root lines to stdout; without it stdout stays the JSON alone.
    const out = arg(FLAG.out);
    if (out) { fs.writeFileSync(out, result); process.stdout.write(said.join('\n') + '\n'); }
    else { process.stdout.write(result + '\n'); process.stderr.write(said.join('\n') + '\n'); }
}

if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    main(process.argv.slice(2));
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
