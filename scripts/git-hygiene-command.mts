#!/usr/bin/env node
// THE DATA ROOT'S GIT LINE - whether `.alfred/` (the data root) should be ignored by the repo, and the
// write on the user's answer. The root carries its own `.gitignore` (stack/mcp/data-root.mts dataIgnoreText), which
// re-includes itself and the docs folder so committed docs reach a teammate's clone - so git always lists the root
// as untracked (`?? .alfred/`). Where nothing under it is meant to be committed - the docs root sits elsewhere, or
// the docs are machine-local (ALFRED_CODE_DOCS_VERSIONING=local) - that line is noise, and the guided commands
// offer one ignore line for it (the user's report of 2026-10-06: '.alfred/ is not suggested to be added to git
// ignore or git exclude'). With `--local-child` (init's ask in a workspace child at `local` scope, which commits
// nothing it writes - the workspace spec, AC8) the root is offered whatever the docs mode, and a `.prettierignore` the
// run created is offered beside it; update and configure pass no flag, so their ask stays as it was.
// Read-only unless `--apply` names the home the user picked.
//
//   node scripts/git-hygiene.js --root <project> [--apply gitignore|exclude] [--local-child]
//
// Prints ONE line:
//   git-hygiene: offer <root>/<TAB><why>                  nothing under the root is committed or meant to be
//   git-hygiene: offer .prettierignore<TAB><why>          a second line, with --local-child only
//   git-hygiene: none (<why>)                             no repository, already ignored, or it holds committed docs
//   git-hygiene: applied <file>: /<root>/ [/.prettierignore]  the lines written (--apply), git now ignores them
//   git-hygiene: current <file>                           the line was already there
// Exit 0, or 1 on a usage error or a write that failed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as rt from './install/runtime.mts';
import { RANK } from './install/versioning/constants.mts';
import * as stamp from './install/stamp-command.mts';
import { readWorkspace } from './install/workspace.mts';
import * as dataRoot from '../stack/mcp/data-root.mts';
import { VARIABLES_FILE, OLD_VARIABLES_FILE } from '../stack/hooks/layout-variables.mts';
import { reincludesOld } from './install/variables.mts';
import { appendSafely, peekIgnoreText, readIgnoreFile, statIgnoreFile, writeAtomically, writeBlocked } from './core/ignore-file.mts';
import { joinLines, mainEol, splitLines } from './core/ignore-lines.mts';
import type { Line } from './core/ignore-file-types.mts';
import { LABEL } from './git-hygiene-constants.mts';
const ENTRY_FILE = fileURLToPath(new URL('./git-hygiene.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

// copy.mts and the hook prelude load where they are used: the prelude, which copy.mts imports, applies the project's
// variables to process.env and sets blocking stdio as it loads.
const require = createRequire(import.meta.url);

// What the offers and the write report: the decision on the data root's line, the one on the `.prettierignore`, and the write's result.
interface DataRootOffer { state: 'offer' | 'none'; root: string; why: string; top?: string }
interface ToolIgnoreOffer { state: 'offer' | 'none'; file: string; why: string; top?: string }
// `refused`: the file is a link, a hard link, read-only or in a linked folder; nothing was written, and `why` says so.
interface ApplyResult { state: 'none' | 'current' | 'applied' | 'refused'; why?: string; file?: string; line?: string; lines?: string[] }
interface OfferOptions { projectRoot: string; localChild?: boolean }
interface WantedLine { name: string; top: string | undefined; comment: string; shared?: boolean }

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : ''; };
// A git that does not answer in 5 s is an error (ETIMEDOUT), never a hang: callers that must not go on without the answer let it throw.
const git = (args: string[], cwd: string): string => String(rt.execCommand('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })).trim();
const timedOut = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ETIMEDOUT';
// A git that timed out neither ignores nor tracks anything: no offer is made on a guess.
const NO_ANSWER = 'git did not answer';
const posix = (p: string): string => p.split(path.sep).join('/');

// A workspace child installed at `local` scope: the stamp's `scope: local` and a `parent` line in its workspace file.
function localChild(projectRoot: string): boolean
{
    if (stamp.readStampScope(stamp.stampFiles({ projectRoot }).read) !== 'local') return false;
    return Boolean(readWorkspace(projectRoot).view.parent);
}

// Whether the data root's line is offered, and why - the decision, with no write.
export function dataRootOffer({ projectRoot, localChild: asked = false }: OfferOptions): DataRootOffer
{
    // Settings only, never a shell export: a settings value applies over one, and the installer reads it so.
    const root = dataRoot.dataRootOf({ projectDir: projectRoot }).root;
    const none = (why: string): DataRootOffer => ({ state: 'none', root, why });
    let top: string;
    try { top = git(['rev-parse', '--show-toplevel'], projectRoot); }
    catch { return none('not a git repository'); }
    // Probe the root's own .gitignore, which that file re-includes: only a rule OUTSIDE the root ignores it. Asking
    // about `<root>/` itself matched the root's own `/*` (measured, git 2.x) and read every root as ignored.
    try { git(['check-ignore', '-q', '--', `${root}/.gitignore`], projectRoot); return none(`${root}/ is already ignored`); }
    catch (err) { if (timedOut(err)) return none(NO_ANSWER); /* not ignored: read on */ }
    let tracked = '';
    try { tracked = git(['ls-files', '--', root], projectRoot); } catch (err) { if (timedOut(err)) return none(NO_ANSWER); tracked = ''; }
    if (tracked) return none(`git tracks files under ${root}/ - committed docs stay committed`);
    const docsPath = dataRoot.settingFrom({ env: {}, projectDir: projectRoot, suffix: 'DOCS_PATH' }) || `${root}/docs`;
    const rel = path.posix.relative(root, docsPath.replace(/\\/g, '/').replace(/^\.\//, ''));
    const docsInside = rel && !rel.startsWith('..') && !path.posix.isAbsolute(rel);
    let versioning: string | null = null;
    let source: string | null = null;
    try { ({ value: versioning, source } = (require('./install/copy.mts') as typeof import('./install/copy.mts')).resolveDocsVersioning(projectRoot, undefined, { ranked: true, withSource: true })); } catch { versioning = null; }
    // A value the workspace hands on is no choice of this project: hiding the root would hide `variables.json` and pin the project to it.
    if (source === RANK.chain) return none('the docs versioning comes from the workspace - the root stays as the install wrote it');
    const child = asked && docsInside && versioning !== 'local' && localChild(projectRoot);
    if (docsInside && versioning !== 'local' && !child)
        return none(`the docs under ${root}/ are committed (ALFRED_CODE_DOCS_VERSIONING=${versioning || 'git'})`);
    const why = child ? 'a local install in a workspace - nothing it writes is meant to reach the repo' : docsInside ? `its docs are machine-local (ALFRED_CODE_DOCS_VERSIONING=local) and the rest is machine state`
        : `the docs root is ${docsPath}, outside it - everything under ${root}/ is machine state`;
    return { state: 'offer', root, why, top };
}

// The `.prettierignore` a local workspace child's run created (the stamp's `tool-ignores:` record) - git neither tracks
// nor ignores it, so a teammate never sees it and this clone does not list it. A file the project had is its own.
export function toolIgnoreOffer({ projectRoot, localChild: asked = false }: OfferOptions): ToolIgnoreOffer
{
    const file = '.prettierignore';
    const none = (why: string): ToolIgnoreOffer => ({ state: 'none', file, why });
    if (!asked) return none('offered with --local-child only');
    if (stamp.readToolIgnores(stamp.stampFiles({ projectRoot }).read)[file] !== 'created') return none('the run created none');
    if (!localChild(projectRoot)) return none('not a local install in a workspace');
    let top: string;
    try { top = git(['rev-parse', '--show-toplevel'], projectRoot); }
    catch { return none('not a git repository'); }
    try { git(['check-ignore', '-q', '--', file], projectRoot); return none(`${file} is already ignored`); }
    catch (err) { if (timedOut(err)) return none(NO_ANSWER); /* not ignored: read on */ }
    let tracked = '';
    try { tracked = git(['ls-files', '--', file], projectRoot); } catch (err) { if (timedOut(err)) return none(NO_ANSWER); tracked = ''; }
    if (tracked) return none(`git tracks ${file}`);
    return { state: 'offer', file, why: 'the install created it for Prettier in a local install in a workspace', top };
}

// git-hygiene's own comment above the data root's line - the mark that the line is the stack's, so an update may rewrite it.
export const OWN_COMMENT = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local';
// At project and user scope the stack's variables file is committed (workspace roles and variables, D6), and git cannot
// re-include a file under an ignored folder: the root's contents are ignored instead, the file re-included.
const sharedScope = (projectRoot: string): boolean => ['project', 'user'].includes(stamp.readStampScope(stamp.stampFiles({ projectRoot }).read));
// `old`: the root's re-include of the old dotenv name stays beside variables.json's (variables.reincludesOld).
const rootLines = (line: string, shared: boolean | undefined, old: boolean): string[] => (shared ? [`${line}*`, `!${line}${VARIABLES_FILE}`, ...(old ? [`!${line}${OLD_VARIABLES_FILE}`] : [])] : [line]);

// An earlier `/<root>/` line this script wrote (its comment right above it), in the project's .gitignore or the repo's
// exclude file, becomes the `/<root>/*` and `!/<root>/variables.json` pair - with the old variables file's re-include beside it while the
// old variables file stands in the root. An own pair or block written earlier is brought to the same shape: the new re-include is
// added, and the old one leaves once that file is gone. A line of the user's own is never touched.
// `drop` (a local install, whose folder's own file hides it): this project's comment and line or pair leave the exclude file.
// Returns the files rewritten; a file it cannot read (one that is there) or write throws, with that file's path on the error's `file` and `op`; a git that times out throws.
// A file it must not rewrite - a link, a hard link, a read-only file, a file in a linked folder, bytes that are not UTF-8 - is left as it is
// and given to `onRefused` with the reason (and whether the file itself is a link), but only where a change was due. Each untouched line keeps its own line ending; an added line takes the file's main one.
export function rewriteOwnLine({ projectRoot, root, drop = false, onRefused }: { projectRoot: string; root: string; drop?: boolean; onRefused?: (file: string, why: string, link: boolean) => void }): string[]
{
    const files = drop ? [] : [path.join(projectRoot, '.gitignore')];
    try { files.push(path.resolve(projectRoot, git(['rev-parse', '--git-path', 'info/exclude'], projectRoot))); }
    catch (err) { if (timedOut(err)) throw err; /* no repository: the .gitignore alone */ }
    const own = drop && files.length ? `/${git(['rev-parse', '--show-prefix'], projectRoot)}${root}/` : '';
    const old = reincludesOld(path.join(projectRoot, ...root.split('/')));
    let prefix = '';
    try { prefix = git(['rev-parse', '--show-prefix'], projectRoot); } catch (err) { if (timedOut(err)) throw err; prefix = ''; }
    const done: string[] = [];
    for (const file of files)
    {
        const ownIgnore = file === path.join(projectRoot, '.gitignore');
        const label = ownIgnore ? LABEL.gitignore : LABEL.exclude;
        const held = readIgnoreFile(file, label);
        let refusal: string | null = null;
        let linked = false;   // the refusal is that the file itself is a link
        let lines: Line[];
        if ('fail' in held)
        {
            if (!held.refused) throw Object.assign(new Error(held.fail), { file, op: 'read' });   // there but unreadable: the caller stops and names it
            // A link or bytes that are not UTF-8: read only, to say whether a change was due.
            refusal = held.fail;
            linked = held.link === true;
            const peeked = peekIgnoreText(file);
            if (peeked === null) continue;   // nothing a regular file holds: nothing to rewrite
            lines = splitLines(peeked);
        }
        else if (held.mode === undefined) continue;   // no such file: nothing to rewrite
        else lines = held.lines;
        const hold = 'fail' in held ? null : held;
        const eol = hold?.eol ?? mainEol(lines);
        const open = lines.length > 0 && (lines[lines.length - 1] as Line).end === '';   // the file has no final line ending
        const anchor = ownIgnore ? '/' : `/${prefix}`;   // the exclude file names paths from the top level
        const made = (texts: string[]): Line[] => texts.map((text) => ({ text, end: eol }));
        let changed = false;
        const trimmedAt = (at: number): string => (lines[at] ?? { text: '' }).text.trim();
        for (let i = lines.length - 1; i > 0; i--)
        {
            const line = trimmedAt(i);
            const mine = trimmedAt(i - 1) === OWN_COMMENT;
            // The own re-include lines right below a `/<root>/*` line, either name, in either order: how many there are.
            const reincludes = new Set(line.endsWith('*') ? [OLD_VARIABLES_FILE, VARIABLES_FILE].map((name) => `!${line.slice(0, -1)}${name}`) : []);
            let below = 0;
            while (reincludes.has(trimmedAt(i + 1 + below))) below++;
            if (drop)
            {
                const gone = !mine ? 0 : line === own ? 2 : line === `${own}*` && below ? 2 + below : 0;
                if (gone) { lines.splice(i - 1, gone); changed = true; i--; continue; }   // the next line to read is the one above the comment
                continue;
            }
            if (!mine || !line.startsWith('/')) continue;
            if (line.endsWith(`/${root}/`)) { lines.splice(i, 1, ...made(rootLines(line, true, old))); changed = true; continue; }
            if (line !== `${anchor}${root}/*`) continue;   // this project's block: a sibling's re-includes are its own
            // An own pair or block takes the shape rootLines gives; the user's own lines beside it stay.
            const want = rootLines(line.slice(0, -1), true, old).slice(1);
            if (below === want.length && want.every((l, k) => trimmedAt(i + 1 + k) === l)) continue;
            lines.splice(i + 1, below, ...made(want));
            changed = true;
        }
        if (!changed) continue;
        // A project folder that is itself a link is the user's own choice of path: the folder test reads its real name.
        const blocked = hold === null ? refusal : writeBlocked(ownIgnore ? path.join(realFolder(projectRoot), '.gitignore') : file, hold, label);
        if (blocked !== null) { onRefused?.(file, blocked, linked); continue; }
        const last = lines[lines.length - 1];
        if (open && last !== undefined) lines[lines.length - 1] = { text: last.text, end: '' };
        try { writeAtomically(file, joinLines(lines), hold?.mode); }
        catch (err) { throw Object.assign(err as Error, { file, op: 'write' }); }   // the caller names which of the files it could not write
        done.push(file);
    }
    return done;
}

// A folder's real name, or the name it was given where that cannot be resolved.
function realFolder(folder: string): string
{
    try { return fs.realpathSync.native(folder); }
    catch { return folder; }
}

const excludeFile = (projectRoot: string): string => path.resolve(projectRoot, git(['rev-parse', '--git-path', 'info/exclude'], projectRoot));
// The exclude file names paths from the top level; the project's own .gitignore from its folder.
function excludeAnchor(projectRoot: string, top: string): string
{
    const fromTop = posix(path.relative(fs.realpathSync.native(top), fs.realpathSync.native(projectRoot)));
    return `/${fromTop ? `${fromTop}/` : ''}`;
}

// Whether every line `--apply` would write for the data root already stands in one of the two files. The offer's own
// probe cannot say: the root's `.gitignore` re-includes itself past the `/<root>/*` pair. A file that is not a plain
// file by `lstat` counts for nothing (git does not read a linked .gitignore), and so does anything that throws.
function linesStand(projectRoot: string, offer: DataRootOffer, asked: boolean): boolean
{
    const name = `${offer.root}/`;
    const stand = (file: () => string, anchor: () => string): boolean =>
    {
        try
        {
            const at = file();
            const stats = statIgnoreFile(at);
            if (stats === null || 'fail' in stats) return false;
            const have = new Set((peekIgnoreText(at) ?? '').split(/\r?\n/).map((line) => line.trim()));
            const shared = !asked && sharedScope(projectRoot);
            return rootLines(`${anchor()}${name}`, shared, reincludesOld(path.join(projectRoot, name))).every((line) => have.has(line));
        }
        catch { return false; }
    };
    return stand(() => path.join(projectRoot, '.gitignore'), () => '/')
        || stand(() => excludeFile(projectRoot), () => excludeAnchor(projectRoot, offer.top as string));
}

// The lines go to the project's own `.gitignore` (committed - the team shares it) or the repo's
// `.git/info/exclude` (this clone only, no committed file touched). Anchored, so a nested folder of the same
// name elsewhere is untouched; the exclude file's patterns are relative to the top level.
export function applyIgnore({ projectRoot, home, localChild: asked = false }: OfferOptions & { home: string }): ApplyResult
{
    const offer = dataRootOffer({ projectRoot, localChild: asked });
    const tool = toolIgnoreOffer({ projectRoot, localChild: asked });
    const shared = !asked && sharedScope(projectRoot);
    const wanted: WantedLine[] = [
        ...(offer.state === 'offer' ? [{ name: `${offer.root}/`, top: offer.top, comment: OWN_COMMENT.slice('# alfred-code: '.length), shared }] : []),
        ...(tool.state === 'offer' ? [{ name: tool.file, top: tool.top, comment: 'the .prettierignore this local install created' }] : []),
    ];
    if (!wanted.length) return { state: 'none', why: offer.why };
    let file: string;
    let anchor = (_top: string | undefined): string => '/';
    if (home === 'gitignore') file = path.join(projectRoot, '.gitignore');
    else
    {
        file = excludeFile(projectRoot);
        anchor = (top: string | undefined): string => excludeAnchor(projectRoot, top as string);
    }
    // Fail closed: a file that is there and is not a plain file - a link (git does not read a linked .gitignore, so its lines would count for nothing,
    // and an append must not reach a link's target; git does read a linked info/exclude), a folder, a pipe, a file that cannot be looked at - is refused; only an absent one is made. A refusal comes before 'current', which a link must not earn.
    const label = home === 'gitignore' ? LABEL.gitignore : LABEL.exclude;
    const stats = statIgnoreFile(file, label);
    if (stats !== null && 'fail' in stats) return { state: 'refused', file, why: stats.fail };
    const text = stats === null ? '' : peekIgnoreText(file) ?? '';
    const have = new Set(text.split(/\r?\n/).map((l) => l.trim()));
    const oldStands = (name: string): boolean => reincludesOld(path.join(projectRoot, name));
    const add = wanted.map((w) => ({ ...w, lines: rootLines(`${anchor(w.top)}${w.name}`, w.shared, oldStands(w.name)) })).filter((w) => !w.lines.every((l) => have.has(l)));
    if (!add.length) return { state: 'current', file };
    // An append reaches the bytes a name stands for: a file another name shares, or a read-only file, is left as it is.
    const blocked = writeBlocked(home === 'gitignore' ? path.join(realFolder(projectRoot), '.gitignore') : file, stats ?? { mode: undefined, links: undefined }, label);
    if (blocked !== null) return { state: 'refused', file, why: blocked };
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lead = text && !/\r?\n$/.test(text) ? eol : '';
    // The open itself refuses a link swapped in since the look above, and a pipe; the file is made where it was absent.
    const swapped = appendSafely(file, `${lead}${add.map((w) => `# alfred-code: ${w.comment}${eol}${w.lines.join(eol)}${eol}`).join('')}`, label);
    if (swapped !== null) return { state: 'refused', file, why: swapped };
    const lines = add.flatMap((w) => w.lines);
    return { state: 'applied', file, line: lines.join(' '), lines };
}

function main(): number
{
    const projectRoot = path.resolve(arg('--root') || '.');
    const home = arg('--apply');
    const asked = process.argv.includes('--local-child');
    // undefined: `--apply` came last, with no home after it - a usage error, never the read-only offer.
    if (home === undefined || (home && !['gitignore', 'exclude'].includes(home)))
    {
        console.error("usage: git-hygiene.js --root <project> [--apply gitignore|exclude] [--local-child]");
        return 1;
    }
    if (!home)
    {
        // Read-only alone: `--apply` keeps its own `current` and `refused` answers.
        const found = dataRootOffer({ projectRoot, localChild: asked });
        const dataOffer: DataRootOffer = found.state === 'offer' && linesStand(projectRoot, found, asked) ? { ...found, state: 'none', why: 'the ignore lines are already there' } : found;
        console.log(dataOffer.state === 'offer' ? `git-hygiene: offer ${dataOffer.root}/\t${dataOffer.why}` : `git-hygiene: none (${dataOffer.why})`);
        const toolOffer = toolIgnoreOffer({ projectRoot, localChild: asked });
        if (toolOffer.state === 'offer') console.log(`git-hygiene: offer ${toolOffer.file}\t${toolOffer.why}`);
        return 0;
    }
    try
    {
        const result = applyIgnore({ projectRoot, home, localChild: asked });
        const shown = (file: string): string => posix(path.relative(projectRoot, file)) || file;
        if (result.state === 'applied') console.log(`git-hygiene: applied ${shown(result.file as string)}: ${result.line}`);
        else if (result.state === 'current') console.log(`git-hygiene: current ${shown(result.file as string)}`);
        else if (result.state === 'refused') { console.log(`git-hygiene: refused ${shown(result.file as string)} (${result.why})`); return 1; }
        else console.log(`git-hygiene: none (${result.why})`);
        return 0;
    }
    catch (err)
    {
        console.error(`git-hygiene: the line could not be written (${(err as Error).message})`);
        return 1;
    }
}

if (IS_MAIN)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exitCode = main();
}
