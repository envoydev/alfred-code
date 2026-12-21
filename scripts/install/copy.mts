// THE COPY LAYER - what a run still puts into the project itself.
//
// That is a short list: the rules, the skills and agents NO plugin carries (the extras), and the hook ENGINES with the
// model-window table (alfred-code-command.mts HOOK_ENGINES). Everything else arrives through the project's own plugin
// closure.
//
// Four rules, each one a bug that happened:
//
//   - IDENTICAL CONTENT IS NOT REWRITTEN. An update that rewrites every file makes every file look
//     changed to git, and a project that commits its docs would see a diff per release.
//   - AN IDENTICAL FILE THAT LOST ITS EXEC BIT GETS IT BACK. A re-clone, or a checkout that dropped
//     the mode, leaves a hook that cannot run - and because the content matches, the copy that
//     would have fixed it is skipped. So the bit is re-asserted on the skip path too.
//   - A MISSING SOURCE FILE IS REPORTED AND SKIPPED. One bad file must not take the others down,
//     and the copy already in the project stays: a source that could not be read is a reason to
//     change nothing, never a reason to delete.
//   - THE DESTINATION DIRECTORY IS MADE ON THE WAY, including for a nested path.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { envOf } from '../../stack/hooks/hook-prelude.mts';
import { RANK } from './versioning/constants.mts';

const require = createRequire(import.meta.url);

type Log = (line: string) => void;
/** the text a copy holds for a source text, `rel` the file's path inside the tree */
type Render = (text: string, rel?: string | undefined) => string;
type Report = { keep(category: string, name: string): void, remove(category: string, name: string): void };
const DOCS_ROOT_RULE = 'alfred-docs-root.md';

export function sameContent(a: string, b: string): boolean
{
    try
    {
        const sa = fs.statSync(a);
        const sb = fs.statSync(b);
        if (sa.size !== sb.size) return false;
        return fs.readFileSync(a).equals(fs.readFileSync(b));
    }
    catch { return false; }
}

// The text files a copy-time `render` applies to - the ones a shipped tool name or preload can sit in.
const RENDER_EXT = ['.md', '.mdc', '.js', '.mts', '.json', '.txt'];
// `rel` is the file's path inside the tree syncTree copies (a skill's `SKILL.md`), for a render that touches one file.
const rendered = (src: string, render: Render | null | undefined, rel?: string): Buffer | null => (render && RENDER_EXT.includes(path.extname(src)) ? Buffer.from(render(fs.readFileSync(src, 'utf8'), rel)) : null);
const sameBytes = (body: Buffer, dest: string): boolean => { try { return fs.readFileSync(dest).equals(body); } catch { return false; } };

