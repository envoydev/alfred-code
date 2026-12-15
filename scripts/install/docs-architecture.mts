// The docs layer, awareness and architecture: migrateAwareness, the inventory doc, migrateArchitecture and the watch merge.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import { LAYOUT_MOVES, type LayoutMove } from '../../stack/hooks/layout.mts';
import type { Log, Homes, WatchFile } from './docs-types.mts';
import { moveKeepingHistory, removeKeepingHistory } from './docs-plans.mts';
import { moveOverlays, removeOldDomain } from './docs-shipped.mts';
import { migrateLayout } from './docs-layout.mts';
import { respellKeys, keyHits, completedKeys, KEY_RENAMES, ARCH_KEYS, respellFiles, respellTargets, lateKeep, sameNamedFiles, nameForeignRefs, AWARENESS } from './docs-preferences.mts';

// Call-time requires, as in docs.mts (an import cycle).
const require = createRequire(import.meta.url);

const AGENTS_DOC = 'AGENTS-AWARENESS.md';

const AWARENESS_SCRIPT = path.join(import.meta.dirname, '..', '..', 'stack', 'skills', 'capture-awareness', 'scripts', 'awareness-state-command.mts');
// Each awareness doc's earlier homes, as `[folder, file key]` - newest last, the order the moves above ran.
const AWARENESS_HOMES: Record<string, Homes> = {
    'RUN-AND-DEBUG-AWARENESS': [['project-capabilities', 'PROJECT-CAPABILITIES'], ['project-awareness', 'PROJECT-AWARENESS'], ['awareness', 'PROJECT-AWARENESS']],
    'RELATED-PROJECTS-AWARENESS': [['related-projects', 'RELATED-PROJECTS']],
};
const INVENTORY_RULE = 'alfred-agent-awareness.md';

// `renamed`: this run gave the run book its new name, so the lines a respell leaves (a sibling's first_read:, a file the
// stack does not own) are named now, once.
export function migrateAwareness({ projectRoot, base, docsPath, rules = [], renamed = false, log = () => {} }: { projectRoot: string, base: string, docsPath?: string | null | undefined, rules?: string[] | undefined, renamed?: boolean | undefined, log?: Log | undefined })
{
    const out: { respelled: string[], overlays: string[], agents: string, rule: string } = { respelled: [], overlays: [], agents: 'none', rule: 'none' };
    const dir = path.join(base, AWARENESS);
    const keys = completedKeys(base, AWARENESS, AWARENESS_HOMES);
    // The branch versions first, so the respell below reaches them at their new key.
    out.overlays = moveOverlays(base, keys, AWARENESS, 'awareness', log);
    out.respelled = respellFiles(respellTargets(base, rules), keys, AWARENESS, { projectRoot, label: 'awareness', fix: 're-run /capture-awareness', log, nameHeld: renamed });
    if (renamed) nameForeignRefs({ projectRoot, base, keys: completedKeys(base, AWARENESS, { 'RUN-AND-DEBUG-AWARENESS': KEY_RENAMES['RUN-AND-DEBUG-AWARENESS'] }), log });
    for (const folder of ['project-capabilities', 'project-awareness', 'related-projects'])
        removeOldDomain(path.join(base, folder), log, { label: 'awareness', docs: OLD_DOMAIN_DOCS, others: OLD_DOMAIN_OTHERS });
    out.agents = inventoryToDoc({ projectRoot, dir, rules, log });
    out.rule = awarenessRule({ projectRoot, docsPath, log });
    return out;
}

// An old domain folder goes once its doc moved: a `{}` watch.json is the stack's own switch-on (no capture writes an
// entry into the sibling domain), and an empty `references/` folder holds nothing. Anything else keeps it, and is named
// - a folder left silently looked like a live domain (the 2026-10-16 matrix: a 0-byte watch.json). Not named: a doc
// still there (`docs` - its move row said why), and `others` - the run book's credentials file and nested .gitignore,
// which adoptCredentials and pruneNestedIgnores take later in the run.
const OLD_DOMAIN_OTHERS = new Set(['credentials.local.env', '.gitignore']);
const OLD_DOMAIN_DOCS = new Set(['PROJECT-CAPABILITIES.md', 'PROJECT-AWARENESS.md', 'RELATED-PROJECTS.md']);

