// The docs layer, awareness: the awareness layout's move, the inventory doc, the architecture map's move and its watch merge.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { reasonOf } from '../core/ignore-file.mts';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import { DATA_ROOT_DEFAULT } from '../../stack/mcp/data-root.mts';
import { LAYOUT_MOVES, type LayoutMove } from '../../stack/hooks/layout.mts';
import type { Log, Homes, KeepFor, WatchFile } from './docs-types.mts';
import { AGENTS_DOC, ARCH, ARCH_KEYS, ARCH_PENDING, ARCH_SUBS, AWARENESS, AWARENESS_HOMES, AWARENESS_SCRIPT, INVENTORY_RULE, KEY_RENAMES, OLD_AWARENESS_FOLDERS, OLD_DOMAIN_DOCS, OLD_DOMAIN_OTHERS, WATCH_FILE } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';
import { asLf, docsBaseOf, slashed } from './docs-text.mts';
import { moveKeepingHistory, removeKeepingHistory } from './docs-disk.mts';
import { moveOverlays, removeOldDomain } from './docs-old-homes.mts';
import { migrateLayout } from './docs-layout.mts';
import { keyHits, respellKeys } from './docs-keys.mts';
import { completedKeys, lateKeep, nameForeignRefs, respellFiles, respellTargets, sameNamedFiles } from './docs-respell.mts';

// The capture's script is loaded at the call: a snapshot may not have the skill.
const require = createRequire(import.meta.url);

// THE AWARENESS LAYOUT (the user's ruling of 2026-10-16): the inventory, the run book and the sibling doc live in ONE
// domain, `awareness/`, which ONE generated rule, `alfred-awareness.md`, imports into every session. The file moves are
// DOCS_MIGRATIONS'; what a plain move leaves broken is here, once each doc sits at its new home and not its old one: the
// section ids its watch.json and its own text name take the new file key (`PROJECT-CAPABILITIES#build`,
// `RELATED-PROJECTS#acme`), the branch versions under `.branches/` (local versioning) move to the folder the engine now
// composes, and an old folder holding nothing else goes. Then the inventory: the capabilities rule's body becomes
// AGENTS-AWARENESS.md, since a capture never re-runs by itself. Last the rule, written by the capture's own script
// (`--rule`), so an update and a capture write the same bytes; it removes each rule it supersedes only when that rule
// still holds the capture's own text - one the user changed is named and kept.
//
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
    for (const folder of OLD_AWARENESS_FOLDERS)
        removeOldDomain(path.join(base, folder), log, { label: 'awareness', docs: OLD_DOMAIN_DOCS, others: OLD_DOMAIN_OTHERS });
    out.agents = inventoryToDoc({ projectRoot, dir, rules, log });
    out.rule = awarenessRule({ projectRoot, docsPath, log });
    return out;
}

// 'none' (no inventory rule), 'present' (the doc is there already), 'moved', 'yours' (named), 'failed'. The body moves
// whole, its frontmatter dropped - the doc is imported, so a frontmatter block would reach every session as text.
function inventoryToDoc({ projectRoot, dir, rules = [], log = () => {} }: { projectRoot: string, dir: string, rules?: string[] | undefined, log?: Log | undefined }): 'none' | 'present' | 'moved' | 'yours' | 'failed'
{
    const file = rules.find((f) => path.basename(f) === INVENTORY_RULE);
    if (!file) return 'none';
    const doc = path.join(dir, AGENTS_DOC);
    if (fs.existsSync(doc)) return 'present';
    const shown = relPosix(projectRoot, file);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return 'none'; }
    if (!/<!--\s*policy-rev:/.test(text))
    {
        log(`  !! ${shown} carries no policy stamp, so it is not the capture's own text and was not moved - re-run /capture-awareness`);
        return 'yours';
    }
    const body = asLf(text).replace(/^---\n[\s\S]*?\n---\n+/, '');
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(doc, body); }
    catch (err) { log(`  !! docs migration (awareness): ${shown} could not become ${AGENTS_DOC} (${reasonOf(err)}) - re-run /capture-awareness`); return 'failed'; }
    log(`  docs migration (awareness): ${shown} -> ${relPosix(projectRoot, doc)} (its body; the rule goes once alfred-awareness.md imports it)`);
    return 'moved';
}

