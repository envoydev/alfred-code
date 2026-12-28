// THE SMALL SEEDS - the per-project files and account values a run lays down once.
//
//   - `.claude/AGENTS.md` (the root `AGENTS.md` on `--instructions-at root`, or with no place answer where the project
//     names Cursor; `CLAUDE.md` for either on `--instructions-file claude`, the name the stamp's `instructions-file:` line keeps), from the stack-neutral template,
//     ONLY when the project has no `AGENTS.md`, `.claude/AGENTS.md`, `CLAUDE.md` or `.claude/CLAUDE.md` - beside a
//     CLAUDE.md an AGENTS.md seed would never load, beside another file it would be a second copy of the project's
//     instructions. A root instruction file is the project's own: checked and improved in place, never overwritten -
//     only moved or renamed, on the user's answer to the place or the name question (`placeInstructionFiles`,
//     `renameInstructionFiles`).
//   No ACCOUNT env key since 2.10.1: the one it wrote (CONTEXT7_API_KEY) served the documentation server the stack
//   no longer ships, and a key already there is the user's account, left as it is.
import fs from 'node:fs';
import path from 'node:path';
import { hashBuffer, hashItem } from './library.mts';
import { AGENTS_MD_NOTE, INSTRUCTION_FILES, INSTRUCTION_NAMES, PROJECT_NAME_TOKEN } from './seeds-constants.mts';
import type { GitMove, Log } from './seeds-types.mts';
import { relPosix, toPosix } from '../core/paths.mts';

// The H1 placeholder is stamped with the repo folder name - the same __TOKEN__ convention as the docs-root rule.
// The body the seed writes into .claude/AGENTS.md for this project, or null with no template - also the
// ledger fallback's test that an AGENTS.md is still the unfilled seed (R10).
export function agentsMdBody({ projectRoot, sourceDir, name = path.basename(projectRoot) }: { projectRoot: string, sourceDir: string, name?: string | undefined }): string | null
{
    let body;
    try { body = fs.readFileSync(path.join(sourceDir, 'stack', 'AGENTS.template.md'), 'utf8'); } catch { return null; }
    return body.split(PROJECT_NAME_TOKEN).join(name);
}

// Where an AGENTS.md can already be: the root (loaded beside .claude/AGENTS.md, so it is the project's own
// file) or .claude/. Either one, or any CLAUDE.md, means the project has its instruction file already.
function existingInstructionFile(projectRoot: string): string | null
{
    for (const rel of INSTRUCTION_FILES)
        if (fs.existsSync(path.join(projectRoot, ...rel.split('/')))) return rel;
    return null;
}

// The instruction file's name for an answer to the name question (INSTRUCTION_NAMES); AGENTS.md when nothing was answered.
export const instructionName = (kind: string): string => INSTRUCTION_NAMES[kind] || INSTRUCTION_NAMES.agents;

// What sits at a path itself, a link not followed; null where there is nothing.
const entryAt = (file: string): fs.Stats | null => { try { return fs.lstatSync(file); } catch { return null; } };
// The target of a relative link, or null: moved to another folder, such a link points somewhere else or nowhere.
function relativeTarget(file: string): string | null
{
    if (!entryAt(file)?.isSymbolicLink()) return null;
    const target = fs.readlinkSync(file);
    return path.isAbsolute(target) ? null : target;
}

// Where the stack's seed sits: .claude/<name> while it is there, else a root <name> (seeded or moved there on
// --instructions-at root), else .claude/<name>, where a seed goes. The ledger's `AGENTS.md` row - the seed's row,
// whatever its name - is read at this path, and only a file at that row's hash is the stack's: a root file the project
// wrote never reads as the seed.
export function seededAgentsMdPath(projectRoot: string, kind: string = 'agents'): string
{
    const name = instructionName(kind);
    const inClaude = path.join(projectRoot, '.claude', name);
    const atRoot = path.join(projectRoot, name);
    return !fs.existsSync(inClaude) && fs.existsSync(atRoot) ? atRoot : inClaude;
}
// Where the seed the ledger's `AGENTS.md` row records actually sits: the file under either name still at that row's hash,
// .claude/ first and the install's name first. A rename the answer could not make (a root file already carried the other
// name) leaves the seed under its old name, and reading the row under the answered name hashed the project's own file
// there instead (review 2026-10-23). A root file is the row only while no .claude/ file of the install's name is there,
// as seededAgentsMdPath has it. No row, or no file at it: seededAgentsMdPath.
export function locateSeed(projectRoot: string, kind: string = 'agents', held: string = ''): string
{
    if (held)
    {
        const names: [string, string] = [instructionName(kind), instructionName(kind === 'claude' ? 'agents' : 'claude')];
        const atHash = (dir: string) => names.map((name) => path.join(dir, name)).find((at) =>
        {
            try { return hashItem(at) === held; } catch { return false; /* unreadable: not this one */ }
        });
        const found = atHash(path.join(projectRoot, '.claude'))
            || (!fs.existsSync(path.join(projectRoot, '.claude', names[0])) && atHash(projectRoot));
        if (found) return found;
    }
    return seededAgentsMdPath(projectRoot, kind);
}