// 'none' (no inventory rule), 'present' (the doc is there already), 'moved', 'yours' (named), 'failed'. The body moves
// whole, its frontmatter dropped - the doc is imported, so a frontmatter block would reach every session as text.
export function inventoryToDoc({ projectRoot, dir, rules = [], log = () => {} }: { projectRoot: string, dir: string, rules?: string[] | undefined, log?: Log | undefined }): 'none' | 'present' | 'moved' | 'yours' | 'failed'
{
    const file = rules.find((f) => path.basename(f) === INVENTORY_RULE);
    if (!file) return 'none';
    const doc = path.join(dir, AGENTS_DOC);
    if (fs.existsSync(doc)) return 'present';
    const shown = path.relative(projectRoot, file).split(path.sep).join('/');
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return 'none'; }
    if (!/<!--\s*policy-rev:/.test(text))
    {
        log(`  !! ${shown} carries no policy stamp, so it is not the capture's own text and was not moved - re-run /capture-awareness`);
        return 'yours';
    }
    const body = text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n+/, '');
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(doc, body); }
    catch (err) { log(`  !! docs migration (awareness): ${shown} could not become ${AGENTS_DOC} (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - re-run /capture-awareness`); return 'failed'; }
    log(`  docs migration (awareness): ${shown} -> ${path.relative(projectRoot, doc).split(path.sep).join('/')} (its body; the rule goes once alfred-awareness.md imports it)`);
    return 'moved';
}

