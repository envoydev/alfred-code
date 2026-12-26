// The docs layer, the ignore files: the docs root's own, the data root's, the one that tracks the docs alone, and the nested ones
// an earlier release left.
import fs from 'node:fs';
import path from 'node:path';
import { reasonOf } from '../core/ignore-file.mts';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { DATA_IGNORE_HEAD, dataIgnoreText, docsInsideRoot } from '../../stack/mcp/data-root.mts';
import { VARIABLES_FILE, OLD_VARIABLES_FILE } from '../../stack/hooks/layout.mts';
import { ignoreVerdict, reincludesOld, trackedState } from './variables.mts';
import type { Log, TrackDocsResult } from './docs-types.mts';
import { DOCS_IGNORE, NESTED_IGNORES, TOP_GIT_MS } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';
import { asLf, docsBaseOf, isStackDocsIgnore, normRoot, slashed } from './docs-text.mts';
import { gitTracksAny } from './docs-disk.mts';

// 'written' | 'current' | 'replaced' | 'kept' (the project's own file) | 'outside' (the root is not in
// the project) | 'skipped' (no versioning to state, or a root under `.claude/`) | 'tracked' (local, over a
// root git already tracks docs in) | 'covered' (the data root's file carries the rules, no file here) | 'removed'
// (the stack's file here, removed because the data root's carries the rules). A file that is exactly the stack's
// text - for the OTHER mode, or one an earlier release wrote - is the stack's and follows the run; any other text is
// the project's. `covered`: the data root's own .gitignore (the stack's) holds the docs rules.
export function ensureDocsIgnore({ projectRoot, docsPath, mode, covered = false, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, mode: string, covered?: boolean | undefined, log?: Log | undefined }): 'written' | 'current' | 'replaced' | 'kept' | 'outside' | 'skipped' | 'tracked' | 'covered' | 'removed'
{
    if (!Object.hasOwn(DOCS_IGNORE, mode)) return 'skipped';
    const root = path.resolve(projectRoot);
    const base = docsBaseOf(root, docsPath);
    const rel = path.relative(root, base);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return 'outside';
    // A root inside `.claude/` - the old default, kept or waiting on its move - never had a file of its
    // own: the project's `.claude/*` line is what governs it, and a move offered must find nothing new there.
    if (rel.split(path.sep)[0] === '.claude') return 'skipped';
    const file = path.join(base, '.gitignore');
    const want = DOCS_IGNORE[(mode as 'local' | 'git')];
    let have = null;
    try { have = asLf(fs.readFileSync(file, 'utf8')); } catch { have = null; }
    const shown = rel.split(path.sep).join('/');
    const stacks = have !== null && isStackDocsIgnore(have);
    if (covered)
    {
        if (have === null) return 'covered';
        if (!stacks)
        {
            log(`  docs root: ${shown}/.gitignore is the project's own - left as it is (the data root's .gitignore carries the stack's rules)`);
            return 'kept';
        }
        fs.rmSync(file);
        log(`  docs root: ${shown}/.gitignore removed - the data root's .gitignore carries its rules now (versioning ${mode})`);
        return 'removed';
    }
    if (have === want) return 'current';
    if (have !== null && !stacks)
    {
        log(`  docs root: ${shown}/.gitignore is the project's own - left as it is (versioning ${mode})`);
        return 'kept';
    }
    // `*` over a root git already tracks docs in would hide every NEW doc there while the old ones stay
    // committed - the versioning and the repo disagree, which `docs.js status` reports; never widen it here.
    if (mode === 'local' && gitTracksAny(root, shown))
    {
        log(`  docs root: git tracks docs under ${shown} - no .gitignore of * written over them (versioning local; docs.js status reports the disagreement)`);
        return 'tracked';
    }
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(file, want);
    log(`  docs root: ${shown}/.gitignore ${have === null ? 'written' : 'rewritten'} - ${mode === 'local' ? 'the whole root stays out of git' : 'the docs are committed, two machine-local files under them are not'} (versioning ${mode})`);
    return have === null ? 'written' : 'replaced';
}

// THE DATA ROOT'S OWN .gitignore - the one the stack writes; its text and why live in stack/mcp/data-root.mts
// (dataIgnoreText), the one home the launchers read too. The installer keeps it CURRENT: absent or the stack's own
// older text is written, any other text is the project's own and is left alone. `mode` is the docs versioning; a
// `local` root over docs git already tracks keeps them visible (a `*` would hide every NEW doc while the old ones
// stay committed - `docs.js status` reports the disagreement), the hooks' state still kept out.