// INSTALL only, once: a hand-written title is never clobbered. True when the file was seeded.
export function seedAgentsMd({ projectRoot, sourceDir, at = '', kind = 'agents', log = () => {}, note = () => {} }: { projectRoot: string, sourceDir: string, at?: string, kind?: string, log?: Log, note?: Log }): boolean
{
    const name = instructionName(kind);
    const dest = at === 'root' ? path.join(projectRoot, name) : path.join(projectRoot, '.claude', name);
    // A link or a folder where the seed goes takes the place: a write through a dangling link would land anywhere.
    const there = entryAt(dest);
    if (there && !there.isFile())
    {
        log(`  ${name}: ${relPosix(projectRoot, dest)} is a ${there.isSymbolicLink() ? 'link' : 'folder'} - nothing seeded, nothing written through it`);
        return false;
    }
    const have = existingInstructionFile(projectRoot);
    if (have)
    {
        log(`  ${name}: ${have} is the project's own instruction file - nothing seeded, left as-is (finish its authoring outline if not done)`);
        return false;
    }
    const body = agentsMdBody({ projectRoot, sourceDir });
    if (body === null) { note('AGENTS.template.md not found in the stack source'); return false; }
    try
    {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, body);
    }
    catch (err) { note(`${name} could not be seeded (${(err as Error).message})`); return false; }
    if (at === 'root') log(`  ${name}: seeded to ${name} at the project root - write the project top from its authoring-outline comment`);
    else log(`  ${name}: seeded to .claude/${name} - write the project top from its authoring-outline comment, and keep the '.claude/*' + '!.claude/${name}' gitignore lines so it stays committed`);
    // Claude Code reads CLAUDE.md in every version; only an AGENTS.md has a floor and a file that switches it off.
    if (name === 'AGENTS.md') log(`  ${AGENTS_MD_NOTE}${fs.existsSync(path.join(projectRoot, 'CLAUDE.local.md')) ? ' - the CLAUDE.local.md here already switches it off (Project instructions: claude-md-and-agents-md in /config reads both)' : ''}`);
    return true;
}

// Workspace stage 4c: the canary rule where no stamped folder is above; one at another hash is the user's. Its hash, or null.
export function seedCanary({ projectRoot, sourceDir, on, priorHash = '', log = () => {} }: { projectRoot: string, sourceDir: string, on: boolean, priorHash?: string, log?: Log }): string | null
{
    const at = path.join(projectRoot, '.claude', 'rules', 'alfred-rules.md');
    // A link or a folder there is the user's: nothing is written through it or removed, whatever hash it reads as.
    const there = entryAt(at);
    if (there && !there.isFile())
    {
        // A link to a file of the user's own says nothing, as such a file does.
        const own = fs.existsSync(at) && fs.statSync(at).isFile() && hashItem(at) !== priorHash;
        if (!own) log(`  alfred-rules.md: .claude/rules/alfred-rules.md is a ${there.isSymbolicLink() ? 'link' : 'folder'} - nothing seeded, nothing written through it`);
        return null;
    }
    const [have, text] = [there ? hashItem(at) : null, fs.readFileSync(path.join(sourceDir, 'stack', 'alfred-rules.canary.md'))];
    if (have && have !== priorHash) return null;
    if (!on && have) { fs.unlinkSync(at); log('  canary removed: .claude/rules/alfred-rules.md - the rules are not sent from this folder\'s store'); }
    if (!on) return null;
    if (!have || !fs.readFileSync(at).equals(text)) { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); }
    return hashItem(at);
}

