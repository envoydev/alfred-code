// The docs layer, preferences: the layout's move, the style watch and rule it takes along, and what each run says of the scopes, the
// tools inventory and the language servers.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { reasonOf } from '../core/ignore-file.mts';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import type { Log, Spawn, Homes, WatchFile } from './docs-types.mts';
import { CAPTURE, GIT_DOC, PREFERENCES, PREFERENCES_HOMES, STYLE_RULE, STYLE_RULE_HEAD, TOOLS, TOOLS_CODE, TOOLS_LSP_MS, TOOLS_REFRESH_MS, WATCH_FILE } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';
import { isBareObject } from './docs-text.mts';
import { migrateDocsFile, moveOverlays, removeOldDomain } from './docs-old-homes.mts';
import { respellKeys } from './docs-keys.mts';
import { completedKeys, respellFiles } from './docs-respell.mts';
import { seedGitPreferences } from './docs-shipped.mts';
import { OS_LITTER } from '../../stack/hooks/docs-session-constants.mts';

// The capture's scripts are loaded at the call: a snapshot may not have the skill.
const require = createRequire(import.meta.url);

const WATCH_LISTS = ['sourceRoots', 'watch', 'notOwned'] as const;

// THE PREFERENCES LAYOUT (the user's ruling of 2026-10-21): every doc under `preferences/` binds, and the shipped
// alfred-preferences.md rule says when each is read - before code changes, a design plan or a code discussion. The moves
// are DOCS_MIGRATIONS'; what a move leaves broken is here, migrateAwareness' way: the section ids the moved docs and
// watch.json name take the new file keys (`CODE-STYLE#naming` -> `PROJECT-CODE-PREFERENCES#naming`), code-style/watch.json
// joins preferences/watch.json, the branch versions under `.branches/` move to the folder the engine now composes, the old
// folder goes once it holds nothing else, and the generated project-code-style.md goes with it. Then the git doc: the
// crucial house git lines are seeded as GIT-PREFERENCES.md, and an existing one gets each locked entry it lacks - so the
// consent, checkpoint, safety, attribution and checks lines exist in every project.
export function migratePreferences({ projectRoot, base, log = () => {}, spawn = spawnSync }: { projectRoot: string, base: string, log?: Log | undefined, spawn?: Spawn | undefined })
{
    const out: { respelled: string[], overlays: string[], watch: string, git: string, rule: string, scopes: string[], reach: string[], tools: string[] } = { respelled: [], overlays: [], watch: 'none', git: 'none', rule: 'none', scopes: [], reach: [], tools: [] };
    if (!fs.existsSync(projectRoot)) return out;
    const dir = path.join(base, PREFERENCES);
    const keys = completedKeys(base, PREFERENCES, PREFERENCES_HOMES);
    const fix = 're-run /capture-preferences or /capture-awareness project-code-style';
    out.respelled = respellFiles([WATCH_FILE, ...keys.map(([key]) => `${key}.md`)].map((n) => path.join(dir, n)), keys, PREFERENCES, { projectRoot, label: 'preferences', fix, log });
    out.overlays = moveOverlays(base, keys, PREFERENCES, 'preferences', log);
    const style = keys.find(([key]) => key === 'PROJECT-CODE-PREFERENCES');
    if (style)
    {
        out.watch = carryStyleWatch(base, style, log);
        moveStyleReferences(base, log);
        removeOldDomain(path.join(base, 'code-style'), log, { label: 'preferences', docs: new Set(['CODE-STYLE.md']) });
        out.rule = dropStyleRule(projectRoot, log);
    }
    out.git = seedGitPreferences(projectRoot, path.join(dir, GIT_DOC), log);
    out.scopes = deadScopeLines(projectRoot, dir, log);
    out.reach = mismatchLines(projectRoot, dir, log);
    out.tools = toolsRefreshLines(projectRoot, log, { spawn });
    return out;
}