// 'written' | 'replaced' | 'current' | 'kept' (the project's own file).
export function ensureDataIgnore({ projectRoot, root, docsPath, mode, scope, linkedChild = false, log = () => {} }: { projectRoot: string, root: string, docsPath: string, mode: string, scope?: string | undefined, linkedChild?: boolean | undefined, log?: Log | undefined }): 'written' | 'replaced' | 'current' | 'kept'
{
    const base = path.join(projectRoot, ...normRoot(root).split('/'));
    const file = path.join(base, '.gitignore');
    let shape = mode;
    if (mode === 'local' && docsInsideRoot({ root, docsPath }))
    {
        const shown = slashed(docsPath);
        if (gitTracksAny(projectRoot, shown))
        {
            shape = 'git';
            log(`  data root: git tracks docs under ${shown} - they stay visible to git (versioning local; docs.js status reports the disagreement)`);
        }
    }
    let have = null;
    try { have = asLf(fs.readFileSync(file, 'utf8')); } catch { have = null; }
    // A local-scope run never edits a data-root .gitignore git tracks that re-includes a variables file: the team committed it
    // with theirs, whatever else the file says. A git that does not answer holds it as the team's (trackedState 'unknown').
    if (scope === 'local' && have !== null)
    {
        const lines = have.split('\n');
        if ([VARIABLES_FILE, OLD_VARIABLES_FILE].some((name) => lines.includes(`!/${name}`)) && trackedState(file) !== 'untracked')
        {
            log(`  data root: ${normRoot(root)}/.gitignore is tracked by the team - left as it is`);
            return 'current';
        }
    }
    // The old name is re-included while the old variables file stands in the root or is the file a write makes next, and goes after.
    const reinclude = reincludesOld(base) ? [VARIABLES_FILE, OLD_VARIABLES_FILE] : [VARIABLES_FILE];
    const want = dataIgnoreText({ root, docsPath, mode: shape, scope, linkedChild, reinclude });
    if (have === want) return 'current';
    if (have !== null && !have.startsWith(DATA_IGNORE_HEAD))
    {
        log(`  data root: ${normRoot(root)}/.gitignore is the project's own - left as it is`);
        return 'kept';
    }
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(file, want);
    log(`  data root: ${normRoot(root)}/.gitignore ${have === null ? 'written' : 'rewritten'} - the machine-local data stays out of git${want.split('\n').some((l) => l.startsWith('!/') && l !== '!/.gitignore') ? ', the docs under it do not' : ''}`);
    return have === null ? 'written' : 'replaced';
}

// D9: git docs versioning over docs that git ignores. Un-ignores the docs folder ALONE, by the one rule that holds it:
// the project's `<data root>/` line becomes `<data root>/*` and `!<data root>/<docs folder>/` (git cannot re-include a
// path whose parent folder is excluded); a line that matches the folder at every depth stays and gains `!/<data root>/`,
// `/<data root>/*` and `!/<data root>/<docs folder>/` after it. The stack's own data-root file is the installer's (ensureDataIgnore) and is
// rewritten to the git shape after either outcome. 'stack' = the stack's own file held the rule; 'written' = a project
// rule line was rewritten; 'cannot' = a rule this call may not edit still ignores the docs, and every file the call
// wrote has its old bytes back (`unrestored` names a file that could not be put back). The verdict is read from git before
// and after, never assumed: a git that cannot answer (`reason`) is 'cannot' too.
export function trackDocsOnly({ projectRoot, docsRoot, dataRoot, scope }: { projectRoot: string, docsRoot: string, dataRoot: string, scope?: string | undefined }): TrackDocsResult
{
    const docsRel = `${normRoot(docsRoot)}/`;
    const dataFile = path.join(projectRoot, ...normRoot(dataRoot).split('/'), '.gitignore');
    const before = ignoreVerdict(projectRoot, dataRoot, docsRel);
    if (before.unknown) return { result: 'cannot', reason: before.reason };
    if (!before.ignored) return { result: 'stack' };
    const saved = new Map<string, Buffer | null>();
    const remember = (file: string): void => { if (!saved.has(file)) { try { saved.set(file, fs.readFileSync(file)); } catch { saved.set(file, null); } } };
    // The files that could not be put back, project-relative: the caller says so, never 'nothing was written'.
    const restore = (): string[] =>
    {
        const failed: string[] = [];
        for (const [file, bytes] of saved)
        {
            try { if (bytes === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, bytes); }
            catch { failed.push(relPosix(projectRoot, file)); }
        }
        return failed;
    };
    const cannot = (): TrackDocsResult =>
    {
        const held = ignoreVerdict(projectRoot, dataRoot, docsRel);
        const unrestored = restore();
        return { result: 'cannot', source: held.source ?? before.source, line: held.line ?? before.line, reason: held.unknown ? held.reason : undefined, ...(unrestored.length ? { unrestored } : {}) };
    };
    let result: 'stack' | 'written' = 'stack';
    if (!before.own)
    {
        const edit = projectRuleEdit({ projectRoot, dataRoot, docsRoot, source: before.source, line: before.line });
        if (!edit) return { result: 'cannot', source: before.source, line: before.line };
        remember(edit.file);
        fs.writeFileSync(edit.file, edit.text);
        result = 'written';
    }
    remember(dataFile);
    let present = '';
    try { present = fs.readFileSync(dataFile, 'utf8'); } catch { present = ''; }
    try
    {
        ensureDataIgnore({ projectRoot, root: dataRoot, docsPath: docsRoot, mode: 'git',
            scope: scope || (present.split('\n').some((l) => [VARIABLES_FILE, OLD_VARIABLES_FILE].some((name) => l.trim() === `!/${name}`)) ? 'project' : undefined), linkedChild: /\/\.branches\/\r?$/m.test(present) });
    }
    catch { return cannot(); }
    const after = ignoreVerdict(projectRoot, dataRoot, docsRel);
    if (after.ignored || after.unknown) return cannot();
    return { result };
}

