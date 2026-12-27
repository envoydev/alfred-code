// Workspace stage 3: a library skill - on the copy route a library agent too - lives once in `.alfred/stack/<kind>` of the
// workspace root (or a project in no workspace), linked from each project's `.claude/<kind>` where git cannot commit a
// link; both kinds are folders (an agent `<name>/<name>.md`). On Windows a skill is a junction and an agent a folder copy
// with its hash only while AGENT_JUNCTION_ON_WIN32 is off (no hard link: every save breaks one, P11).
import fs from 'node:fs';
import path from 'node:path';
import { hashItem } from './library.mts';
import { AGENT_JUNCTION_ON_WIN32, GIT_ENTRY, GIT_STATE_TIMEOUT_MS, KINDS } from './links-constants.mts';
import type { Home, KindRun, LinkRow, Log, Member, Report, Runtime, Stats, StoreHome, Want } from './links-types.mts';
import * as runtime from './runtime.mts';
import { validItemName } from './stamp-command.mts';
import { lstatOrNull } from '../core/disk-reads.mts';
import { relPosix } from '../core/paths.mts';
export { AGENT_JUNCTION_ON_WIN32, KINDS } from './links-constants.mts';

export const fileOf = (kind: string, name: string) => (kind === 'rules' ? `${name}.md` : name);
const real = (p: string): string | null => { try { return fs.realpathSync(p); } catch { return null; } };
const linkText = (p: string): string => { try { return fs.readlinkSync(p); } catch { return ''; } };
const isItem = (kind: string, st: Stats | null) => st !== null && !st.isSymbolicLink() && (kind === 'rules' ? st.isFile() : st.isDirectory());
// An agent is the folder `<dir>/<name>` holding `<name>.md`; a name may come as its file (`<name>.md`), the spelling the lists and ledger rows keep.
// `agentAt` is what is on disk for it - the folder, else an older install's flat `<name>.md` still waiting for its move - and `agentFile`
// the file that holds its text.
export const agentDir = (dir: string, nameOrFile: string) => path.join(dir, String(nameOrFile).replace(/\.md$/, ''));
export const agentAt = (dir: string, nameOrFile: string) => { const folder = agentDir(dir, nameOrFile); return lstatOrNull(folder) || !lstatOrNull(`${folder}.md`) ? folder : `${folder}.md`; };
export const agentFile = (dir: string, nameOrFile: string) => { const at = agentAt(dir, nameOrFile); return at.endsWith('.md') ? at : path.join(at, `${path.basename(at)}.md`); };
export const storeOf = (root: string, kind: string) => path.join(root, '.alfred', 'stack', kind);
export const kept = (p: string, base: string = '.claude') => `  agent kept: ${base}/${p} - edited since it was copied from the store, so it is yours`;
const NO_REPORT: Report = Object.freeze({ add() {}, update() {}, remove() {}, keep() {} });
const STACK_STORE_MARK = `${path.sep}.alfred${path.sep}stack${path.sep}`;
// A line said once per `said` set: the migration and the link pass both meet the same user's file.
export const tell = (log: Log, said: Set<string>, line: string) => { if (said.has(line)) return; said.add(line); log(line); };
// A `<kind>/<file>` path as the report names it: `skill x`, `agent y`.
const keepPath = (report: Report, p: string) => { const [kind, file] = (p.split('/') as [string, string]); report.keep(kind.slice(0, -1), file); };
// Whether the link `name` in `dir` points into a `.alfred/stack/` folder (a path that may be gone), and whether it does while
// its target is gone: the stack's own link, as pruneDanglingLinks and the library check read it.
export const pointsIntoStore = (dir: string, name: string) => `${path.resolve(dir, fs.readlinkSync(path.join(dir, name)))}${path.sep}`.includes(STACK_STORE_MARK);
const isDanglingStackLink = (dir: string, name: string) => !fs.existsSync(path.join(dir, name)) && pointsIntoStore(dir, name);
// The links in `.claude/<kind>` that no record lists, whose target path lies in a `.alfred/stack/` folder and is gone: the stack's own
// (its store lost the item). A link to any other place, and a live one, is the user's and stays.
function pruneDanglingLinks({ projectRoot, kind, listed, log, report }: KindRun & { listed: { has(key: string): boolean } })
{
    const dir = path.join(projectRoot, '.claude', kind);
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.filter((e) => e.isSymbolicLink() && !listed.has(`${kind}/${e.name}`)))
    {
        const at = path.join(dir, entry.name);
        if (!isDanglingStackLink(dir, entry.name)) continue;
        fs.unlinkSync(at);
        report.remove('link', `${kind}/${entry.name}`);
        log(`link removed: .claude/${kind}/${entry.name} - its target in the store is gone`);
    }
}
const copyItem = (from: string, to: string) => { fs.rmSync(to, { recursive: true, force: true }); fs.cpSync(from, to, { recursive: true }); };
// Whether a `.git` entry (file or folder) sits at `dir` or any parent: a plain existence check, so a repo git refuses to read
// (dubious ownership, exit 128) is told from a folder under no repository.
function underGitEntry(dir: string): boolean
{
    for (let at = dir; ; at = path.dirname(at))
    {
        if (fs.existsSync(path.join(at, GIT_ENTRY))) return true;
        if (path.dirname(at) === at) return false;
    }
}
// `none` outside a repository, else git's own word; a tracked file inside makes the folder `visible` (a link would replace
// a committed path); `unknown` when git cannot be run, fails, exits non-zero at ls-files, or is killed by its timeout (an `error` or a null status),
// and when `rev-parse` exits non-zero under a `.git` entry (a repo git refuses to read).
export function gitState(dir: string, { rt = runtime }: { rt?: Runtime | undefined } = {}): string
{
    let at = path.resolve(dir);
    while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
    const run = (args: string[]) => rt.spawnCommand('git', args, { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: GIT_STATE_TIMEOUT_MS });
    const failed = (r: ReturnType<typeof run>) => Boolean(r.error) || r.status === null;
    const inside = run(['rev-parse', '--is-inside-work-tree']);
    if (failed(inside)) return 'unknown';
    if (inside.status !== 0) return underGitEntry(at) ? 'unknown' : 'none';
    if (String(inside.stdout).trim() !== 'true') return 'none';
    const ignored = run(['check-ignore', '-q', '--', dir]);
    if (failed(ignored)) return 'unknown';
    if (ignored.status !== 0) return ignored.status === 1 ? 'visible' : 'unknown';
    // Kept as a net for git versions where check-ignore answers 0 on a folder that holds a tracked file (a current git answers 1, so the
    // test in tests/links.test.mts stubs check-ignore to 0 to reach this call): the folder is visible while git tracks anything in it.
    const tracked = run(['ls-files', '--', dir]);
    if (failed(tracked) || tracked.status !== 0) return 'unknown';
    return String(tracked.stdout || '').trim() ? 'visible' : 'ignored';
}
// Where a project's items of a kind live; a plan run (`write` false) reads the store only once it exists (ruling 5).
export function homeOf(projectRoot: string, kind: string, { rt, write = true }: { rt?: Runtime | undefined, write?: boolean } = {}): Home
{
    const state = gitState(path.join(projectRoot, '.claude', kind), { rt });
    const store = (state === 'none' || state === 'ignored') && (write || Boolean(fs.statSync(storeOf(projectRoot, kind), { throwIfNoEntry: false })?.isDirectory()));
    return { dir: store ? storeOf(projectRoot, kind) : path.join(projectRoot, '.claude', kind), store, state };
}
// The nearest real item: the project's own store, then each member's home. A link is never a holder; a name of another
// shape than the installer's own never reaches a path join.
const dirsOf = (root: string, members: Member[], kind: string, rt: Runtime | undefined) => [storeOf(root, kind), ...members.map((m) => homeOf(m.root, kind, { rt, write: false }).dir)];
const findHolder = (dirs: string[], kind: string, name: string): string | null => (validItemName(name) ? dirs.map((d) => path.join(d, fileOf(kind, name))).find((p) => isItem(kind, lstatOrNull(p))) || null : null);
export const holderOf = ({ projectRoot, members = [], kind, name, rt }: { projectRoot: string, members?: Member[], kind: string, name: string, rt?: Runtime | undefined }) => findHolder(dirsOf(projectRoot, members, kind, rt), kind, name);
// Each named real item of `.claude/<kind>` the store lacks is renamed into it; the first rename that throws puts back
// what this call moved, and the kind runs from `.claude` as copies this run.
export function moveIn({ projectRoot, kind, names = [], home, log = () => {} }: { projectRoot: string, kind: string, names?: string[], home: StoreHome, log?: Log }): { moved: string[], failed: string[] }
{
    const moved: string[] = [];
    const src = (n: string) => path.join(projectRoot, '.claude', kind, fileOf(kind, n));
    for (const name of home && home.store ? names.filter((n) => validItemName(n)) : [])
    {
        if (!isItem(kind, lstatOrNull(src(name))) || lstatOrNull(path.join(home.dir, fileOf(kind, name)))) continue;
        try { fs.mkdirSync(home.dir, { recursive: true }); fs.renameSync(src(name), path.join(home.dir, fileOf(kind, name))); moved.push(name); }
        catch (err)
        {
            for (const m of moved) fs.renameSync(path.join(home.dir, fileOf(kind, m)), src(m));
            log(`  !! ${kind} stay in .claude this run: ${name} could not be moved (${(err as NodeJS.ErrnoException).code || (err as Error).message})`);
            return { moved: [], failed: [name] };
        }
    }
    for (const m of moved) log(`${kind.slice(0, -1)} moved to the store: ${m}`);
    return { moved, failed: [] };
}
// Removes what the record made - a link, or a copy still at its recorded hash; true when it went.
function drop(at: string, e: LinkRow)
{
    const st = lstatOrNull(at);
    const ours = st !== null && (e.kind === 'copy' ? !st.isSymbolicLink() && hashItem(at) === e.hash : st.isSymbolicLink());
    if (ours) { if (st.isSymbolicLink()) fs.unlinkSync(at); else fs.rmSync(at, { recursive: true, force: true }); }
    return ours;
}
function make({ projectRoot, kind, p, at, holder, platform, symlink, agentJunction, log }: { projectRoot: string, kind: string, p: string, at: string, holder: string, platform: string, symlink: typeof fs.symlinkSync, agentJunction: boolean, log: Log }): LinkRow | null
{
    fs.mkdirSync(path.dirname(at), { recursive: true });
    const copy = () => { copyItem(holder, at); log(`agent copy: .claude/${p} - a link cannot be made here`); return { path: p, kind: 'copy', hash: (hashItem(at) as string) }; };
    if (kind === 'agents' && platform === 'win32' && !agentJunction) return copy();
    const junction = platform === 'win32';
    try { symlink(junction ? holder : path.relative((real(path.dirname(at)) as string), (real(holder) as string)), at, junction ? 'junction' : 'dir'); }
    catch (err) { if (kind === 'agents') return copy(); log(`  !! link not made: .claude/${p} - ${(err as NodeJS.ErrnoException).code || (err as Error).message}`); return null; }
    log(`link: .claude/${p} -> ${relPosix(projectRoot, holder)}`);
    return { path: p, kind: junction ? 'junction' : 'symlink', hash: '' };
}
// Why the kind has no store here, as the line that names it ends.
function whyNoStore(projectRoot: string, kind: string, state: string): string
{
    if (state === 'unknown') return 'git could not read the repository here';
    if (lstatOrNull(path.join(projectRoot, '.claude'))?.isSymbolicLink()) return `.claude is a link into a folder whose git sees ${kind} - an ignore line for it there lets the store be used`;
    return `git does not ignore that folder here - the store needs the local scope, or an ignore line for it and 'git rm -r --cached .claude/${kind}'`;
}
// A kind git sees (a scope move): each listed link becomes a real copy of its target, moved out of this project's own store, else copied.
function linksToCopies({ projectRoot, kind, log }: KindRun, rows: LinkRow[]): void
{
    for (const row of rows)
    {
        const at = path.join(projectRoot, '.claude', row.path);
        const target = real(at);
        if (row.kind === 'copy' || !drop(at, row) || !target) continue;
        let moved = false;
        if (target.startsWith(`${real(storeOf(projectRoot, kind))}${path.sep}`))
        {
            try { fs.renameSync(target, at); moved = true; }
            catch { /* the store sits on another volume, or the item is held: it is copied */ }
        }
        if (!moved) fs.cpSync(target, at, { recursive: true });
        log(`link replaced by a copy: .claude/${row.path}`);
    }
}
// An item no holder has any more: what the record made for it goes, and the line says whether its target is there.
function dropUnheld({ projectRoot, kind, log, report }: KindRun, row: LinkRow, live: boolean): void
{
    if (!drop(path.join(projectRoot, '.claude', row.path), row)) return;
    const isCopy = row.kind === 'copy';
    report.remove(isCopy ? kind.slice(0, -1) : 'link', isCopy ? path.basename(row.path) : row.path);
    log(`${isCopy ? 'copy' : 'link'} removed: .claude/${row.path} - ${live ? 'nothing this project links from holds it now' : 'its target is gone'}`);
}
// Makes, keeps, re-points and removes the links of `want` ([{ kind, name }]) against the record `prior`; returns the new
// record. A real item or an unlisted link at a path is the user's; a kind git sees is named and left (ruling 11).
export function syncLinks({ projectRoot, members = [], want = [], prior = [], keep = false, rt, platform = process.platform, symlink = fs.symlinkSync, agentJunction = AGENT_JUNCTION_ON_WIN32, log = () => {}, said = new Set(), report = NO_REPORT, pruneDangling = false }: { projectRoot: string, members?: Member[], want?: Want[], prior?: LinkRow[], keep?: boolean, rt?: Runtime | undefined, platform?: string, symlink?: typeof fs.symlinkSync, agentJunction?: boolean, log?: Log, said?: Set<string>, report?: Report, pruneDangling?: boolean }): LinkRow[]
{
    const out: LinkRow[] = [];
    const listed = new Map(prior.map((e) => ([e.path, e] as [string, LinkRow])));
    for (const kind of KINDS)
    {
        const run: KindRun = { projectRoot, kind, log, report };
        const mine = prior.filter((e) => e.path.startsWith(`${kind}/`));
        if (pruneDangling) pruneDanglingLinks({ ...run, listed });
        const home = homeOf(projectRoot, kind, { rt });
        if (!home.store)
        {
            if (want.some((w) => w.kind === kind)) log(`  ${kind} stay as copies in .claude/${kind}: ${whyNoStore(projectRoot, kind, home.state)}`);
            // where git could not run each entry stays; where it sees the kind none does
            if (home.state === 'visible') linksToCopies(run, mine);
            else for (const entry of mine) out.push(entry);
            continue;
        }
        const dirs = dirsOf(projectRoot, members, kind, rt);
        const seen = new Set();
        for (const { name } of want.filter((w) => w.kind === kind && validItemName(w.name)))
        {
            const p = `${kind}/${fileOf(kind, name)}`;
            const at = path.join(projectRoot, '.claude', p);
            const was = listed.get(p);
            const st = lstatOrNull(at);
            // keep (the workspace switched off): a listed link that still resolves, or copy at its hash, stays - its chain unread this run
            const holder = findHolder(dirs, kind, name) || (keep && was && real(at)) || null;
            const link = st !== null && st.isSymbolicLink() && was !== undefined && was.kind !== 'copy';
            const copy = st !== null && !st.isSymbolicLink() && was !== undefined && was.kind === 'copy';
            seen.add(p);
            // a flat agent file of an older install beside the folder: the user's (the stack's own moved, migrateFlatAgents) - kept, and nothing linked over it
            if (kind === 'agents' && !st && lstatOrNull(`${at}.md`)?.isFile()) { tell(log, said, kept(`${p}.md`)); keepPath(report, p); continue; }
            if (!holder) { if (was) dropUnheld(run, was, link && fs.existsSync(at)); }
            else if (!st || (link && real(at) !== real(holder)))
            {
                if (st) fs.unlinkSync(at);
                const made = make({ projectRoot, kind, p, at, holder, platform, symlink, agentJunction, log });
                if (made) out.push(made);
                if (made && st) { log(`link re-pointed: .claude/${p}`); report.update(kind.slice(0, -1), name); }
            }
            else if (link) out.push(was);
            else if (copy && hashItem(at) !== was.hash) { tell(log, said, kept(p)); keepPath(report, p); }
            else if (copy && kind === 'agents' && platform === 'win32' && agentJunction)
            {
                fs.rmSync(at, { recursive: true, force: true });
                const made = make({ projectRoot, kind, p, at, holder, platform, symlink, agentJunction, log });
                if (made) { out.push(made); log(`agent copy replaced by a junction: .claude/${p}`); report.update('agent', name); }
            }
            else if (copy) { const h = (hashItem(holder) as string); if (h !== was.hash) copyItem(holder, at); out.push({ path: p, kind: 'copy', hash: h }); }
            else { keepPath(report, p); log(`  !! link skipped: .claude/${p} - ${st.isSymbolicLink() ? 'a link the stamp does not list, so it is yours' : 'a real folder or file of that name is yours'}`); }
        }
        for (const e of mine.filter((x) => !seen.has(x.path)))
        {
            const at = path.join(projectRoot, '.claude', e.path);
            const gone = !fs.existsSync(at);
            if (drop(at, e) && gone) { report.remove('link', e.path); log(`link removed: .claude/${e.path} - its target is gone`); }
        }
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
// What a project links from a chain: each listed link pointing (dangling or not) outside its own store, and a copy its store lacks -
// one that is on disk: a link or copy the user deleted is missing here, not inherited.
export function inherited(projectRoot: string, record: LinkRow[]): LinkRow[]
{
    return record.filter((row) =>
    {
        const [kind, leaf] = (row.path.split('/') as [string, string]);
        const at = path.join(projectRoot, '.claude', row.path);
        if (!lstatOrNull(at)) return false;
        const own = real(storeOf(projectRoot, kind)) || storeOf(real(projectRoot) || projectRoot, kind);
        if (row.kind === 'copy') return !fs.existsSync(path.join(own, leaf));
        const target = real(at) || path.resolve(real(path.dirname(at)) || '', linkText(at));
        return !target.startsWith(own + path.sep);
    });
}
export const removeLinks = ({ projectRoot, record = [], log = () => {} }: { projectRoot: string, record?: LinkRow[], log?: Log }) => record.forEach((e) => { const at = path.join(projectRoot, '.claude', e.path); if (!drop(at, e) && e.kind === 'copy' && lstatOrNull(at)) log(kept(e.path)); });
// Each entry's state: ok, dangling, missing, edited (a copy changed here) or stale (a copy at its recorded text while the
// store's file moved on).
export function checkLinks({ projectRoot, record = [], members = [], rt }: { projectRoot: string, record?: LinkRow[], members?: Member[], rt?: Runtime | undefined }): { path: string, state: string }[]
{
    return record.map((e) =>
    {
        const [kind, file] = (e.path.split('/') as [string, string]);
        const at = path.join(projectRoot, '.claude', e.path);
        const st = lstatOrNull(at);
        if (!st || (e.kind !== 'copy' && !st.isSymbolicLink())) return { path: e.path, state: 'missing' };
        if (e.kind !== 'copy') return { path: e.path, state: fs.existsSync(at) ? 'ok' : 'dangling' };
        if (hashItem(at) !== e.hash) return { path: e.path, state: 'edited' };
        const holder = holderOf({ projectRoot, members, kind, name: file.replace(/\.md$/, ''), rt });
        return { path: e.path, state: holder && hashItem(holder) !== e.hash ? 'stale' : 'ok' };
    });
}
// An older install held an agent as a flat `<name>.md` (in the store or in `.claude/agents`). One at a hash the stamp or the
// ledger recorded for it (`hashes`: name -> hashes) goes into the kind's home as `<name>/<name>.md` (a folder holds the same
// bytes under the same hash) and is logged; so does one of a name nothing recorded that `isStacks(name, file)` vouches for
// (the caller's test: the stack's own text, or a stamp that never recorded picks). Any other is the user's and stays - the
// store's is named here, the `.claude` one by syncLinks. `names` are the seats looked at, besides the recorded ones.
export function migrateFlatAgents({ projectRoot, home, hashes = {}, names = [], isStacks = () => false, log = () => {}, said = new Set(), report = NO_REPORT }: { projectRoot: string, home: StoreHome, hashes?: Record<string, string[]>, names?: string[], isStacks?: (name: string, file: string) => boolean, log?: Log, said?: Set<string>, report?: Report })
{
    const target = (name: string) => path.join(home.dir, name);
    for (const name of [...new Set([...Object.keys(hashes), ...names])].filter((n) => validItemName(n)))
    {
        let moved = false;
        for (const [flat, base] of ([[path.join(storeOf(projectRoot, 'agents'), `${name}.md`), '.alfred/stack/agents'], [path.join(projectRoot, '.claude', 'agents', `${name}.md`), null]] as [string, string | null][]))
        {
            const st = lstatOrNull(flat);
            if (!st || !st.isFile()) continue;
            if (!(hashes[name] || []).includes((hashItem(flat) as string)) && (Object.hasOwn(hashes, name) || !isStacks(name, flat)))
            {
                // The store's flat file is named here; the `.claude` one by the prune or syncLinks - unless the home is the store, where neither looks at it.
                if (base) tell(log, said, kept(`${name}.md`, `.alfred/stack/agents`));
                else if (home.store) tell(log, said, kept(`agents/${name}.md`));
                report.keep('agent', name);
                continue;
            }
            if (lstatOrNull(target(name))) fs.unlinkSync(flat);
            else { fs.mkdirSync(target(name), { recursive: true }); fs.renameSync(flat, path.join(target(name), `${name}.md`)); }
            moved = true;
        }
        if (moved) { report.update('agent', name); log(`agent moved to a folder: ${name}`); }
    }
}
