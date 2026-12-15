#!/usr/bin/env node
// Deterministic evidence scan (Component A of the evidence layer): read the project's
// package manifests and catalog-named files, match them against the signal definitions in
// meta/evidence.json, and emit the `found` map the selection engine and
// the guided commands consume. Text over checked-in files only - no restore, no network.
// The conclusions are computed per run; the catalog ships only signal DEFINITIONS.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { readWorkspace, subtree } from './install/workspace.mts';
import * as children from './scan-evidence-children/merge.mts';
import * as childValues from './scan-evidence-children/constants.mts';
import { folderList, mergeReports, underFolder } from './scan-evidence-stacks/detect.mts';
import { LIBRARIES_ONLY_LINE, NONE_WORD, STACKS_LINE, STACK_AT_LINE } from './scan-evidence-stacks/constants.mts';
import { detectedStacks, findVersionConflicts, readCapped, relPosix, scan, walk } from './scan-evidence/scan.mts';
import { PROVISIONAL, orientation } from './scan-evidence/orientation.mts';
import { fileURLToPath } from 'node:url';

export { ENTRY_FLAGS, SIGNAL_KINDS, detectedStacks, scan, walk } from './scan-evidence/scan.mts';
export { orientation } from './scan-evidence/orientation.mts';

const ENTRY_FILE = fileURLToPath(new URL('./scan-evidence.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

// --out is the file the session-start block pushes. A provisional file is refreshed; a file the capture wrote, or
// any file beside the capture's own map, is never replaced - the scan exists for a project with NO capture.
function orientationMain(argv: string[], arg: (name: string) => string | null | undefined): void
{
    const root = arg('--root');
    if (!root) { console.error('usage: scan-evidence.js --orientation --root <project> [--out <docs>/awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md]'); process.exit(2); }
    if (!fs.existsSync(root)) { console.error(`scan-evidence: no such root ${root}`); process.exit(1); }
    const out = arg('--out');
    if (out)
    {
        const existing = fs.existsSync(out) ? readCapped(out) : null;
        if (existing !== null && !existing.includes(PROVISIONAL)) { console.error(`scan-evidence: ${out} is not provisional - the architecture capture wrote it; nothing replaced`); process.exit(1); }
        // the map at either home - awareness/ now, architecture/ before the move - means the capture ran
        const docs = path.dirname(path.dirname(out));
        const maps = [path.join(path.dirname(out), 'ARCHITECTURE.md'), path.join(path.dirname(out), 'ARCHITECTURE-AWARENESS.md'),
            path.join(docs, 'awareness', 'ARCHITECTURE-AWARENESS.md'), path.join(docs, 'architecture', 'ARCHITECTURE.md')];
        const map = maps.find(m => fs.existsSync(m));
        if (map) { console.error(`scan-evidence: ${map} exists - the architecture capture already ran here; nothing written`); process.exit(1); }
    }
    const doc = orientation(root);
    if (doc === null) { console.error(`scan-evidence: no manifest recognized under ${root} - nothing to orient from`); process.exit(1); }
    if (!out) { process.stdout.write(doc); return; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, doc);
    process.stdout.write(`wrote ${out} (${Buffer.byteLength(doc)} bytes):\n\n${doc}`);
}

// 2026-11-10 (the user's report on 3.9.2): a shell cwd drifted above the project made `--root .` read another project's
// manifests with no word of it. The scan names the root it read, and warns when it sits below a repo's top or read into
// a nested repo (not in a workspace root, whose child projects are its own to read). Both paths are compared real and
// '/'-separated, case-folded on Windows - Git for Windows prints `C:/...`.
const realOf = (p: string): string => { let resolved = p; try { resolved = fs.realpathSync.native(p); } catch { /* as given */ } return resolved; };
const samePath = (a: string, b: string): boolean =>
{
    const norm = (p: string): string => { const text = realOf(p).split(path.sep).join('/').replace(/\/+$/, ''); return process.platform === 'win32' ? text.toLowerCase() : text; };
    return norm(a) === norm(b);
};
function isWorkspaceRoot(root: string): boolean
{
    try
    {
        const { view } = readWorkspace(root, { env: process.env });
        return view.role === 'root' || (view.children || []).length > 0;
    }
    catch { return false; }
}
// `role` is init's answer to the role ask (`--role root`): init writes the role at its install step, after this scan, so a
// first-time Root answer is not on disk yet (final review 2026-11-10, Important 2).
function rootLines(root: string, nested: string[], role: string = ''): string[]
{
    const real = realOf(root);
    const lines = [`root: ${real}`];
    const topLevel = rt.spawnCommand('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const top = topLevel && topLevel.status === 0 ? String(topLevel.stdout || '').trim() : '';
    if (top && !samePath(top, root)) lines.push(`!! scan-evidence: ${real} is below the repo ${top} - is --root the project?`);
    if (nested.length && role !== 'root' && !isWorkspaceRoot(root))
        lines.push(`!! scan-evidence: signals from nested repos ${nested.join(', ')} - each is its own project; check --root`);
    return lines;
}

// What a failed read says: the error's code where it has one (ENOENT), else its message.
const failureOf = (error: unknown): string => (error instanceof Error ? ('code' in error && typeof error.code === 'string' && error.code !== '' ? error.code : error.message) : String(error));

function main(argv: string[]): void
{
    const arg = (name: string): string | null | undefined => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
    if (argv.includes('--orientation')) return orientationMain(argv, arg);
    const root = arg('--root');
    const catalogPath = arg('--catalog');
    if (!root || !catalogPath) { console.error('usage: scan-evidence.js --root <project> --catalog <evidence.json> [--out <file>] [--role root] [--children <csv|none>] | --orientation --root <project> [--out <file>]'); process.exit(2); }
    let catalog;
    try { catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')); }
    catch (error) { console.error(`scan-evidence: cannot read catalog ${catalogPath}: ${failureOf(error)}`); process.exit(1); }
    if (!fs.existsSync(root)) { console.error(`scan-evidence: no such root ${root}`); process.exit(1); }

    const nested: string[] = [];
    let plan = null;
    if (argv.includes(childValues.FLAG_CHILDREN))
    {
        const value = arg(childValues.FLAG_CHILDREN);
        if (!value) { console.error(`usage: scan-evidence.js ${childValues.FLAG_CHILDREN} <csv|${childValues.NONE}> --root <project> --catalog <evidence.json>`); process.exit(2); }
        plan = children.planChildren(value, subtree(root, { log: (line) => console.error(line) }));
    }
    // One walk per root, read by both the evidence scan and the stack detection (it walked each twice before).
    const walked = (at: string, exclude: string[], into: string[] | null): string[] => walk(at, into, { exclude }).filter(f => !children.underAny(relPosix(at, f), exclude));
    const rootExclude = plan ? plan.rootExclude : [];
    const rootFiles = walked(root, rootExclude, nested);
    const childFiles = new Map((plan ? plan.reads : []).flatMap(({ rel, root: childRoot, exclude }) => (childRoot === undefined ? [] : [[rel, walked(childRoot, exclude, null)] as const])));
    const own = scan(root, catalog, nested, { exclude: rootExclude, files: rootFiles });
    const stacks = mergeReports([detectedStacks(root, { exclude: rootExclude, files: rootFiles }), ...(plan ? plan.reads.flatMap(({ rel, root: childRoot, exclude }) => (childRoot === undefined ? [] : [underFolder(detectedStacks(childRoot, { exclude, files: childFiles.get(rel) ?? null }), rel)])) : [])]);
    const payload: { found: unknown, stacks: string[], stackFolders: Record<string, string[]>, dotnetLibrariesOnly?: true, judgment?: unknown } = { stacks: stacks.stacks, stackFolders: stacks.folders, found: plan ? children.mergeFound(own, plan.reads.map(({ rel, root: childRoot, exclude }) =>
    {
        if (childRoot === undefined) throw new Error(`scan-evidence: planChildren gave the read ${rel} no root`);
        return { rel, found: scan(childRoot, catalog, null, { exclude, files: childFiles.get(rel) ?? null }) };
    })) : own };
    if (stacks.dotnetLibrariesOnly) payload.dotnetLibrariesOnly = true;
    const said = rootLines(root, nested, arg('--role') || '');
    said.push(`${STACKS_LINE}${stacks.stacks.join(', ') || NONE_WORD}`);
    said.push(...stacks.stacks.map((stack) => `${STACK_AT_LINE}${stack}=${folderList(stacks.folders[stack] ?? [])}`));
    if (stacks.dotnetLibrariesOnly) said.push(LIBRARIES_ONLY_LINE);
    if (plan)
    {
        said.push(...plan.reads.map(({ rel }) => `${childValues.CHILD_LINE}${rel}`));
        for (const rel of plan.unknown) console.error(`scan-evidence: ${childValues.FLAG_CHILDREN} ${rel} is not a joined child of ${root} - skipped`);
    }
    const judgmentPath = arg('--judgment');
    if (judgmentPath)
    {
        let judgment;
        try { judgment = JSON.parse(fs.readFileSync(judgmentPath, 'utf8')); }
        catch (error) { console.error(`scan-evidence: cannot read judgment catalog ${judgmentPath}: ${failureOf(error)}`); process.exit(1); }
        payload.judgment = { versionConflicts: findVersionConflicts(root, judgment) };
    }

    const result = JSON.stringify(payload, null, 2);
    const out = arg('--out');
    // With --out the JSON goes to the file and the root lines to stdout; without it stdout stays the JSON alone.
    if (out) { fs.writeFileSync(out, result); process.stdout.write(said.join('\n') + '\n'); }
    else { process.stdout.write(result + '\n'); process.stderr.write(said.join('\n') + '\n'); }
}

if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    main(process.argv.slice(2));
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