// The rule, from the capture's own script: its verdict ('not written ...', 'created ...', 'unchanged ...'), or 'failed'.
function awarenessRule({ projectRoot, docsPath, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, log?: Log | undefined }): string
{
    let script;
    try { script = require(AWARENESS_SCRIPT) as typeof import('../../stack/skills/capture-awareness/scripts/awareness-state-command.mts'); }
    catch (err) { log(`  !! awareness: the capture's script could not be loaded (${reasonOf(err)}) - re-run /capture-awareness to write .claude/rules/alfred-awareness.md`); return 'failed'; }
    const said: [string, string][] = [];
    const docs = slashed(docsPath);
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
export function migrateArchitecture({ projectRoot, docsPath, dataPath, rules = [], log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, rules?: string[] | undefined, log?: Log | undefined })
{
    const base = docsBaseOf(projectRoot, docsPath);
    const marker = path.resolve(projectRoot, String(dataPath || DATA_ROOT_DEFAULT), ...ARCH_PENDING);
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
        const subs = ARCH_SUBS.map((sub) => ([sub, [[ARCH, sub]]] as [string, Homes]));
        // a branch version a teammate's merge brought back under architecture/ moves first, so the respell reaches it (351-m5)
        out.overlays = moveOverlays(base, [...keys, ...subs], AWARENESS, 'awareness', log);
        const targets = respellTargets(base, rules);
        // a hit a file answers stays; one a team file of that name elsewhere answers stays too, named below in the stack's files
        const answered = lateKeep(projectRoot, base);
        const elsewhere = sameNamedFiles(projectRoot, base, [...new Set(keys.flatMap(([, homes]) => homes.map(([, old]) => old)))]);
        const teamFile = (spelled: string): string | undefined => elsewhere.find((rel) => rel === `${spelled}.md` || rel.endsWith(`/${spelled}.md`));
        const keep: KeepFor = (file) => (spelled) => answered(file)(spelled) || Boolean(teamFile(spelled));
        // a sub-folder ref a project folder of that name answers (`architecture/references/`) stays as written
        const subKeep: KeepFor = (file) => (spelled) => [path.dirname(file), projectRoot].some((dir) => fs.existsSync(path.join(dir, ...spelled.split('/'))));
        out.respelled = [...new Set([...respellFiles(targets, keys, AWARENESS, { ...opts, late: true, keep }),
            ...respellFiles(targets, subs, AWARENESS, { ...opts, sub: true, keep: subKeep })])];
        const rel = (file: string): string => relPosix(projectRoot, file);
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
        const layout = migrateLayout({ projectRoot, docsPath, dataPath, log, moves: [({ ...row, lintOnly: false } as LayoutMove)], leave: [WATCH_FILE], tail: false });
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
            ...ARCH_SUBS.filter((sub) => !fs.existsSync(path.join(old, sub))).map((sub) => ([sub, [[ARCH, sub]]] as [string, Homes]))];
        out.overlays = moveOverlays(base, keys, AWARENESS, 'awareness', log);
    });
    step(4, () =>
    {
        const keys = completedKeys(base, AWARENESS, ARCH_KEYS);
        out.respelled = respellFiles(respellTargets(base, rules), keys, AWARENESS, { projectRoot, label: 'awareness', fix: 're-run /alfred-code:update', log, strict: true, nameHeld: naming });
        // the moved sub-folders' domain-qualified refs, with step 3's pairs (final review I1)
        const subs = ARCH_SUBS.filter((sub) => !fs.existsSync(path.join(old, sub))).map((sub) => ([sub, [[ARCH, sub]]] as [string, Homes]));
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
    const archFile = path.join(base, ARCH, WATCH_FILE);
    const awFile = path.join(base, AWARENESS, WATCH_FILE);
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