// A project that serves Cursor and gives it no instructions: Cursor reads the root AGENTS.md, never one in .claude/ as the
// project's (a nested file covers its own folder) and no CLAUDE.md at all. The one line that says so, with the act that
// changes it, or '' where the root AGENTS.md is there or the project holds no instruction file. Nothing is moved: the files
// are the team's. `teamClaude` false means this installer renames no CLAUDE.md (renameInstructionFiles' keepClaude);
// `claudeServed` false, with Claude Code left to the team, means the name is not one developer's to change. `teamPlaces`
// false, where the project's own value does not name Cursor, leaves every act to the team.
export function cursorInstructionsLine({ projectRoot, teamPlaces, teamClaude, claudeServed, tracked = () => false }: { projectRoot: string, teamPlaces: boolean, teamClaude: boolean, claudeServed: boolean, tracked?: (file: string) => boolean }): string
{
    const full = (rel: string) => path.join(projectRoot, ...rel.split('/'));
    const has = (rel: string) => fs.existsSync(full(rel));
    let rootIsFile = false;
    try { rootIsFile = fs.statSync(full('AGENTS.md')).isFile(); } catch { /* nothing there, or a link to nothing */ }
    if (rootIsFile) return '';
    const rel = ['.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md'].find(has);
    if (!rel) return '';
    const agents = rel.endsWith('AGENTS.md');
    const inClaude = rel.startsWith('.claude/');
    let act;
    if (!teamPlaces) act = 'the place is the team\'s choice';
    else if (entryAt(full('AGENTS.md'))) act = 'what is at AGENTS.md is not a file, so nothing is moved or renamed there';
    else if (inClaude && relativeTarget(full(rel)) !== null) act = 'it is a relative link, which no run moves';
    else if (agents) act = '/alfred-code:configure (the place row) or --instructions-at root moves it';
    else if (!teamClaude) act = `${tracked(full(rel)) ? 'git mv' : 'mv'} ${rel} AGENTS.md renames it`;
    else if (!claudeServed) act = 'the name is the team\'s choice';
    else if (['CLAUDE.local.md', '.claude/CLAUDE.local.md'].some(has)) act = 'a CLAUDE.local.md here keeps Claude Code from reading an AGENTS.md, so the name stays';
    else act = `/alfred-code:configure (the name${inClaude ? ' and place rows' : ' row'}) or --instructions-file agents${inClaude ? ' --instructions-at root renames and moves it' : ' renames it'}`;
    return `  instructions: Cursor ${agents ? 'does not read' : 'reads no CLAUDE.md, so it does not read'} ${rel} - ${act}`;
}

// UPDATE: a seed the stack still owns - unedited since the run that wrote it (the caller checks the ledger's hash) - is
// the template's until init fills it in, so it is rewritten from THIS release's template. Re-spelling the old body
// alone left the 2.5.0 seed's three capture steps as three lines naming the one capture that replaced them (the
// 2026-10-17 update matrix). True when the file now holds this release's seed.
export function refreshSeededAgentsMd({ projectRoot, sourceDir, kind = 'agents', file = '', log = () => {}, note = () => {} }: { projectRoot: string, sourceDir: string, kind?: string, file?: string, log?: Log, note?: Log }): boolean
{
    const dest = file || seededAgentsMdPath(projectRoot, kind);
    let now;
    try { now = fs.readFileSync(dest, 'utf8'); } catch { return false; }
    // The name the seed was stamped with, not this folder's: a second checkout under another folder name rewrote the
    // committed file's H1 on every update (install-seeds.test.mts). A seed whose H1 is gone is not refreshed.
    const h1 = /^# (.*)\r?\n/.exec(now);
    if (!h1) return false;
    const body = agentsMdBody({ projectRoot, sourceDir, name: h1[1] });
    if (body === null) return false;
    if (now === body) return true;
    try { fs.writeFileSync(dest, body); }
    catch (err) { note(`${relPosix(projectRoot, dest)} could not be refreshed from this release's template (${(err as Error).message}) - it keeps the earlier seed`); return false; }
    log(`  ${path.basename(dest)}: the unfilled seed refreshed from this release's template - nothing in it was yours`);
    return true;
}