// The rule, from the capture's own script: its verdict ('not written ...', 'created ...', 'unchanged ...'), or 'failed'.
function awarenessRule({ projectRoot, docsPath, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, log?: Log | undefined }): string
{
    let script;
    try { script = require(AWARENESS_SCRIPT) as typeof import('../../stack/skills/capture-awareness/scripts/awareness-state-command.mts'); }
    catch (err) { log(`  !! awareness: the capture's script could not be loaded (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - re-run /capture-awareness to write .claude/rules/alfred-awareness.md`); return 'failed'; }
    const said: [string, string][] = [];
    const docs = String(docsPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const result = script.writeAwarenessRule(projectRoot, { docs, print: false, say: (label: string, value: string) => said.push([label, value]) });
    // The size lines go with a rule this run wrote; an unchanged rule says nothing, but a doc over its budget, every run.
    const wrote = said.some(([label, value]) => label === 'RULE' && /^(?:created|refreshed)\b/.test(value));
    for (const [label, value] of said)
    {
        // A quiet update says nothing: no doc, nothing to import, or the rule already current.
        if (label === 'IMPORTS' || (label === 'size' && !wrote) || (label === 'RULE' && /^(?:not written - (?:no awareness doc|nothing to import)|unchanged)/.test(value))) continue;
        const warn = label === 'over budget' || /^(?:FAIL|kept)/.test(value) || (label === 'WATCH' && /not valid|not a JSON|could not/.test(value));
        log(`  ${warn ? '!! ' : ''}awareness: ${label.toLowerCase()} - ${value}`);
    }
    return result.code ? 'failed' : result.rule;
}

// THE ARCHITECTURE MOVE (spec 2026-10-29 2.1): the map leaves architecture/ for the ONE awareness domain, flat -
// ARCHITECTURE.md and ORIENTATION.md take the domain's -AWARENESS names (layout.mts ARCH_RENAME), references/ and history/
// keep theirs. Six steps, the first undone whole on a failure: (1) the files, through migrateLayout's own move; (2) the
// watch merge; (3) the branch versions; (4) the respell of every ref the stack wrote, and a `!!` line for each file it
// does not own; (5) the emptied architecture/; (6) the awareness rule, which points at the map and removes the 3.3.0
// marker rule. A marker under <data root>/state/migrations/ holds open a run that threw past step 1, and the next update
// finishes it from what is on disk (D9). With neither the folder nor the marker, a later update runs the LATE pass alone
// (the 3.5.0 review, M7: a teammate's branch merged after the move brings old-key refs back): for each map file at its new
// home it re-spells only the engine's two ref spellings in the files the stack owns and names them in the others, keeping
// every hit a file of that name answers - beside the citer, at the project or docs root, in a docs-root folder (`lateKeep`),
// or anywhere else in the project (`sameNamedFiles`, named in the stack's own files) - and every sub-folder ref a project
// folder answers, so a project's own `ARCHITECTURE.md#x` still survives (the 3.5.1 review, I1 / I2). It first moves any
// branch version the merge brought back under architecture/ (351-m5), and names a path to the old file in a file it does not
// own (`.alfred/docs/architecture/ARCHITECTURE.md#x`, `../architecture/...` - 351-m4), never rewriting one. No marker, watch
// merge or rule write. Returns { moved, kept, merged, overlays, respelled, removed }.
const ARCH = 'architecture';
const ARCH_PENDING = ['state', 'migrations', 'architecture-move.pending'];
export function migrateArchitecture({ projectRoot, docsPath, dataPath, rules = [], log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, rules?: string[] | undefined, log?: Log | undefined })
{
    const base = path.resolve(projectRoot, String(docsPath || '').replace(/\/+$/, ''));
    const marker = path.resolve(projectRoot, String(dataPath || '.alfred'), ...ARCH_PENDING);
    const old = path.join(base, ARCH);
    const out: { moved: string[], kept: string[], merged: string, overlays: string[], respelled: string[], removed: boolean } = { moved: [], kept: [], merged: 'none', overlays: [], respelled: [], removed: false };
    let isDir = false;
    try { isDir = fs.statSync(old).isDirectory(); } catch { isDir = false; }
    const resumed = fs.existsSync(marker);
    if (!isDir && !resumed)
    {
        const keys = completedKeys(base, AWARENESS, ARCH_KEYS);
        if (!keys.length) return out;
        const opts = { projectRoot, label: 'awareness', fix: 're-run /alfred-code:update', log };
        const subs = ['references', 'history'].map((sub) => ([sub, [[ARCH, sub]]] as [string, Homes]));
        // a branch version a teammate's merge brought back under architecture/ moves first, so the respell reaches it (351-m5)
        out.overlays = moveOverlays(base, [...keys, ...subs], AWARENESS, 'awareness', log);
        const targets = respellTargets(base, rules);
        // a hit a file answers stays; one a team file of that name elsewhere answers stays too, named below in the stack's files
        const answered = lateKeep(projectRoot, base);
        const elsewhere = sameNamedFiles(projectRoot, base, [...new Set(keys.flatMap(([, homes]) => homes.map(([, old]) => old)))]);
        const teamFile = (spelled: string): string | undefined => elsewhere.find((rel) => rel === `${spelled}.md` || rel.endsWith(`/${spelled}.md`));
        const keep = (file: string): (spelled: string) => boolean => (spelled) => answered(file)(spelled) || Boolean(teamFile(spelled));
        // a sub-folder ref a project folder of that name answers (`architecture/references/`) stays as written
        const subKeep = (file: string): (spelled: string) => boolean => (spelled) => [path.dirname(file), projectRoot].some((dir) => fs.existsSync(path.join(dir, ...spelled.split('/'))));
        out.respelled = [...new Set([...respellFiles(targets, keys, AWARENESS, { ...opts, late: true, keep }),
            ...respellFiles(targets, subs, AWARENESS, { ...opts, sub: true, keep: subKeep })])];
        const rel = (file: string): string => path.relative(projectRoot, file).split(path.sep).join('/');
        for (const file of targets)
        {
            let text;
            try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
            text.split('\n').forEach((line, i) =>
            {
                const hits = keyHits(line, keys, { late: true, keep: (spelled) => answered(file)(spelled) || !teamFile(spelled) });
                if (!hits.length) return;
                const owners = [...new Set(hits.map((h) => teamFile(h.replace(/(?:\.md)?#.*$/, ''))))];
                log(`  !! docs migration (awareness): ${rel(file)}:${i + 1} names ${hits.join(', ')} - left as written: ${owners.join(', ')} carr${owners.length === 1 ? 'ies that name' : 'y those names'}; re-spell it to the awareness key by hand if it means the map`);
            });
        }
        nameForeignRefs({ projectRoot, base, keys, late: true, keep, log });
        return out;
    }

    const made = [];
    for (let at = path.dirname(marker); !fs.existsSync(at) && path.dirname(at) !== at; at = path.dirname(at)) made.unshift(at);
    const row = LAYOUT_MOVES.find((m) => m.from === ARCH);
    try
    {
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(marker, `${new Date().toISOString()}\n`);
        const layout = migrateLayout({ projectRoot, docsPath, dataPath, log, moves: [({ ...row, lintOnly: false } as LayoutMove)], leave: ['watch.json'], tail: false });
        out.moved = layout.moved;
        out.kept = layout.kept;
    }
    catch (err)
    {
        // migrateLayout put every file back; the marker and the folders made for it go too, so nothing is left half done
        try { fs.rmSync(marker, { force: true }); } catch { /* the error below names the move */ }
        for (const dir of [...made].reverse()) { try { fs.rmdirSync(dir); } catch { /* not empty */ } }
        throw Object.assign((err as Error), { step: 1 });
    }
    const step = <T,>(n: number, fn: () => T): T =>
    {
        try { return fn(); }
        catch (err) { throw Object.assign(new Error(`step ${n} of the architecture move did not finish after the map moved under awareness/: ${(err as Error).message}`, { cause: err }), { step: n }); }
    };
    // A first_read: line and a file the stack does not own are named on the run that moved the map, or finishes one.
    const naming = out.moved.length > 0 || resumed;
    out.merged = step(2, () => mergeArchWatch({ base, log }));
    step(3, () =>
    {
        const keys = [...completedKeys(base, AWARENESS, ARCH_KEYS),
            ...['references', 'history'].filter((sub) => !fs.existsSync(path.join(old, sub))).map((sub) => ([sub, [[ARCH, sub]]] as [string, Homes]))];
        out.overlays = moveOverlays(base, keys, AWARENESS, 'awareness', log);
    });
    step(4, () =>
    {
        const keys = completedKeys(base, AWARENESS, ARCH_KEYS);
        out.respelled = respellFiles(respellTargets(base, rules), keys, AWARENESS, { projectRoot, label: 'awareness', fix: 're-run /alfred-code:update', log, strict: true, nameHeld: naming });
        // the moved sub-folders' domain-qualified refs, with step 3's pairs (final review I1)
        const subs = ['references', 'history'].filter((sub) => !fs.existsSync(path.join(old, sub))).map((sub) => ([sub, [[ARCH, sub]]] as [string, Homes]));
        const more = respellFiles(respellTargets(base, rules), subs, AWARENESS, { projectRoot, label: 'awareness', fix: 're-run /alfred-code:update', log, sub: true });
        out.respelled = [...new Set([...out.respelled, ...more])];
        if (naming) nameForeignRefs({ projectRoot, base, keys, log });
    });
    out.removed = step(5, () => removeOldDomain(old, log, { label: 'awareness' }) || !fs.existsSync(old));
    step(6, () => awarenessRule({ projectRoot, docsPath, log }));
    fs.rmSync(marker, { force: true });
    for (const dir of [path.dirname(marker), ...[...made].reverse()]) { try { fs.rmdirSync(dir); } catch { /* not empty, or gone */ } }
    return out;
}

// STEP 2: architecture/watch.json joins awareness/watch.json - each entry's sections take the new keys and its kind the
// `architecture: ` prefix the part writes; the awareness file's own keys win, the entries are appended and the notOwned
// lists joined; the file keeps the awareness file's BOM, line ending, indent and final newline (the architecture file's
// indent when it shows none). An awareness watch.json of `{}` is written absent-only, even with nothing to merge (D8), so
// the moved map sits in a domain the engine reads. Returns 'none' | 'moved' | 'merged' | 'kept'.
function mergeArchWatch({ base, log }: { base: string, log: Log }): 'none' | 'kept' | 'moved' | 'merged'
{
    const archFile = path.join(base, ARCH, 'watch.json');
    const awFile = path.join(base, AWARENESS, 'watch.json');
    const exists = (f: string): boolean => { try { fs.lstatSync(f); return true; } catch { return false; } };
    const absentOnly = () => { if (!exists(awFile)) { fs.mkdirSync(path.dirname(awFile), { recursive: true }); fs.writeFileSync(awFile, '{}\n'); } };
    const read = (f: string): string | null => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
    const parse = (text: string): WatchFile | string => { try { const d = parseJson(text); return d && typeof d === 'object' && !Array.isArray(d) ? d : 'not a JSON object'; } catch (err) { return `not valid JSON (${(err as Error).message})`; } };
    const archText = read(archFile);
    const arch = archText === null ? null : parse(archText);
    if (arch === null || (typeof arch === 'object' && !Object.keys(arch).length)) { absentOnly(); return 'none'; }
    if (typeof arch === 'string')
    {
        log(`  !! docs migration (awareness): architecture/watch.json is left in place - it is ${arch}; merge its entries into awareness/watch.json by hand`);
        absentOnly();
        return 'kept';
    }
    const keys = Object.entries(ARCH_KEYS);
    const entries = (Array.isArray(arch.watch) ? arch.watch : []).map((e) => (e && typeof e === 'object' && !Array.isArray(e)
        ? { ...e,
            ...(typeof e.kind === 'string' ? { kind: e.kind.startsWith('architecture: ') ? e.kind : `architecture: ${e.kind}` } : {}),
            ...(Array.isArray(e.sections) ? { sections: e.sections.map((x: unknown) => (typeof x === 'string' ? respellKeys(x, keys, AWARENESS, { strict: true }) : x)) } : {}) }
        : e));
    const moved = { ...arch, ...(Array.isArray(arch.watch) ? { watch: entries } : {}) };
    const write = (data: WatchFile, f: import('../../stack/hooks/json-file.mts').JsonFormat) => fs.writeFileSync(awFile, stringifyLike(data, f));
    const awText = read(awFile);
    if (awText === null && !exists(awFile))
    {
        // a staged rename where git tracks it, its new content left unstaged like every respelled doc the move took
        fs.mkdirSync(path.dirname(awFile), { recursive: true });
        moveKeepingHistory(base, archFile, awFile);
        // a write that throws puts the file back, so the resumed run finds it at the old home and prefixes the kinds (351-m6)
        try { write(moved, formatOf(archText)); }
        catch (err) { try { moveKeepingHistory(base, awFile, archFile); } catch { /* the write's error below is the one to name */ } throw err; }
        log('  docs migration (awareness): architecture/watch.json -> awareness/watch.json, each kind prefixed \'architecture: \'');
        return 'moved';
    }
    const aw = awText === null ? 'not readable' : parse(awText);
    if (typeof aw === 'string')
    {
        log(`  !! docs migration (awareness): awareness/watch.json is ${aw} - architecture/watch.json is left in place; fix it, then re-run /alfred-code:update`);
        return 'kept';
    }
    const merged = { ...aw };
    for (const [k, v] of Object.entries(moved))
    {
        if (k === 'watch') merged.watch = [...(Array.isArray(aw.watch) ? aw.watch : []), ...(Array.isArray(v) ? v : [])];
        else if (k === 'notOwned') merged.notOwned = [...new Set([...(Array.isArray(aw.notOwned) ? aw.notOwned : []), ...(Array.isArray(v) ? v : [])])];
        else if (!Object.hasOwn(aw, k)) merged[k] = v;
    }
    const f = formatOf(awText);
    // A watch with no indented line of its own (`{}`) takes the indent of the file merged into it.
    write(merged, /^[ \t]+\S/m.test(awText as string) ? f : { ...f, indent: formatOf(archText).indent });
    removeKeepingHistory(archFile);
    log(`  docs migration (awareness): architecture/watch.json merged into awareness/watch.json - ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}, each kind prefixed 'architecture: '`);
    return 'merged';
}
