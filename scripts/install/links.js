'use strict';
// Workspace stage 3: a library skill - on the copy route a library agent too - lives once in `.alfred/stack/<kind>` of the
// workspace root (or a project in no workspace), linked from each project's `.claude/<kind>` where git cannot commit a
// link; both kinds are folders (an agent `<name>/<name>.md`). On Windows a skill is a junction and an agent a folder copy
// with its hash only while AGENT_JUNCTION_ON_WIN32 is off (no hard link: every save breaks one, P11).
const fs = require('node:fs');
const path = require('node:path');
const { hashItem } = require('./library.js');
const { validItemName } = require('./stamp.js');
const KINDS = ['skills', 'agents'];
// Whether an agent folder is a junction on Windows, like a skill. On since 2026-11-24: a headless claude -p in the VM listed and
// dispatched an agent through a junction (docs/layered-native-rules-evidence.md, check 1).
const AGENT_JUNCTION_ON_WIN32 = true;
const fileOf = (kind, name) => (kind === 'rules' ? `${name}.md` : name);
const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const isItem = (kind, st) => Boolean(st) && !st.isSymbolicLink() && (kind === 'rules' ? st.isFile() : st.isDirectory());
// An agent is the folder `<dir>/<name>` holding `<name>.md`; a name may come as its file (`<name>.md`), the spelling the lists and ledger rows keep.
// `agentAt` is what is on disk for it - the folder, else an older install's flat `<name>.md` still waiting for its move - and `agentFile`
// the file that holds its text.
const agentDir = (dir, nameOrFile) => path.join(dir, String(nameOrFile).replace(/\.md$/, ''));
const agentAt = (dir, nameOrFile) => { const folder = agentDir(dir, nameOrFile); return lstat(folder) || !lstat(`${folder}.md`) ? folder : `${folder}.md`; };
const agentFile = (dir, nameOrFile) => { const at = agentAt(dir, nameOrFile); return at.endsWith('.md') ? at : path.join(at, `${path.basename(at)}.md`); };
const storeOf = (root, kind) => path.join(root, '.alfred', 'stack', kind);
const kept = (p, base = '.claude') => `  agent kept: ${base}/${p} - edited since it was copied from the store, so it is yours`;
const NO_REPORT = Object.freeze({ add() {}, update() {}, remove() {}, keep() {} });
const STACK_STORE_MARK = `${path.sep}.alfred${path.sep}stack${path.sep}`;
// A line said once per `said` set: the migration and the link pass both meet the same user's file.
const tell = (log, said, line) => { if (said.has(line)) return; said.add(line); log(line); };
// A `<kind>/<file>` path as the report names it: `skill x`, `agent y`.
const keepPath = (report, p) => { const [kind, file] = p.split('/'); report.keep(kind.slice(0, -1), file); };
// Whether the link `name` in `dir` points into a `.alfred/stack/` folder (a path that may be gone), and whether it does while
// its target is gone: the stack's own link, as pruneDanglingLinks and the library check read it.
const pointsIntoStore = (dir, name) => `${path.resolve(dir, fs.readlinkSync(path.join(dir, name)))}${path.sep}`.includes(STACK_STORE_MARK);
const isDanglingStackLink = (dir, name) => !fs.existsSync(path.join(dir, name)) && pointsIntoStore(dir, name);
// The links in `.claude/<kind>` that no record lists, whose target path lies in a `.alfred/stack/` folder and is gone: the stack's own
// (its store lost the item). A link to any other place, and a live one, is the user's and stays.
function pruneDanglingLinks({ projectRoot, kind, listed, log, report })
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
const copyItem = (from, to) => { fs.rmSync(to, { recursive: true, force: true }); fs.cpSync(from, to, { recursive: true }); };
// `none` outside a repository, else git's own word; a tracked file inside makes the folder `visible` (a link would replace
// a committed path); `unknown` when git cannot be run.
function gitState(dir, { rt = require('./runtime.mts') } = {})
{
    let at = path.resolve(dir);
    while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
    const run = (args) => rt.spawnCommand('git', args, { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const inside = run(['rev-parse', '--is-inside-work-tree']);
    if (inside.error) return 'unknown';
    if (inside.status !== 0 || String(inside.stdout).trim() !== 'true') return 'none';
    const ignored = run(['check-ignore', '-q', '--', dir]);
    if (ignored.status !== 0) return ignored.status === 1 ? 'visible' : 'unknown';
    return String(run(['ls-files', '--', dir]).stdout || '').trim() ? 'visible' : 'ignored';
}
// Where a project's items of a kind live; a plan run (`write` false) reads the store only once it exists (ruling 5).
function homeOf(projectRoot, kind, { rt, write = true } = {})
{
    const state = gitState(path.join(projectRoot, '.claude', kind), { rt });
    const store = (state === 'none' || state === 'ignored') && (write || Boolean(fs.statSync(storeOf(projectRoot, kind), { throwIfNoEntry: false })?.isDirectory()));
    return { dir: store ? storeOf(projectRoot, kind) : path.join(projectRoot, '.claude', kind), store, state };
}
// The nearest real item: the project's own store, then each member's home. A link is never a holder; a name of another
// shape than the installer's own never reaches a path join.
const dirsOf = (root, members, kind, rt) => [storeOf(root, kind), ...members.map((m) => homeOf(m.root, kind, { rt, write: false }).dir)];
const findHolder = (dirs, kind, name) => (validItemName(name) ? dirs.map((d) => path.join(d, fileOf(kind, name))).find((p) => isItem(kind, lstat(p))) || null : null);
const holderOf = ({ projectRoot, members = [], kind, name, rt }) => findHolder(dirsOf(projectRoot, members, kind, rt), kind, name);
// Each named real item of `.claude/<kind>` the store lacks is renamed into it; the first rename that throws puts back
// what this call moved, and the kind runs from `.claude` as copies this run.
function moveIn({ projectRoot, kind, names = [], home, log = () => {} })
{
    const moved = [];
    const src = (n) => path.join(projectRoot, '.claude', kind, fileOf(kind, n));
    for (const name of home && home.store ? names.filter((n) => validItemName(n)) : [])
    {
        if (!isItem(kind, lstat(src(name))) || lstat(path.join(home.dir, fileOf(kind, name)))) continue;
        try { fs.mkdirSync(home.dir, { recursive: true }); fs.renameSync(src(name), path.join(home.dir, fileOf(kind, name))); moved.push(name); }
        catch (err)
        {
            for (const m of moved) fs.renameSync(path.join(home.dir, fileOf(kind, m)), src(m));
            log(`  !! ${kind} stay in .claude this run: ${name} could not be moved (${err.code || err.message})`);
            return { moved: [], failed: [name] };
        }
    }
    for (const m of moved) log(`${kind.slice(0, -1)} moved to the store: ${m}`);
    return { moved, failed: [] };
}
// Removes what the record made - a link, or a copy still at its recorded hash; true when it went.
function drop(at, e)
{
    const st = lstat(at);
    const ours = Boolean(st) && (e.kind === 'copy' ? !st.isSymbolicLink() && hashItem(at) === e.hash : st.isSymbolicLink());
    if (ours) { if (st.isSymbolicLink()) fs.unlinkSync(at); else fs.rmSync(at, { recursive: true, force: true }); }
    return ours;
}
function make({ projectRoot, kind, p, at, holder, platform, symlink, agentJunction, log })
{
    fs.mkdirSync(path.dirname(at), { recursive: true });
    const copy = () => { copyItem(holder, at); log(`agent copy: .claude/${p} - a link cannot be made here`); return { path: p, kind: 'copy', hash: hashItem(at) }; };
    if (kind === 'agents' && platform === 'win32' && !agentJunction) return copy();
    const junction = platform === 'win32';
    try { symlink(junction ? holder : path.relative(real(path.dirname(at)), real(holder)), at, junction ? 'junction' : 'dir'); }
    catch (err) { if (kind === 'agents') return copy(); log(`  !! link not made: .claude/${p} - ${err.code || err.message}`); return null; }
    log(`link: .claude/${p} -> ${path.relative(projectRoot, holder).split(path.sep).join('/')}`);
    return { path: p, kind: junction ? 'junction' : 'symlink', hash: '' };
}
// Makes, keeps, re-points and removes the links of `want` ([{ kind, name }]) against the record `prior`; returns the new
// record. A real item or an unlisted link at a path is the user's; a kind git sees is named and left (ruling 11).
function syncLinks({ projectRoot, members = [], want = [], prior = [], keep = false, rt, platform = process.platform, symlink = fs.symlinkSync, agentJunction = AGENT_JUNCTION_ON_WIN32, log = () => {}, said = new Set(), report = NO_REPORT, pruneDangling = false })
{
    const out = [];
    const listed = new Map(prior.map((e) => [e.path, e]));
    for (const kind of KINDS)
    {
        const mine = prior.filter((e) => e.path.startsWith(`${kind}/`));
        if (pruneDangling) pruneDanglingLinks({ projectRoot, kind, listed: listed, log, report });
        const home = homeOf(projectRoot, kind, { rt });
        if (!home.store)
        {
            if (want.some((w) => w.kind === kind)) log(`  ${kind} stay as copies in .claude/${kind}: ${home.state === 'unknown' ? 'git could not be run' : lstat(path.join(projectRoot, '.claude'))?.isSymbolicLink() ? `.claude is a link into a folder whose git sees ${kind} - an ignore line for it there lets the store be used` : `git does not ignore that folder here - the store needs the local scope, or an ignore line for it and 'git rm -r --cached .claude/${kind}'`}`);
            // visible (a scope move): each listed link becomes a real copy of its target - moved out of this project's store, else copied - and no entry stays; git not run keeps them
            for (const e of mine) { const at = path.join(projectRoot, '.claude', e.path), t = real(at); if (home.state !== 'visible') out.push(e); else if (e.kind !== 'copy' && drop(at, e) && t) { try { if (!t.startsWith(`${real(storeOf(projectRoot, kind))}${path.sep}`)) throw new Error('not ours'); fs.renameSync(t, at); } catch { fs.cpSync(t, at, { recursive: true }); } log(`link replaced by a copy: .claude/${e.path}`); } }
            continue;
        }
        const dirs = dirsOf(projectRoot, members, kind, rt);
        const seen = new Set();
        for (const { name } of want.filter((w) => w.kind === kind && validItemName(w.name)))
        {
            const p = `${kind}/${fileOf(kind, name)}`;
            const at = path.join(projectRoot, '.claude', p);
            const [was, st] = [listed.get(p), lstat(at)];
            // keep (the workspace switched off): a listed link that still resolves, or copy at its hash, stays - its chain unread this run
            const holder = findHolder(dirs, kind, name) || (keep && was && real(at)) || null;
            const link = Boolean(st) && st.isSymbolicLink() && Boolean(was) && was.kind !== 'copy';
            const copy = Boolean(st) && !st.isSymbolicLink() && Boolean(was) && was.kind === 'copy';
            seen.add(p);
            // a flat agent file of an older install beside the folder: the user's (the stack's own moved, migrateFlatAgents) - kept, and nothing linked over it
            if (kind === 'agents' && !st && lstat(`${at}.md`)?.isFile()) { tell(log, said, kept(`${p}.md`)); keepPath(report, p); continue; }
            if (!holder) { const live = link && fs.existsSync(at); if (was && drop(at, was)) { report.remove(was.kind === 'copy' ? kind.slice(0, -1) : 'link', was.kind === 'copy' ? fileOf(kind, name) : p); log(`${was.kind === 'copy' ? 'copy' : 'link'} removed: .claude/${p} - ${live ? 'nothing this project links from holds it now' : 'its target is gone'}`); } }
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
            else if (copy) { const h = hashItem(holder); if (h !== was.hash) copyItem(holder, at); out.push({ path: p, kind: 'copy', hash: h }); }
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
const inherited = (projectRoot, record) => record.filter((e) => { const own = real(storeOf(projectRoot, e.path.split('/')[0])) || storeOf(real(projectRoot) || projectRoot, e.path.split('/')[0]), at = path.join(projectRoot, '.claude', e.path); if (!lstat(at)) return false; if (e.kind === 'copy') return !fs.existsSync(path.join(own, e.path.split('/')[1])); return !(real(at) || path.resolve(real(path.dirname(at)) || '', (() => { try { return fs.readlinkSync(at); } catch { return ''; } })())).startsWith(own + path.sep); });
const removeLinks = ({ projectRoot, record = [], log = () => {} }) => record.forEach((e) => { const at = path.join(projectRoot, '.claude', e.path); if (!drop(at, e) && e.kind === 'copy' && lstat(at)) log(kept(e.path)); });
// Each entry's state: ok, dangling, missing, edited (a copy changed here) or stale (a copy at its recorded text while the
// store's file moved on).
function checkLinks({ projectRoot, record = [], members = [], rt })
{
    return record.map((e) =>
    {
        const [kind, file] = e.path.split('/');
        const at = path.join(projectRoot, '.claude', e.path);
        const st = lstat(at);
        if (!st || (e.kind !== 'copy' && !st.isSymbolicLink())) return { path: e.path, state: 'missing' };
        if (e.kind !== 'copy') return { path: e.path, state: fs.existsSync(at) ? 'ok' : 'dangling' };
        if (hashItem(at) !== e.hash) return { path: e.path, state: 'edited' };
        const holder = findHolder(dirsOf(projectRoot, members, kind, rt), kind, file.replace(/\.md$/, ''));
        return { path: e.path, state: holder && hashItem(holder) !== e.hash ? 'stale' : 'ok' };
    });
}
// An older install held an agent as a flat `<name>.md` (in the store or in `.claude/agents`). One at a hash the stamp or the
// ledger recorded for it (`hashes`: name -> hashes) goes into the kind's home as `<name>/<name>.md` (a folder holds the same
// bytes under the same hash) and is logged; so does one of a name nothing recorded that `isStacks(name, file)` vouches for
// (the caller's test: the stack's own text, or a stamp that never recorded picks). Any other is the user's and stays - the
// store's is named here, the `.claude` one by syncLinks. `names` are the seats looked at, besides the recorded ones.
function migrateFlatAgents({ projectRoot, home, hashes = {}, names = [], isStacks = () => false, log = () => {}, said = new Set(), report = NO_REPORT })
{
    const target = (name) => path.join(home.dir, name);
    for (const name of [...new Set([...Object.keys(hashes), ...names])].filter((n) => validItemName(n)))
    {
        let moved = false;
        for (const [flat, base] of [[path.join(storeOf(projectRoot, 'agents'), `${name}.md`), '.alfred/stack/agents'], [path.join(projectRoot, '.claude', 'agents', `${name}.md`), null]])
        {
            const st = lstat(flat);
            if (!st || !st.isFile()) continue;
            if (!(hashes[name] || []).includes(hashItem(flat)) && (Object.hasOwn(hashes, name) || !isStacks(name, flat)))
            {
                // The store's flat file is named here; the `.claude` one by the prune or syncLinks - unless the home is the store, where neither looks at it.
                if (base) tell(log, said, kept(`${name}.md`, `.alfred/stack/agents`));
                else if (home.store) tell(log, said, kept(`agents/${name}.md`));
                report.keep('agent', name);
                continue;
            }
            if (lstat(target(name))) fs.unlinkSync(flat);
            else { fs.mkdirSync(target(name), { recursive: true }); fs.renameSync(flat, path.join(target(name), `${name}.md`)); }
            moved = true;
        }
        if (moved) { report.update('agent', name); log(`agent moved to a folder: ${name}`); }
    }
}
module.exports = { KINDS, AGENT_JUNCTION_ON_WIN32, pointsIntoStore, isDanglingStackLink, kept, tell, migrateFlatAgents, agentDir, agentAt, agentFile, fileOf, storeOf, gitState, homeOf, holderOf, moveIn, syncLinks, inherited, removeLinks, checkLinks };