// A re-include of the old name in the project's ignore files follows the rename, or the moved file is ignored.
function respellReinclude(projectRoot: string, files: string[], from: string = 'CLAUDE.md', to: string = 'AGENTS.md'): string[]
{
    const done = [];
    const line = new RegExp(`^(\\s*)!(\\/?)\\.claude\\/${from.replace('.', '\\.')}(\\s*)$`, 'gm');
    for (const file of files)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const next = text.replace(line, `$1!$2.claude/${to}$3`);
        if (next === text) continue;
        fs.writeFileSync(file, next);
        done.push(relPosix(projectRoot, file));
    }
    return done;
}

// UPDATE: a `.claude/CLAUDE.md` the stack seeded and nobody edited is the stack's own file, so it moves to
// the AGENTS.md name (`git mv` where git tracks it, so history follows). An edited one is the user's: left
// untouched, named with its move command, never renamed for them. A root AGENTS.md means the project's
// instructions already live there - moving would split them, so it is named and left. Returns
// 'moved' | 'kept-edited' | 'kept-root' | 'kept-both' | 'kept-local' | 'none' (a re-run finds nothing to do).
//   ledgerHash - the hash the last run recorded for `CLAUDE.md`; hash(path) - the installer's file hash
//   tracked(path) / gitMv(from, to) - injected so the module stays free of a git call of its own
export function moveSeededClaudeMd({ projectRoot, sourceDir, ledgerHash = '', hash, tracked = () => false, gitMv = null, log = () => {}, note = () => {} }: { projectRoot: string, sourceDir: string, ledgerHash?: string, hash: (file: string) => string | null, tracked?: (file: string) => boolean, gitMv?: GitMove | null, log?: Log, note?: Log }): string
{
    const from = path.join(projectRoot, '.claude', 'CLAUDE.md');
    const to = path.join(projectRoot, '.claude', 'AGENTS.md');
    if (!fs.existsSync(from)) return 'none';
    const cmd = (git: boolean) => `${git ? 'git mv' : 'mv'} .claude/CLAUDE.md .claude/AGENTS.md`;
    if (fs.existsSync(path.join(projectRoot, 'AGENTS.md')))
    {
        log(`  .claude/CLAUDE.md: left in place - the project's own root AGENTS.md holds its instructions, and moving this one would split them (${AGENTS_MD_NOTE})`);
        return 'kept-root';
    }
    const taken = entryAt(to);
    if (taken && !taken.isFile())
    {
        log(`  .claude/CLAUDE.md: left in place - .claude/AGENTS.md is a ${taken.isSymbolicLink() ? 'link' : 'folder'}, which nothing replaces`);
        return 'kept-both';
    }
    if (taken)
    {
        log('  .claude/CLAUDE.md: left in place - .claude/AGENTS.md exists beside it, and Claude Code ignores AGENTS.md while a CLAUDE.md is there; merge them and delete one');
        return 'kept-both';
    }
    // An AGENTS.md answer kept beside a CLAUDE.local.md (update's ask-local): the renamed seed would sit unread there.
    const local = ['CLAUDE.local.md', path.join('.claude', 'CLAUDE.local.md')].find((rel) => fs.existsSync(path.join(projectRoot, rel)));
    if (local)
    {
        log(`  .claude/CLAUDE.md: left in place - ${toPosix(local)} keeps any AGENTS.md unread, so a renamed seed would stop loading`);
        return 'kept-local';
    }
    let unedited = false;
    try
    {
        if (ledgerHash) unedited = hash(from) === ledgerHash;
        else { const seed = agentsMdBody({ projectRoot, sourceDir }); unedited = seed !== null && fs.readFileSync(from, 'utf8') === seed; }
    }
    catch { unedited = false; }
    const git = tracked(from);
    if (!unedited)
    {
        const who = ledgerHash ? 'yours, edited since the stack seeded it' : 'left as-is - with no ledger row it cannot be told from an older seed';
        log(`  .claude/CLAUDE.md: ${who}; the name ask of /alfred-code:update or configure renames it to AGENTS.md if you want (${AGENTS_MD_NOTE}), or by hand: ${cmd(git)}`);
        return 'kept-edited';
    }
    try
    {
        if (git && gitMv) gitMv(from, to);
        else fs.renameSync(from, to);
    }
    catch (err) { note(`.claude/CLAUDE.md could not be moved to .claude/AGENTS.md (${String((err as Error).message).trim()}) - to do it by hand: ${cmd(git)}`); return 'kept-edited'; }
    log(`  .claude/CLAUDE.md -> .claude/AGENTS.md: the unedited seed moved${git ? ' (git mv, staged as a rename)' : ''}; ${AGENTS_MD_NOTE}`);
    try
    {
        if (/^\s*!\/?\.claude\/CLAUDE\.md\s*$/m.test(fs.readFileSync(path.join(projectRoot, '.gitignore'), 'utf8')))
            log("  .gitignore: change the re-include line to '!.claude/AGENTS.md', or the moved file is ignored");
    }
    catch { /* no .gitignore to read */ }
    return 'moved';
}