// The tools inventory brought up to date where /capture-preferences tools took one: the snapshot's tools.js re-lists each
// server whose registration changed, in its own process so a server that hangs costs the update at most a minute. Nothing
// when no inventory was taken, or when the snapshot's capture has no refresh yet.
function toolsRefreshLines(projectRoot: string, log: Log, { spawn = spawnSync }: { spawn?: Spawn | undefined } = {}): string[]
{
    let file;
    try { file = (require(TOOLS_CODE) as typeof import('../../stack/skills/capture-preferences/scripts/tools-command.mts')).inventoryPath(projectRoot); } catch { return []; }
    if (!fs.existsSync(file)) return [];
    const r = spawn(process.execPath, [TOOLS, 'refresh', '--project', projectRoot], { cwd: projectRoot, env: process.env, encoding: 'utf8', timeout: TOOLS_REFRESH_MS, windowsHide: true });
    // What it said before a cap or a stop is kept; the reason follows it.
    const out = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
    if (r.error && r.error.code === 'ETIMEDOUT') out.push(`!! tools: the inventory refresh did not finish in ${TOOLS_REFRESH_MS / 1000}s - its recorded tools stand; /capture-preferences tools takes it again`);
    else if (r.status !== 0) out.push(`!! tools: the inventory refresh stopped (${r.error ? r.error.code || r.error.name : `exit ${r.status}`}) - its recorded tools stand; /capture-preferences tools takes it again`);
    for (const line of out) log(`  ${line}`);
    return out;
}

// Whether a language server covers the project (lsp-coverage.mts, spec N2), checked on EVERY run - an inventory or not, a
// docs root pending or not (alfred-code-layers.mts runLayers calls it outside the docs block, final review M8) - by the snapshot's
// tools.js in its own process, so a huge tree costs the run at most its cap; the tool order reads the file.
// It speaks only when the result changed, so a re-run is quiet.
export function lspCoverageLines(projectRoot: string, log: Log, { spawn = spawnSync }: { spawn?: Spawn | undefined } = {}): string[]
{
    if (!fs.existsSync(TOOLS) || !fs.existsSync(projectRoot)) return [];
    const r = spawn(process.execPath, [TOOLS, 'lsp', '--changed-only', '--project', projectRoot], { cwd: projectRoot, env: process.env, encoding: 'utf8', timeout: TOOLS_LSP_MS, windowsHide: true });
    const out = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
    if (r.error && r.error.code === 'ETIMEDOUT') out.push(`!! lsp: the language-server check did not finish in ${TOOLS_LSP_MS / 1000}s - the last result stands; the next run checks again`);
    else if (r.status !== 0) out.push(`!! lsp: the language-server check stopped (${r.error ? r.error.code || r.error.name : `exit ${r.status}`}) - the last result stands; the next run checks again`);
    for (const line of out) log(`  ${line}`);
    return out;
}

// A code or architecture entry's Scope: glob that reaches no file: the hook hands that entry over for no edit (the user's
// ruling of 2026-10-22), so each is named on every run until it is fixed - through the capture's own reader, so lint and
// the update judge a glob one way. Nothing when the snapshot's capture has no reader yet.
function deadScopeLines(projectRoot: string, dir: string, log: Log): string[]
{
    let found: { doc: { abs: string, file: string }, id: string, glob: string }[];
    try { found = (require(CAPTURE) as typeof import('../../stack/skills/capture-preferences/scripts/preferences-command.mts')).deadScopes(projectRoot, dir); } catch { return []; }
    for (const x of found)
        log(`  !! preferences: ${relPosix(projectRoot, x.doc.abs)} ${x.id} Scope: \`${x.glob}\` reaches no file - the first-edit hold hands ${x.id} over for no edit; fix the pattern through /capture-preferences`);
    return found.map((x) => `${x.doc.file} ${x.id} ${x.glob}`);
}
// A Scope: aimed at the wrong existing folder reaches files, so no line above names it; a Check: that measures files its
// Scope: never reaches is the one sign a script can see (the capture's reader, so lint and the update judge it one way).
function mismatchLines(projectRoot: string, dir: string, log: Log): string[]
{
    let found: { doc: { abs: string, file: string }, id: string, files: string, sample: string, count: number }[];
    try { found = (require(CAPTURE) as typeof import('../../stack/skills/capture-preferences/scripts/preferences-command.mts')).scopeMismatches(projectRoot, dir); } catch { return []; }
    for (const x of found)
        log(`  !! preferences: ${relPosix(projectRoot, x.doc.abs)} ${x.id} Check: reaches ${x.files} its Scope: does not (${x.sample}) - the first-edit hold hands ${x.id} over only where its Scope: reaches; widen the Scope: or narrow the Check: through /capture-preferences`);
    return found.map((x) => `${x.doc.file} ${x.id} ${x.count}`);
}

