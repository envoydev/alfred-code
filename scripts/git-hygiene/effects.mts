// Everything git-hygiene touches: git, the stamp and the settings it reads the offers from, and the two ignore files it writes.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { dataRootOf, settingFrom } from '../../stack/mcp/data-root.mts';
import { readStampScope, readToolIgnores, stampFiles } from '../install/stamp-command.mts';
import { reincludesOld } from '../install/variables.mts';
import { RANK } from '../install/versioning/constants.mts';
import { readWorkspace } from '../install/workspace.mts';
import { appendSafely, peekIgnoreText, readIgnoreFile, statIgnoreFile, writeAtomically, writeBlocked } from '../core/ignore-file.mts';
import { CRLF, LF } from '../core/ignore-file-constants.mts';
import type { Held } from '../core/ignore-file-types.mts';
import { joinLines, mainEol, splitLines } from '../core/ignore-lines.mts';
import { execCommand } from '../install/runtime.mts';
import { GIT_TIMEOUT_MS, GITIGNORE, LABEL, NO_ANSWER, NO_REPOSITORY, OWN_COMMENT, PRETTIER_COMMENT, PRETTIER_IGNORE } from './constants.mts';
import { docsVerdict, dropOwnLines, reshapeOwnLines, rootLines, trimmedLines } from './lines.mts';
import type { ApplyResult, DataRootOffer, OfferOptions, ToolIgnoreOffer, WantedLine } from './types.mts';
import { toPosix } from '../core/paths.mts';

// copy.mts loads where it is used: the hook prelude it imports applies the project's variables to process.env as it loads.
const require = createRequire(import.meta.url);

export const say = (line: string): void => { console.log(line); };
export const complain = (line: string): void => { console.error(line); };