// The user's answer to init's / configure's place question (--instructions-at): each instruction file at the other place
// moves - `git mv` where git tracks it, so history follows. A destination already holding one is never overwritten:
// both are named and left. CLAUDE.local.md stays at the root, the one place Claude Code reads it. A file moved into
// .claude/ that git now ignores (untracked, under a '.claude/*' line) is named with the re-include it needs. Returns
// the moves made, `<from> -> <to>` each.
export function placeInstructionFiles({ projectRoot, at = '', tracked = () => false, gitMv = null, ignored = () => false, log = () => {}, note = () => {} }: { projectRoot: string, at?: string, tracked?: (file: string) => boolean, gitMv?: GitMove | null, ignored?: (file: string) => boolean, log?: Log, note?: Log }): string[]
{
    if (at !== 'root' && at !== 'claude') return [];
    const moved = [];
    for (const name of ['AGENTS.md', 'CLAUDE.md'])
    {
        const [fromRel, toRel] = at === 'root' ? [`.claude/${name}`, name] : [name, `.claude/${name}`];
        const from = path.join(projectRoot, ...fromRel.split('/'));
        const to = path.join(projectRoot, ...toRel.split('/'));
        if (!fs.existsSync(from)) continue;
        const taken = entryAt(to);
        if (taken && !taken.isFile()) { log(`  ${fromRel}: left in place - ${toRel} is a ${taken.isSymbolicLink() ? 'link' : 'folder'}, which nothing replaces`); continue; }
        if (taken) { log(`  ${fromRel}: left in place - ${fromRel} and ${toRel} both exist - merge them by hand and delete one`); continue; }
        const link = relativeTarget(from);
        if (link !== null) { log(`  ${fromRel}: left in place - it is a relative link (-> ${link}), which would point somewhere else from ${toRel}`); continue; }
        const git = Boolean(gitMv) && tracked(from);
        try
        {
            fs.mkdirSync(path.dirname(to), { recursive: true });
            if (git && gitMv) gitMv(from, to);
            else fs.renameSync(from, to);
        }
        catch (err) { note(`${fromRel} could not be moved to ${toRel} (${String((err as Error).message).trim()}) - to do it by hand: ${git ? 'git mv' : 'mv'} ${fromRel} ${toRel}`); continue; }
        moved.push(`${fromRel} -> ${toRel}`);
        log(`  ${fromRel} -> ${toRel}: moved on your answer${git ? ' (git mv, staged as a rename)' : ''}`);
        if (at === 'claude' && ignored(to)) log(`  !! ${toRel} is git-ignored here - add '!${toRel}' after the '.claude/*' line in .gitignore, or it stays out of git`);
    }
    return moved;
}