// code-style/watch.json asks whether a language's section still holds when its files change - the code style is kept
// current from there. 'moved' (into an absent or `{}` preferences/watch.json), 'merged' (beside the entries that file
// holds), 'kept' (one of the two is not valid JSON, or a list in it is no list - named) or 'none'. The stack's own `{}` switch-on carries nothing.
function carryStyleWatch(base: string, style: [string, Homes], log: Log): 'none' | 'kept' | 'merged' | 'moved'
{
    const from = path.join(base, 'code-style', WATCH_FILE);
    const to = path.join(base, PREFERENCES, WATCH_FILE);
    let text;
    try { text = fs.readFileSync(from, 'utf8'); } catch { return 'none'; }
    if (isBareObject(text)) return 'none';
    const kept = (why: string): 'kept' => { log(`  !! docs migration (preferences): code-style/watch.json is left in place - ${why}; merge it by hand into preferences/watch.json`); return 'kept'; };
    const object = (t: string): WatchFile => { const v = parseJson(t); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object'); return v; };
    const respelled = respellKeys(text, [style], PREFERENCES);
    let theirs;
    try { theirs = object(respelled); } catch { return kept('it is not valid JSON'); }
    let current = null;
    try { current = fs.readFileSync(to, 'utf8'); } catch { /* absent - the style's entries become the file */ }
    let ours = null;
    if (current !== null && !isBareObject(current))
    {
        try { ours = object(current); } catch { return kept('preferences/watch.json is not valid JSON'); }
    }
    let next = respelled;
    if (ours)
    {
        // a list a hand edit left as a string or an object has no entries to join: spread, its characters would land in the file
        const notList = WATCH_LISTS.find((name) => [ours, theirs].some((data) => data[name] && !Array.isArray(data[name])));
        if (notList) return kept(`${notList} is not a list in one of the two files`);
        const union = (a: string[] | undefined, b: string[] | undefined): string[] => [...new Set([...(a || []), ...(b || [])])];
        const merged = { ...theirs, ...ours };
        if (ours.sourceRoots || theirs.sourceRoots) merged.sourceRoots = union(ours.sourceRoots, theirs.sourceRoots);
        if (ours.watch || theirs.watch) merged.watch = [...(ours.watch || []), ...(theirs.watch || [])];
        if (ours.notOwned || theirs.notOwned) merged.notOwned = union(ours.notOwned, theirs.notOwned);
        next = stringifyLike(merged, formatOf(current));
    }
    try { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, next); fs.rmSync(from); }
    catch (err) { return kept(`it could not be carried over (${reasonOf(err)})`); }
    log(`  docs migration (preferences): code-style/watch.json ${ours ? 'merged into' : '->'} preferences/watch.json - its section ids re-spelled`);
    return ours ? 'merged' : 'moved';
}

// The style doc's overflow, absent-only: a file already in preferences/references/ keeps the old one where it is.
function moveStyleReferences(base: string, log: Log): void
{
    const from = path.join(base, 'code-style', 'references');
    let names;
    try { names = fs.readdirSync(from).filter((n) => !OS_LITTER.has(n)); } catch { return; }
    for (const name of names)
        migrateDocsFile(path.join(from, name), path.join(base, PREFERENCES, 'references', name), 'preferences', { log });
}

// The generated rule was the style doc's condensed copy, loaded wherever a matching file was touched; the doc is read on
// trigger now (alfred-preferences.md), so the copy goes - only the capture's own text, and only once the doc moved.
function dropStyleRule(projectRoot: string, log: Log): 'none' | 'kept' | 'failed' | 'removed'
{
    const file = path.join(projectRoot, '.claude', 'rules', STYLE_RULE);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return 'none'; }
    if (!STYLE_RULE_HEAD.test(text))
    {
        log(`  !! .claude/rules/${STYLE_RULE} is not the capture's text, so it was kept - the code style is read from preferences/PROJECT-CODE-PREFERENCES.md now; remove the rule by hand`);
        return 'kept';
    }
    try { fs.rmSync(file); }
    catch (err) { log(`  !! .claude/rules/${STYLE_RULE} could not be removed (${reasonOf(err)}) - remove it by hand`); return 'failed'; }
    log(`  docs migration (preferences): .claude/rules/${STYLE_RULE} removed - the code style is preferences/PROJECT-CODE-PREFERENCES.md, read before any code change`);
    return 'removed';
}