// A git that does not answer in time is an error (ETIMEDOUT), never a hang: callers that must not go on without the answer let it throw.
const git = (args: string[], cwd: string): string =>
    execCommand('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: GIT_TIMEOUT_MS }).trim();
const timedOut = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === 'ETIMEDOUT';
const excludeFile = (projectRoot: string): string => path.resolve(projectRoot, git(['rev-parse', '--git-path', 'info/exclude'], projectRoot));
// The exclude file names paths from the top level; the project's own .gitignore from its folder.
function excludeAnchor(projectRoot: string, top: string): string
{
    const fromTop = toPosix(path.relative(fs.realpathSync.native(top), fs.realpathSync.native(projectRoot)));
    return `/${fromTop ? `${fromTop}/` : ''}`;
}
// A folder's real name, or the name it was given where that cannot be resolved.
function realFolder(folder: string): string
{
    try { return fs.realpathSync.native(folder); }
    catch { return folder; }
}

const scopeOf = (projectRoot: string): string => readStampScope(stampFiles({ projectRoot }).read);
const sharedScope = (projectRoot: string): boolean => ['project', 'user'].includes(scopeOf(projectRoot));
// Whether the old variables file still stands in the data root `name`.
const oldFileStands = (projectRoot: string, name: string): boolean => reincludesOld(path.join(projectRoot, name));
// A workspace child installed at `local` scope: the stamp's `scope: local` and a `parent` line in its workspace file.
const localChild = (projectRoot: string): boolean => scopeOf(projectRoot) === 'local' && Boolean(readWorkspace(projectRoot).view.parent);

function docsVersioning(projectRoot: string): { versioning: string | null; fromWorkspace: boolean }
{
    try
    {
        const { resolveDocsVersioning } = require('../install/copy.mts') as typeof import('../install/copy.mts');
        const { value, source } = resolveDocsVersioning(projectRoot, undefined, { ranked: true, withSource: true });
        return { versioning: value, fromWorkspace: source === RANK.chain };
    }
    catch { return { versioning: null, fromWorkspace: false }; }
}

// What git says of a path nothing has ignored or tracked yet: the repository's top folder, or why no line is offered.
// `probe` is what check-ignore is asked about, `tracked` what ls-files lists.
function untold(projectRoot: string, { probe, tracked, ignored, held }: { probe: string; tracked: string; ignored: string; held: string }): { top: string } | { why: string }
{
    let top: string;
    try { top = git(['rev-parse', '--show-toplevel'], projectRoot); }
    catch (err) { return { why: timedOut(err) ? NO_ANSWER : NO_REPOSITORY }; }
    try { git(['check-ignore', '-q', '--', probe], projectRoot); return { why: ignored }; }
    catch (err) { if (timedOut(err)) return { why: NO_ANSWER }; /* not ignored: read on */ }
    try { if (git(['ls-files', '--', tracked], projectRoot)) return { why: held }; }
    catch (err) { if (timedOut(err)) return { why: NO_ANSWER }; /* nothing it could list is tracked */ }
    return { top };
}

export function dataRootOffer({ projectRoot, localChild: asked = false }: OfferOptions): DataRootOffer
{
    // Settings only, never a shell export: a settings value applies over one, and the installer reads it so.
    const { root } = dataRootOf({ projectDir: projectRoot });
    // Probe the root's own .gitignore, which that file re-includes: only a rule OUTSIDE the root ignores it. Asking
    // about `<root>/` itself matched the root's own `/*` (measured, git 2.x) and read every root as ignored.
    const state = untold(projectRoot, {
        probe: `${root}/${GITIGNORE}`, tracked: root,
        ignored: `${root}/ is already ignored`, held: `git tracks files under ${root}/ - committed docs stay committed`,
    });
    if ('why' in state) return { state: 'none', root, why: state.why };
    const docsPath = settingFrom({ env: {}, projectDir: projectRoot, suffix: 'DOCS_PATH' }) || `${root}/docs`;
    const { offer, why } = docsVerdict({ root, docsPath, ...docsVersioning(projectRoot), child: () => asked && localChild(projectRoot) });
    return offer ? { state: 'offer', root, why, top: state.top } : { state: 'none', root, why };
}

// The `.prettierignore` a local workspace child's run created (the stamp's `tool-ignores:` record) - git neither tracks
// nor ignores it, so a teammate never sees it and this clone does not list it. A file the project had is its own.
export function toolIgnoreOffer({ projectRoot, localChild: asked = false }: OfferOptions): ToolIgnoreOffer
{
    const file = PRETTIER_IGNORE;
    const none = (why: string): ToolIgnoreOffer => ({ state: 'none', file, why });
    if (!asked) return none('offered with --local-child only');
    if (readToolIgnores(stampFiles({ projectRoot }).read)[file] !== 'created') return none('the run created none');
    if (!localChild(projectRoot)) return none('not a local install in a workspace');
    const state = untold(projectRoot, { probe: file, tracked: file, ignored: `${file} is already ignored`, held: `git tracks ${file}` });
    if ('why' in state) return none(state.why);
    return { state: 'offer', file, why: 'the install created it for Prettier in a local install in a workspace', top: state.top };
}

// Whether every line `--apply` would write for the data root already stands in one of the two files. The offer's own
// probe cannot say: the root's `.gitignore` re-includes itself past the `/<root>/*` pair. A file that is not a plain
// file by `lstat` counts for nothing (git does not read a linked .gitignore), and so does anything that throws.
export function linesStand(projectRoot: string, { root, top }: DataRootOffer, asked: boolean): boolean
{
    const name = `${root}/`;
    const stand = (file: () => string, anchor: () => string): boolean =>
    {
        try
        {
            const at = file();
            const stats = statIgnoreFile(at);
            if (stats === null || 'fail' in stats) return false;
            const have = trimmedLines(peekIgnoreText(at) ?? '');
            const shared = !asked && sharedScope(projectRoot);
            return rootLines(`${anchor()}${name}`, shared, oldFileStands(projectRoot, name)).every((line) => have.has(line));
        }
        catch { return false; }
    };
    return stand(() => path.join(projectRoot, GITIGNORE), () => '/')
        || (top !== undefined && stand(() => excludeFile(projectRoot), () => excludeAnchor(projectRoot, top)));
}

// The bytes a rewrite starts from: `held` null where the file must not be rewritten (`refusal` says why) and is read only
// to say whether a change was due. Null where there is no line to rewrite.
function rewriteSource(file: string, label: string): { lines: Held['lines']; held: Held | null; refusal: string; linked: boolean } | null
{
    const held = readIgnoreFile(file, label);
    if (!('fail' in held)) return held.mode === undefined ? null : { lines: held.lines, held, refusal: '', linked: false };
    if (!held.refused) throw Object.assign(new Error(held.fail), { file, op: 'read' });   // there but unreadable: the caller stops and names it
    const peeked = peekIgnoreText(file);
    return peeked === null ? null : { lines: splitLines(peeked), held: null, refusal: held.fail, linked: held.link === true };
}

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
    const ownIgnore = path.join(projectRoot, GITIGNORE);
    const files = drop ? [] : [ownIgnore];
    try { files.push(excludeFile(projectRoot)); }
    catch (err) { if (timedOut(err)) throw err; /* no repository: the .gitignore alone */ }
    if (!files.length) return [];
    let prefix = '';
    try { prefix = git(['rev-parse', '--show-prefix'], projectRoot); }
    catch (err) { if (drop || timedOut(err)) throw err; /* no repository: the .gitignore names paths from its own folder */ }
    const old = oldFileStands(projectRoot, root);
    const done: string[] = [];
    for (const file of files)
    {
        const inProject = file === ownIgnore;
        const label = inProject ? LABEL.gitignore : LABEL.exclude;
        const source = rewriteSource(file, label);
        if (source === null) continue;
        const { lines, held, refusal, linked } = source;
        const open = lines.at(-1)?.end === '';   // the file has no final line ending
        const anchor = inProject ? '/' : `/${prefix}`;   // the exclude file names paths from the top level
        const changed = drop ? dropOwnLines(lines, `${anchor}${root}/`) : reshapeOwnLines(lines, { root, anchor, old, eol: held?.eol ?? mainEol(lines) });
        if (!changed) continue;
        // A project folder that is itself a link is the user's own choice of path: the folder test reads its real name.
        const blocked = held === null ? refusal : writeBlocked(inProject ? path.join(realFolder(projectRoot), GITIGNORE) : file, held, label);
        if (blocked !== null) { onRefused?.(file, blocked, linked); continue; }
        const last = lines.at(-1);
        if (open && last !== undefined) last.end = '';
        try { writeAtomically(file, joinLines(lines), held?.mode); }
        catch (err) { throw Object.assign(err as Error, { file, op: 'write' }); }   // the caller names which of the files it could not write
        done.push(file);
    }
    return done;
}