// The user's answer to init's / configure's name question (--instructions-file): the instruction file of the other name
// at the root and in .claude/ is renamed - `git mv` where git tracks it, so history follows - and a `!.claude/<old>`
// re-include in the ignore files follows it. A file already holding the new name is never overwritten: both are named and
// left. A part's own file (`web/AGENTS.md`, the `parts` the caller found) is renamed the same way: Claude Code reads no
// AGENTS.md at all while a CLAUDE.md sits in the working directory or above it (code.claude.com/docs/en/memory, 'When
// Claude Code reads AGENTS.md'), so a part file left under the old name would stop loading with nothing said.
// CLAUDE.local.md is Claude Code's personal file and never renamed. Returns the renames made, `<from> -> <to>` each.
export function renameInstructionFiles({ projectRoot, kind = '', keepClaude = false, seedClaude = false, cursorSays = false, tracked = () => false, gitMv = null, ignoreFiles = [], parts = [], log = () => {}, note = () => {} }: { projectRoot: string, kind?: string, keepClaude?: boolean, seedClaude?: boolean, cursorSays?: boolean, tracked?: (file: string) => boolean, gitMv?: GitMove | null, ignoreFiles?: string[], parts?: string[], log?: Log, note?: Log }): string[]
{
    if (!INSTRUCTION_NAMES[kind]) return [];
    const to = INSTRUCTION_NAMES[kind];
    const from = to === 'AGENTS.md' ? 'CLAUDE.md' : 'AGENTS.md';
    // Claude Code left out of ALFRED_CODE_AGENTS: the name answer is `agents`, since Cursor reads AGENTS.md and not CLAUDE.md.
    // A CLAUDE.md the project keeps is its own file - nothing is renamed, and one line says what Cursor does with it. The one file
    // the stack made - an unedited 2.1.6 `.claude/CLAUDE.md` seed (`seedClaude`, judged by the caller against the ledger) - is
    // the stack's to move, as it is where Claude Code is served: it falls through to the rename below, and nothing else does.
    const keeping = keepClaude && to === 'AGENTS.md';
    if (keeping)
    {
        const kept = ['CLAUDE.md', ...(seedClaude ? [] : ['.claude/CLAUDE.md']), ...parts.filter((rel) => rel.endsWith('/CLAUDE.md'))];
        // Where Cursor is picked, the run's own `instructions: Cursor` line says this of a root or .claude/ file; a part's stays here.
        const here = kept.filter((rel) => fs.existsSync(path.join(projectRoot, ...rel.split('/'))));
        if (here.length && !(cursorSays && here.some((rel) => rel === 'CLAUDE.md' || rel === '.claude/CLAUDE.md')))
            log('instructions-file: CLAUDE.md stays - Cursor reads AGENTS.md, not CLAUDE.md; rename it to AGENTS.md if Cursor should read it');
        if (!seedClaude) return [];
    }
    const moved = [];
    const own = (keeping ? ['.claude/'] : ['', '.claude/']).map((dir) => `${dir}${from}`);
    // A root or .claude/ file already carrying the answered name makes the answer a Keep (or files=both, where neither is
    // renamed): nothing moves, so passing the answer on every ask records it without touching a part of the other name.
    if (['', '.claude/'].some((dir) => fs.existsSync(path.join(projectRoot, ...`${dir}${to}`.split('/'))))) return [];
    for (const fromRel of [...own, ...(keeping ? [] : parts).filter((rel) => rel.endsWith(`/${from}`) && !own.includes(rel))])
    {
        const toRel = `${fromRel.slice(0, -from.length)}${to}`;
        const src = path.join(projectRoot, ...fromRel.split('/'));
        const dest = path.join(projectRoot, ...toRel.split('/'));
        if (!fs.existsSync(src)) continue;
        const taken = entryAt(dest);
        if (taken && !taken.isFile()) { log(`  ${fromRel}: left in place - ${toRel} is a ${taken.isSymbolicLink() ? 'link' : 'folder'}, which nothing replaces`); continue; }
        if (taken) { log(`  ${fromRel}: left as it is - ${toRel} exists beside it; merge them by hand and delete one`); continue; }
        const git = Boolean(gitMv) && tracked(src);
        try
        {
            if (git && gitMv) gitMv(src, dest);
            else fs.renameSync(src, dest);
        }
        catch (err) { note(`${fromRel} could not be renamed to ${toRel} (${String((err as Error).message).trim()}) - to do it by hand: ${git ? 'git mv' : 'mv'} ${fromRel} ${toRel}`); continue; }
        moved.push(`${fromRel} -> ${toRel}`);
        log(`  ${fromRel} -> ${toRel}: renamed on your answer${git ? ' (git mv, staged as a rename)' : ''}`);
    }
    if (moved.some((m) => m.startsWith('.claude/')))
    {
        let fixed: string[] = [];
        try { fixed = respellReinclude(projectRoot, [path.join(projectRoot, '.gitignore'), ...ignoreFiles], from, to); }
        catch (err) { note(`the '!.claude/${from}' re-include line could not be re-spelled (${(err as Error).message}) - change it to '!.claude/${to}' by hand`); }
        for (const f of fixed) log(`  ${f}: the re-include line now names .claude/${to}`);
    }
    return moved;
}