// The root rule's file with its `<data root>/` line made a contents rule plus the docs re-include, or null where the rule
// is not that line, its file is no `.gitignore` of this repository, or the line cannot be read. A gitignore line reads
// relative to its own file's folder, so the data root is named from there.
function projectRuleEdit({ projectRoot, dataRoot, docsRoot, source, line }: { projectRoot: string, dataRoot: string, docsRoot: string, source?: string | undefined, line?: number | undefined }): { file: string, text: string } | null
{
    if (!source || !line) return null;
    const top = String(rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', 'rev-parse', '--show-toplevel'], { cwd: projectRoot, encoding: 'utf8', timeout: TOP_GIT_MS }).stdout || '').trim();
    if (!top) return null;
    const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    const file = path.resolve(top, source);
    if (path.basename(file) !== '.gitignore' || path.relative(real(top), real(path.dirname(file))).startsWith('..')) return null;
    const inside = docsInsideRoot({ root: dataRoot, docsPath: docsRoot });
    if (!inside) return null;
    const held = relPosix(real(path.dirname(file)), real(path.join(projectRoot, ...normRoot(dataRoot).split('/'))));
    if (!held || held.startsWith('..')) return null;
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
    const lines = text.split('\n');
    const raw = lines[line - 1];
    if (raw === undefined) return null;
    const eol = raw.endsWith('\r') ? '\r' : '';
    const core = raw.slice(0, raw.length - eol.length).trimEnd();
    const lead = core.startsWith('/') ? '/' : '';
    if (core !== `${lead}${held}` && core !== `${lead}${held}/`) return null;
    const docsDir = inside.split('/')[0];
    // A rule with no leading slash and no inner slash matches the folder at every depth: it stays, and the top one alone is
    // re-included, emptied to its contents and given the docs back - `pkg/<data root>/` is another project's and stays ignored.
    const anywhere = !lead && !held.includes('/');
    if (anywhere) lines.splice(line, 0, `!/${held}/${eol}`, `/${held}/*${eol}`, `!/${held}/${docsDir}/${eol}`);
    else lines.splice(line - 1, 1, `${lead}${held}/*${eol}`, `!${lead}${held}/${docsDir}/${eol}`);
    return { file, text: lines.join('\n') };
}

// Each nested file (NESTED_IGNORES) goes only while it holds exactly the stack's text and a stack file covers it. Returns the
// removed paths, project-relative.
export function pruneNestedIgnores({ projectRoot, root, docsPath, docsCovered = false, dataCovered = false, log = () => {} }: { projectRoot: string, root: string, docsPath?: string | null | undefined, docsCovered?: boolean | undefined, dataCovered?: boolean | undefined, log?: Log | undefined }): string[]
{
    const out: string[] = [];
    for (const row of NESTED_IGNORES)
    {
        if (!(row.at === 'docs' ? docsCovered : dataCovered)) continue;
        const base = row.at === 'docs' ? docsBaseOf(projectRoot, docsPath) : path.join(projectRoot, ...normRoot(root).split('/'));
        const file = path.join(base, ...row.rel.split('/'));
        const shown = relPosix(projectRoot, file);
        let have;
        try { have = asLf(fs.readFileSync(file, 'utf8')); } catch { continue; }
        if (have !== row.text) continue;
        try { fs.rmSync(file); }
        catch (err) { log(`  !! ${shown} could not be removed (${reasonOf(err)}) - the data root's .gitignore covers it, so it can go by hand`); continue; }
        out.push(shown);
        log(`  gitignore: ${shown} removed - the ${row.at === 'docs' && !dataCovered ? "docs root's" : "data root's"} .gitignore covers it`);
    }
    return out;
}