// The lines go to the project's own `.gitignore` (committed - the team shares it) or the repo's
// `.git/info/exclude` (this clone only, no committed file touched). Anchored, so a nested folder of the same
// name elsewhere is untouched; the exclude file's patterns are relative to the top level.
export function applyIgnore({ projectRoot, home, localChild: asked = false }: OfferOptions & { home: string }): ApplyResult
{
    const offer = dataRootOffer({ projectRoot, localChild: asked });
    const tool = toolIgnoreOffer({ projectRoot, localChild: asked });
    const wanted: WantedLine[] = [
        ...(offer.state === 'offer' ? [{ name: `${offer.root}/`, top: offer.top, comment: OWN_COMMENT, shared: !asked && sharedScope(projectRoot) }] : []),
        ...(tool.state === 'offer' ? [{ name: tool.file, top: tool.top, comment: PRETTIER_COMMENT }] : []),
    ];
    if (!wanted.length) return { state: 'none', why: offer.why };
    const inProject = home === 'gitignore';
    const file = inProject ? path.join(projectRoot, GITIGNORE) : excludeFile(projectRoot);
    const anchor = (top: string | undefined): string => (inProject || top === undefined ? '/' : excludeAnchor(projectRoot, top));
    // Fail closed: a file that is there and is not a plain file - a link (git does not read a linked .gitignore, so its lines would count for nothing,
    // and an append must not reach a link's target; git does read a linked info/exclude), a folder, a pipe, a file that cannot be looked at - is refused; only an absent one is made. A refusal comes before 'current', which a link must not earn.
    const label = inProject ? LABEL.gitignore : LABEL.exclude;
    const stats = statIgnoreFile(file, label);
    if (stats !== null && 'fail' in stats) return { state: 'refused', file, why: stats.fail };
    const text = stats === null ? '' : peekIgnoreText(file) ?? '';
    const have = trimmedLines(text);
    const add = wanted
        .map((w) => ({ ...w, lines: rootLines(`${anchor(w.top)}${w.name}`, w.shared, oldFileStands(projectRoot, w.name)) }))
        .filter((w) => !w.lines.every((line) => have.has(line)));
    if (!add.length) return { state: 'current', file };
    // An append reaches the bytes a name stands for: a file another name shares, or a read-only file, is left as it is.
    const blocked = writeBlocked(inProject ? path.join(realFolder(projectRoot), GITIGNORE) : file, stats ?? { mode: undefined, links: undefined }, label);
    if (blocked !== null) return { state: 'refused', file, why: blocked };
    const eol = text.includes(CRLF) ? CRLF : LF;
    const lead = text && !/\r?\n$/.test(text) ? eol : '';
    // The open itself refuses a link swapped in since the look above, and a pipe; the file is made where it was absent.
    const swapped = appendSafely(file, `${lead}${add.map((w) => `${w.comment}${eol}${w.lines.join(eol)}${eol}`).join('')}`, label);
    if (swapped !== null) return { state: 'refused', file, why: swapped };
    const lines = add.flatMap((w) => w.lines);
    return { state: 'applied', file, line: lines.join(' '), lines };
}