// The seed's ledger row after a rename: library.hashItem folds the file name into the hash, so the same bytes under the
// other name read as the user's edit - never refreshed again, kept by uninstall. A file that still holds what the row
// recorded under the other name is re-keyed to its new one; anything else keeps the row it had.
export function seedRowAfterRename(held: string, file: string): string
{
    if (!held) return held;
    let buf;
    try { buf = fs.readFileSync(file); } catch { return held; }
    const name = path.basename(file);
    const other = name === 'AGENTS.md' ? 'CLAUDE.md' : 'AGENTS.md';
    return hashBuffer(other, buf) === held ? hashBuffer(name, buf) : held;
}

// The name question's fact line (update-preflight.js, the full read and --offers): the name this install works with -
// `agents` or `claude` (the stamp's answer, else AGENTS.md) - then which names the project's instruction files at the root
// and in .claude/ carry (`none`, `agents`, `claude` or `both`), the stamp's answer (`none` before 2.10.0 asked it),
// whether a CLAUDE.local.md sits at the root or in .claude/, and what an update does with it:
//   ask-rename    - no answer yet and the one CLAUDE.md is .claude/'s: the update asks with 'Rename to AGENTS.md'
//                   recommended, so an unattended update renames as 2.9.0's did (the user's rulings of 2026-10-22)
//   ask           - no answer yet otherwise (a root CLAUDE.md among them, Keep first), or the files carry the other
//                   name than the answer: the update asks once
//   record-claude - no answer yet, and the files are CLAUDE.md beside a CLAUDE.local.md, which keeps any AGENTS.md unread
//                   (Claude Code reads AGENTS.md only while no CLAUDE.md or CLAUDE.local.md sits beside or above it):
//                   CLAUDE.md, unasked
//   ask-local     - the same files under an `agents` answer: the update asks with that reason - keep CLAUDE.md
//                   (recommended), or keep the answer and rename nothing - and never writes over the answer unasked
//                   (review 2026-10-23, finding 5)
//   agents-only   - Claude Code is left out of ALFRED_CODE_AGENTS (`claudeServed` false): no ask, the walk passes
//                   `--instructions-file agents` and a CLAUDE.md the project keeps stays as it is
//   none          - nothing to name, or the answer the files already carry
export function instructionsFileLine(projectRoot: string, answer: string = '', claudeServed: boolean = true): string
{
    const at = (rel: string) => fs.existsSync(path.join(projectRoot, ...rel.split('/')));
    const has = (name: string) => ['', '.claude/'].some((dir) => at(`${dir}${name}`));
    const a = has('AGENTS.md');
    const c = has('CLAUDE.md');
    const files = a && c ? 'both' : a ? 'agents' : c ? 'claude' : 'none';
    const said = INSTRUCTION_NAMES[answer] ? answer : '';
    const local = has('CLAUDE.local.md');
    // 2.9.0's update only ever renamed .claude/CLAUDE.md: a root CLAUDE.md is the team's own file, so it gets the plain
    // ask, Keep first, and an unattended update leaves it be.
    const update = !claudeServed ? 'agents-only'
        : files === 'none' ? 'none'
        : local && files === 'claude' && !said ? 'record-claude'
            : local && files === 'claude' && said === 'agents' ? 'ask-local'
            : !said && files === 'claude' && !at('CLAUDE.md') ? 'ask-rename'
                : !said || (files !== 'both' && files !== said) ? 'ask' : 'none';
    return `instructions-file: ${said || 'agents'} files=${files} answer=${said || 'none'} local=${local ? 'yes' : 'no'} update=${update}`;
}

// The place question's fact line (update-preflight.js --offers): where the instruction files are - `none`, `claude`
// (all under .claude/), `root` or `split` - then each one found.
export function instructionsLine(projectRoot: string): string
{
    const have = ['AGENTS.md', 'CLAUDE.md', '.claude/AGENTS.md', '.claude/CLAUDE.md'].filter((rel) => fs.existsSync(path.join(projectRoot, ...rel.split('/'))));
    if (!have.length) return 'instructions: none';
    const inClaude = have.filter((rel) => rel.startsWith('.claude/')).length;
    return `instructions: ${inClaude === have.length ? 'claude' : inClaude ? 'split' : 'root'} ${have.join(' ')}`;
}