// `render` (C17): a function of a text file's source, whose result is what the copy holds - compared
// with the copy as it stands, and written only when they differ. Without it the bytes are copied. `folder` (an agent):
// each file lands as `<destDir>/<name>/<file>`, the folder an item of its own.
export function installFromSource({ sourceDir, subdir, label, destDir, files, exec = false, folder = false, render = null, log = () => {}, note = () => {} }: { sourceDir: string, subdir: string, label: string, destDir: string, files: string[], exec?: boolean, folder?: boolean, render?: Render | null | undefined, log?: Log, note?: Log }): { copied: string[], skipped: string[], missing: string[] }
{
    const copied = [];
    const skipped = [];
    const missing = [];
    for (const file of files)
    {
        const src = path.join(sourceDir, subdir, file);
        const dest = folder ? path.join(destDir, file.replace(/\.md$/, ''), file) : path.join(destDir, file);
        if (!fs.existsSync(src) || !fs.statSync(src).isFile())
        {
            note(`${label} '${file}' not found in the stack source`);
            missing.push(file);
            continue;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const body = rendered(src, render);
        if (body ? sameBytes(body, dest) : sameContent(src, dest))
        {
            // Unchanged content can still have lost its exec bit - re-assert it rather than leave a
            // hook that is present, current and unable to run.
            if (exec) { try { fs.chmodSync(dest, 0o755); } catch { /* a read-only tree says so elsewhere */ } }
            log(`  ${label} current: ${file}`);
            skipped.push(file);
            continue;
        }
        if (body) fs.writeFileSync(dest, body);
        else fs.copyFileSync(src, dest);
        if (exec) { try { fs.chmodSync(dest, 0o755); } catch { /* as above */ } }
        log(`  ${label} installed -> ${file}`);
        copied.push(file);
    }
    return { copied, skipped, missing };
}

// C17: one skill folder, file by file - each compared with the text it will hold (`render`, as above)
// and written only when it differs, its mode kept; a file or folder the source no longer has goes.
// Unlike the remove-then-copy it replaces, a re-run over an unchanged skill writes nothing. Returns the
// number of files written or removed.
export function syncTree({ src, dest, render = null }: { src: string, dest: string, render?: Render | null | undefined }): number
{
    let changed = 0;
    const keep = new Set();
    const put = (rel: string): void =>
    {
        const from = path.join(src, rel);
        const to = path.join(dest, rel);
        for (const entry of fs.readdirSync(from, { withFileTypes: true }))
        {
            const r = path.join(rel, entry.name);
            const s = path.join(src, r);
            const d = path.join(dest, r);
            keep.add(r);
            let have = null;
            try { have = fs.lstatSync(d); } catch { /* absent */ }
            if (entry.isDirectory())
            {
                if (have && !have.isDirectory()) fs.rmSync(d, { recursive: true, force: true });
                fs.mkdirSync(d, { recursive: true });
                put(r);
                continue;
            }
            if (have && have.isDirectory()) fs.rmSync(d, { recursive: true, force: true });
            if (!entry.isFile()) { fs.cpSync(s, d, { recursive: true }); changed += 1; continue; }
            const mode = fs.statSync(s).mode & 0o777;
            const body = rendered(s, render, r.split(path.sep).join('/')) || fs.readFileSync(s);
            if (sameBytes(body, d)) { if (have && (have.mode & 0o777) !== mode) fs.chmodSync(d, mode); continue; }
            fs.mkdirSync(to, { recursive: true });
            fs.writeFileSync(d, body);
            fs.chmodSync(d, mode);
            changed += 1;
        }
    };
    const prune = (rel: string): void =>
    {
        let entries;
        try { entries = fs.readdirSync(path.join(dest, rel), { withFileTypes: true }); } catch { return; }
        for (const entry of entries)
        {
            const r = path.join(rel, entry.name);
            if (!keep.has(r)) { fs.rmSync(path.join(dest, r), { recursive: true, force: true }); changed += 1; }
            else if (entry.isDirectory()) prune(r);
        }
    };
    fs.mkdirSync(dest, { recursive: true });
    put('');
    prune('');
    return changed;
}

// B seam (final review B): on the FULL copy route no core plugin is enabled, so a seat's preload spelled
// `<core>:<skill>` names a skill nothing serves - the copy route installed it under its bare name. Only
// the frontmatter's list items move; the body is prose.
export function respellPreloads(text: string, core: string): string
{
    const m = /^---\r?\n[\s\S]*?\r?\n---/.exec(String(text));
    if (!m) return text;
    const re = new RegExp(`^([ \\t]*-[ \\t]*)${core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:([A-Za-z0-9._-]+)([ \\t]*)$`, 'gm');
    return m[0].replace(re, '$1$2$3') + String(text).slice(m[0].length);
}

// The docs root, resolved as the hooks will see it at this install's scope (R83 b / R87): <data root>/docs (2.8.0, the
// user's ruling of 2026-10-20), or a leftover ALFRED_CODE_DOCS_PATH an update has not cleared yet. At `local`
// scope settings.local.json is laid over settings.json (the N6 merge, `readBackSettings`), so a value
// set only in the personal file is the one; at project and user scope only settings.json. The
// scope defaults to the stamp's own `scope:` line, so a reader outside a run (library-check,
// init-plan) resolves what the last install used. A malformed or absent file is not a failure - it means 'no value here', which is what the
// default is for.
export function resolveDocsRoot(projectRoot: string, scope?: string | null | undefined): string
{
    // Required here, not at the top: settings.mts pulls in derive-state-command.mts, which a reader of this
    // module alone never needs.
    const { readBackSettings } = require('./settings.mts') as typeof import('./settings.mts');
    const { readStampScope } = require('./stamp-command.mts') as typeof import('./stamp-command.mts');
    const { stampFile } = require('./brand.mts') as typeof import('./brand.mts');
    const claudeDir = path.join(projectRoot, '.claude');
    const at = scope || readStampScope(stampFile(claudeDir).read || '');
    // R98: at project and user scope the docs root is settings.json's alone - the stamped rule is shared.
    const env = readBackSettings(claudeDir, at === 'local' ? 'local' : 'project').env;
    const view = (env && typeof env === 'object' ? env : {}) as Record<string, string | undefined>;
    // The data root is `.alfred`, or the folder an earlier release left elsewhere until an update moves it (the reader).
    return envOf(view, 'DOCS_PATH') || `${(require('../../stack/mcp/data-root.mts') as typeof import('../../stack/mcp/data-root.mts')).dataRootOf({ projectDir: projectRoot }).root}/docs`;
}

// The docs versioning DECLARED for this project - 'git', 'local', or null when the key is absent or holds anything else
// (the four-home rule answers then). One of the stack's variables (D4), read through the hooks' loader from the project's
// files: at local scope its three, else the two the team shares, so a personal settings.local.json value never answers
// for the committed docs (C7). The loader reads variables.json from disk, so an install reads the value its own settings
// pass just wrote. With `ranked`, a project with no value of its own answers the way the installer does (the firm layout,
// the workspace's value, the seed rule: versioning/effects.mts). With `withSource` the answer is { value, source }, the source
// a versioning/constants.mts RANK word ('own' for a value the project's files hold), so a caller can tell an inherited
// value from the project's own.
type VersioningOptions = { ranked?: boolean, withSource?: boolean };
type VersioningRead = { value: string, source: string };
// A ranked read with its source always answers; an unranked one answers null where the project holds no value.
export function resolveDocsVersioning(projectRoot: string, scope: string | null | undefined, options: { ranked: true, withSource: true }): VersioningRead;
export function resolveDocsVersioning(projectRoot: string, scope: string | null | undefined, options: { ranked?: boolean, withSource: true }): VersioningRead | null;
export function resolveDocsVersioning(projectRoot: string, scope?: string | null | undefined, options?: { ranked?: boolean, withSource?: false }): string | null;
export function resolveDocsVersioning(projectRoot: string, scope?: string | null | undefined, { ranked = false, withSource = false }: VersioningOptions = {}): string | null | VersioningRead
{
    const { readStampScope } = require('./stamp-command.mts') as typeof import('./stamp-command.mts');
    const { stampFile } = require('./brand.mts') as typeof import('./brand.mts');
    const at = scope || readStampScope(stampFile(path.join(projectRoot, '.claude')).read || '');
    const { values } = (require('../../stack/hooks/layout.mts') as typeof import('../../stack/hooks/layout.mts')).variablesOf(projectRoot, { env: {}, layers: at === 'local' ? 'files' : 'team' });
    const value = String(values.ALFRED_CODE_DOCS_VERSIONING ?? '').trim().toLowerCase();
    if (value === 'git' || value === 'local') return withSource ? { value, source: RANK.own } : value;
    if (!ranked) return null;
    const { effectiveVersioning } = require('./versioning/effects.mts') as typeof import('./versioning/effects.mts');
    const got = effectiveVersioning({ projectRoot, scope: at, docsPath: resolveDocsRoot(projectRoot, at) });
    return withSource ? { value: got.value, source: got.source } : got.value;
}

// An installed rule's file: the store's (workspace stage 4c) when it is there, else the .claude/rules one.
export const ruleAt = (projectRoot: string, name: string): string => ((['.alfred/stack', '.claude'].map((d) => path.join(projectRoot, d, 'rules', `${name.replace(/\.md$/, '')}.md`))
    .find((f, i) => i === 1 || fs.existsSync(f))) as string);

// The root the installed docs-root rule is stamped with now, or null (no rule, or still the placeholder).
export function stampedDocsRoot(projectRoot: string): string | null
{
    // A 2.1.5 install holds the rule under its old name until this run's prune, so it answers when the new one is absent.
    for (const name of [DOCS_ROOT_RULE, 'baseline-docs-root.md'])
    {
        try
        {
            const root = /This install's root: `([^`]*)`/.exec(fs.readFileSync(ruleAt(projectRoot, name), 'utf8'))?.[1];
            if (root !== undefined && root !== '__DOCS_ROOT__') return root;
        }
        catch { /* absent: try the next name */ }
    }
    return null;
}

// Replace `__DOCS_ROOT__` in the COPIED rule with the current value. It runs on install and on
// update, and it is once-only by construction: after it runs there is no placeholder left. What
// makes an update re-stamp is the copy that precedes it - the stamped destination differs from the
// pristine source, so the source is copied back and this writes the current value over a fresh
// placeholder. The two halves are one behaviour; neither works alone.
export function stampDocsRoot(projectRoot: string, { scope, value: given, log = () => {}, note = () => {} }: { scope?: string | null | undefined, value?: string | null | undefined, log?: Log, note?: Log } = {}): boolean
{
    const rule = ruleAt(projectRoot, DOCS_ROOT_RULE);
    if (!fs.existsSync(rule)) return false;
    // `value`: the root a run decided before its settings write lands (a docs-root move) - else the file's.
    const value = given || resolveDocsRoot(projectRoot, scope);
    try
    {
        const text = fs.readFileSync(rule, 'utf8');
        if (!text.includes('__DOCS_ROOT__')) return false;
        fs.writeFileSync(rule, text.split('__DOCS_ROOT__').join(value));
        log(`  rule stamped: ${DOCS_ROOT_RULE} -> ${value}`);
        return true;
    }
    catch (err)
    {
        // The RULE is the write target here, not the install stamp - a failure leaves the rule's own
        // env-wins fallback in place rather than breaking the run.
        note(`docs-root stamp failed on ${rule} (${(err as Error).message}) - the rule keeps its env-wins fallback`);
        return false;
    }
}

// A --drop removes the COPY of what it names - on the copy routes the whole item, on the plugin
// routes an extra - or the next --installed-only read-back finds the file and puts it straight back.
// Only a name the stack ships; the engines are no hook line, so a drop never reaches them.
const DROP_PATH: Record<string, (name: string) => string> = { skill: (n) => n, agent: (n) => n, rule: (n) => `${n}.md`, hook: (n) => `${n}.js` };
// `keep(category, name)` (M3) names a same-named folder that is the project's own, never the stack's copy.
export function removeDropped({ drop = [], dirs, shipped, keep = () => false, log = () => {}, report = null }: { drop?: string[], dirs: Record<string, string>, shipped: Record<string, string[]>, keep?: (category: string, name: string) => boolean | { say?: string }, log?: Log, report?: Report | null | undefined }): void
{
    for (const line of drop)
    {
        const [category = '', name = ''] = line.split(' ');
        const dir = dirs[category];
        if (!DROP_PATH[category] || dir === undefined || !(shipped[category] || []).includes(name)) continue;
        const folder = path.join(dir, DROP_PATH[category](name));
        // an agent is a folder; an older install's flat `<name>.md` goes the same way until an update moves it
        const target = category === 'agent' && !fs.existsSync(folder) && fs.existsSync(`${folder}.md`) ? `${folder}.md` : folder;
        if (!fs.existsSync(target)) continue;
        const kept = keep(category, name);
        if (kept && report) report.keep(category, name);
        if (kept && typeof kept === 'object') { if (kept.say) log(kept.say); continue; }
        if (kept) { log(`  ${category} kept (dropped, but the project's own - the stamp does not record it): ${name}`); continue; }
        fs.rmSync(target, { recursive: true, force: true });
        if (report) report.remove(category, name);
        log(`  ${category} removed (dropped): ${name}`);
    }
}

// The copied hooks are CommonJS, and a project whose own package.json says `"type": "module"` makes
// Node load every `.js` under it as ESM - `.claude/hooks/` included: the engines crash on `require`,
// and a copied guard dies with exit 1, which Claude Code treats as a non-blocking error, so the call
// it exists to stop runs (reproduced: `rm -rf ~` through a copied rm guard). A package.json of exactly
// `{"type":"commonjs"}` beside the copies scopes that folder back. It is the stack's file only while
// it says exactly that: a package.json the user wrote there is never overwritten, only named; one of
// the user's own `.js` hooks written as ESM would break under the marker, so it is named and the marker
// is not written; and once no stack copy is left in the folder, the stack's marker goes with them.
export const COMMONJS_MARKER = '{ "type": "commonjs" }\n';
const isCommonJsMarker = (text: string): boolean =>
{
    try { const j = JSON.parse(text); return !!j && typeof j === 'object' && Object.keys(j).length === 1 && j.type === 'commonjs'; }
    catch { return false; }
};
export function commonJsScope({ dir, stackFiles = [], log = () => {}, note = () => {} }: { dir: string, stackFiles?: string[], log?: Log, note?: Log }): 'pruned' | 'none' | 'current' | 'user' | 'user-esm' | 'written'
{
    const file = path.join(dir, 'package.json');
    let have = null;
    try { have = fs.readFileSync(file, 'utf8'); } catch { have = null; }
    const ours = have !== null && isCommonJsMarker(have);
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { names = []; }
    const stack = new Set(stackFiles);
    if (!names.some((f) => f.endsWith('.js') && stack.has(f)))
    {
        if (ours) { fs.rmSync(file, { force: true }); log('  hooks marker removed: package.json (no stack copy left beside it)'); }
        return ours ? 'pruned' : 'none';
    }
    if (ours) return 'current';
    if (have !== null)
    {
        note(`.claude/hooks/package.json is the project's own and is left as it is - the stack's copies there are CommonJS, so they fail if it says "type": "module"`);
        return 'user';
    }
    const esmOwn = names.filter((f) => f.endsWith('.js') && !stack.has(f)).filter((f) =>
    {
        try { return /^\s*(?:import\s[\s\S]*?\sfrom\s|import\s*['"]|export\s)/m.test(fs.readFileSync(path.join(dir, f), 'utf8')); }
        catch { return false; }
    });
    if (esmOwn.length)
    {
        note(`.claude/hooks holds your own ES-module hook(s) (${esmOwn.join(', ')}), so no CommonJS marker is written there - in a "type": "module" project the stack's copies beside them fail to load until those are renamed to .mjs`);
        return 'user-esm';
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, COMMONJS_MARKER);
    log('  hooks marker written -> package.json (the copies load as CommonJS whatever the project\'s own type)');
    return 'written';
}
