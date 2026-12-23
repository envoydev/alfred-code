// The excludes and refresh below.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as dataRootMod from '../../stack/mcp/data-root.mts';
import * as rulesSession from '../../stack/hooks/rules-session-command.mts';
import * as workspaceFile from '../../stack/hooks/workspace-file.mts';
import * as brand from './brand.mts';
import { sleepMs, takeLock } from './file-lock.mts';
import * as runtime from './runtime.mts';
import * as stamp from './stamp-command.mts';
import type { Log, Env, Exec, Ignore, Member, LocatedOk, RefreshOptions, Ancestors } from './workspace-types.mts';
import { workspaceOn, locate, readWorkspace, sayGarbage, writeWorkspace, PLURAL_SINCE, realOf, realKey, relPosix, isDir } from './workspace-record.mts';
import { isStamped, findParent, ignoredBy, chain, uniqSorted } from './workspace-tree.mts';
import { laggingLine, RESCAN_SKIP } from './workspace-role-leave.mts';

// Call-time requires, as in workspace.mts (an import cycle).
const require = createRequire(import.meta.url);

// W3 [F12]: before a project leaves, each rule the loader sends it from a member is copied into its own store (never over
// a file there), hashed on its stamp's library-rules line and never a member-picks row. The loader is handed a stub prelude,
// so the root's variables never reach this process (Review Focus 1). Returns the names copied.
export function keepRules(child: string, { env = process.env, log = () => {} }: { env?: Env, log?: Log } = {}): string[]
{
    const real = realOf(child);
    const sent = rulesSession.rulesFor(real, env, { prelude: { checkoutsOf: () => [real], INSTALL_RECORDS: [] } });
    if (!sent.project || realKey(sent.project) !== realKey(real)) return [];
    const store = (require('./links.mts') as typeof import('./links.mts')).storeOf(real, 'rules');
    const copied = [];
    for (const rule of [...sent.always, ...sent.scoped].sort((a, b) => a.name.localeCompare(b.name)))
    {
        if (realKey(rule.root) === realKey(real) || fs.existsSync(path.join(store, `${rule.name}.md`))) continue;
        const r = addToStore({ root: real, kind: 'rules', name: rule.name, mine: true, copy: (dir) => fs.copyFileSync(rule.file, path.join(dir, `${rule.name}.md`)),
            log: (l) => { if (/!!/.test(l)) log(l.trim()); } });
        if (r === 'added') copied.push(rule.name);
    }
    if (copied.length) log(`workspace: ${copied.length} rules this project read from the workspace copied into its own store (${copied.join(', ')})`);
    return copied;
}

// ------------------------------------------------------------------ the excludes (spec 2.5)

// Every stamped folder above the project, nearest first, joined or not: Claude Code loads an ancestor's rules and
// AGENTS.md into any project below it, so each one's Alfred files are excluded wherever a project sits under it.
// W3: two own properties ride the array - `ignored`, the real path of the first folder on the way up (the project, then
// each stamped one) a workspace ignores, else null, and `cut`, the stamped folders above that one ([] when none).
export function stampedAncestors(projectRoot: string, { env = process.env, exec = runtime.execCommand, maxDepth = 8 }: { env?: Env, exec?: Exec, maxDepth?: number } = {}): Ancestors
{
    const out: Ancestors = [];
    let at = projectRoot;
    while (out.length < maxDepth)
    {
        const found = findParent(at, { env });
        if (!found) break;
        out.push(found.root);
        at = found.root;
    }
    const i = [projectRoot, ...out].findIndex((dir) => ignoredBy(dir, { env, exec })?.ignored);
    out.ignored = i < 0 ? null : realOf(([projectRoot, ...out][i] as string));
    out.cut = i < 0 ? [] : out.slice(i);
    return out;
}

// An ancestor's Alfred-managed files a child must not load a second time (absolute paths): its library rule copies,
// the generated rules, and its seeded AGENTS.md while it still hashes to the seed - an edited one is the user's
// instructions and stays. `ignore instructions <file>` adds one more of the ancestor's files.
export function ancestorExcludes(ancestorRoot: string, { childIgnores = [], nearer = [] }: { childIgnores?: Ignore[], nearer?: string[] } = {}): string[]
{
    const { GENERATED_FILES } = require('./selection.mts') as typeof import('./selection.mts');
    const seeds = require('./seeds.mts') as typeof import('./seeds.mts');
    const { hashItem } = require('./library.mts') as typeof import('./library.mts');
    const claudeDir = path.join(ancestorRoot, '.claude');
    const stampFile = path.join(claudeDir, brand.BRAND.stamp);
    const rulesDir = path.join(claudeDir, 'rules');
    const out = [];
    const library = stamp.readLibrary(stampFile);
    // A library rule only while it loads natively here and the child ignores it or a nearer member holds that name (4c).
    const dropped = (f: string): boolean => childIgnores.some((i) => i.category === 'rule' && `${i.name}.md` === f)
        || nearer.some((r) => ['.claude', '.alfred/stack'].some((d) => fs.existsSync(path.join(r, d, 'rules', f))));
    for (const f of Object.keys((library && library.rules) || {}).map((n) => `${n}.md`))
        if (fs.existsSync(path.join(rulesDir, f)) && dropped(f)) out.push(path.join(rulesDir, f));
    for (const name of GENERATED_FILES)
    {
        const file = path.join(rulesDir, `${name}.md`);
        if (fs.existsSync(file)) out.push(file);
    }
    const ledger = stamp.readLedger(stampFile);
    const held = (ledger && ledger.files && ledger.files['AGENTS.md']) || '';
    if (held)
    {
        const seed = seeds.locateSeed(ancestorRoot, stamp.readInstructionsFile(stampFile), held);
        try { if (seed && hashItem(seed) === held) out.push(seed); }
        catch { /* unreadable: no seed to exclude */ }
    }
    for (const i of childIgnores)
    {
        if (i.category !== 'instructions') continue;
        const file = path.join(ancestorRoot, ...i.name.split('/'));
        // A folder is a folder row (its trailing separator), so its glob ends in `/**` and covers every file below (3.12).
        if (fs.existsSync(file)) out.push(isDir(file) ? `${file.replace(/[\\/]+$/, '')}${path.sep}` : file);
    }
    return [...new Set(out)];
}
// D16: an ignored project shuts out the whole instruction surface of each folder of the range - the six names whether
// the file exists or not, the rules entry a folder (its trailing separator).
export const WIDE = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md', '.claude/AGENTS.md', '.claude/rules/'];
// D16's range, nearest first: from the parent of the ignored folder up to the topmost stamped ancestor, plain folders too.
export function wideRange(ancestors: Ancestors): string[]
{
    if (!ancestors.ignored || !ancestors.length) return [];
    const top = realKey((ancestors[ancestors.length - 1] as string));
    const out: string[] = [];
    for (let dir = path.dirname(ancestors.ignored); ; dir = path.dirname(dir))
    {
        out.push(dir);
        if (realKey(dir) === top || path.dirname(dir) === dir) return out;
    }
}
// F3's rows for each ancestor the project is not cut from, then D16's six names over the range.
export function chainExcludes(ancestors: Ancestors, self: string, childIgnores: Ignore[]): string[]
{
    const cut = ancestors.cut || [];
    const kept = ancestors.flatMap((root, i) => (cut.includes(root) ? [] : ancestorExcludes(root, { childIgnores, nearer: [self, ...ancestors.slice(0, i)] })));
    const wide = wideRange(ancestors).flatMap((dir) => WIDE.map((n) => path.join(dir, ...n.split('/').filter(Boolean)) + (n.endsWith('/') ? path.sep : '')));
    return wide.length ? [...new Set([...kept, ...wide])] : kept;
}

const GLOB_META = new Set(['*', '?', '[', '{', '}', '(', ')']);

// One `claudeMdExcludes` glob per path, in the form probed on macOS 2.1.310 and Windows 2.1.309
// (docs/workspace-layering-evidence.md): a metacharacter as a one-character class (`[(]`), never a `\` escape, which
// missed on brackets; and where the filesystem folds case, every cased letter as a class of both cases (`[aA]`, `[üÜ]`
// too), since Windows matched the typed spelling case-sensitively. `]`, the space and `.` need nothing.
export function excludeGlobs(paths: string[], platform: NodeJS.Platform = process.platform): string[]
{
    const folds = platform === 'win32' || platform === 'darwin';
    const out = [];
    for (const p of paths)
    {
        // A folder (a trailing separator) matches everything below it: its path plus `/**`.
        const folder = /[\\/]$/.test(p) && (platform === 'win32' || p.endsWith('/'));
        let spelled = fs.existsSync(p) ? realOf(p) : p;
        spelled = platform === 'win32' ? spelled.replace(/\\/g, '/') : spelled.split(path.sep).join('/');
        if (folder) spelled = spelled.replace(/\/+$/, '');
        let glob = '';
        for (const c of spelled)
        {
            if (GLOB_META.has(c)) { glob += `[${c}]`; continue; }
            const lo = c.toLowerCase();
            const up = c.toUpperCase();
            glob += folds && lo !== up && [...lo].length === 1 && [...up].length === 1 ? `[${lo}${up}]` : c;
        }
        out.push(folder ? `${glob}/**` : glob);
    }
    return [...new Set(out)];
}

// Workspace stage 3: the `skill` and `agent` lines each joined member below `root` picked itself (its stamp's `own-picks`),
// walked `maxDepth` folders deep - an `agent` line only from a member on the root's seats route (ruling 7). A member whose
// stamp holds no such line adds nothing and is named; a stamped folder whose chain does not end at `root` is passed over.
export function memberPicks(root: string, { seatsRoute = 'library', maxDepth = 8 }: { seatsRoute?: string | null, maxDepth?: number } = {}): { lines: string[], notes: string[] }
{
    // A `plugin` stamp (seats the core carried) reads as the `library` route it moves to on its next update.
    const routeOf = (route: string | null | undefined) => (route === 'plugin' ? 'library' : route);
    const top = realOf(root);
    const lines: Set<string> = new Set();
    const notes: string[] = [];
    const visit = (dir: string): void =>
    {
        const members = chain(dir).members;
        if (!members.length || realOf((members[members.length - 1] as Member).root) !== top) return;
        const file = path.join(dir, '.claude', brand.BRAND.stamp);
        const picks = stamp.readOwnPicks(file);
        if (!picks) { notes.push(`member ${relPosix(top, dir)} not counted: its stamp holds no own-picks line`); return; }
        for (const l of picks) if (/^(skill|rule) /.test(l) || (l.startsWith('agent ') && routeOf(stamp.readSeatsRoute(file)) === routeOf(seatsRoute))) lines.add(l);
    };
    const walk = (dir: string, depth: number): void =>
    {
        let entries: import('node:fs').Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* unreadable: nothing below */ }
        for (const d of entries.filter((e) => e.isDirectory() && !e.isSymbolicLink() && !RESCAN_SKIP.has(e.name)))
        {
            if (isStamped(path.join(dir, d.name))) visit(path.join(dir, d.name));
            if (depth + 1 < maxDepth) walk(path.join(dir, d.name), depth + 1);
        }
    };
    walk(top, 0);
    return { lines: [...lines].sort(), notes };
}

// Workspace stage 3: a joined child's own pick, put into its top's store under the top's lock (`copy(dir)` writes it) and
// recorded on the top's stamp - its library hash (the copy route: its managed-files row) and, unless the top picked it
// itself, its member-picks entry. 'added' | 'present' | 'locked' | 'not-held' (the top's kind is not linkable).
export function addToStore({ root, kind, name, copy, route = 'plugin', from = root, mine = false, log = () => {} }: { root: string, kind: string, name: string, copy: (dir: string) => void, route?: string, from?: string, mine?: boolean, log?: Log }): 'added' | 'present' | 'locked' | 'not-held'
{
    const links = require('./links.mts') as typeof import('./links.mts');
    const home = kind === 'rules' ? { store: true, dir: links.storeOf(root, 'rules') } : links.homeOf(root, kind);   // a rule is never linked (4c)
    if (!home.store) return 'not-held';
    const [rel, item, at] = [relPosix(from, root) || '.', path.join(home.dir, links.fileOf(kind, name)), (locate(root) as LocatedOk)];
    let held = false;
    try { fs.mkdirSync(at.dir, { recursive: true }); held = takeLock(at.lock, { now: Date.now, sleep: sleepMs, retryMs: 500, staleMs: 30000 }); }
    catch { held = false; }
    if (!held) { log(`  !! store: ${rel} is locked - ${kind}/${name} is added at the next run`); return 'locked'; }
    try
    {
        const present = fs.existsSync(item);
        if (!present) { fs.mkdirSync(home.dir, { recursive: true }); copy(home.dir); log(`store: ${kind}/${name} added to ${rel}/.alfred/stack`); }
        const file = path.join(root, '.claude', brand.BRAND.stamp);
        const hash = (require('./library.mts') as typeof import('./library.mts')).hashItem(item);
        const line = `${kind.slice(0, -1)} ${name}`;
        // A rule the root recorded before any member asked for it is the root's own: its stamp records no rule pick anywhere
        // else, and marked as a member's it is pruned at the root's next run. Asked before this run records it.
        const rooted = kind === 'rules' && Object.hasOwn(((stamp.readLibrary(file) || {}) as { rules?: Record<string, string> }).rules || {}, name)
            && !(stamp.readMemberPicks(file) || []).includes(line);
        const pairs = (map: Record<string, string | null | undefined>) => Object.entries(map).map(([n, h]) => `${n}=${h}`).join(',');
        if (route === 'plugin' || kind === 'rules') stamp.markLine(file, `library-${kind}`, pairs({ ...(stamp.readLibrary(file) as Record<string, Record<string, string>> | null)?.[kind], [name]: hash }));
        else stamp.markLine(file, 'managed-files', pairs({ ...((stamp.readLedger(file) || {}).files || {}), [`${kind}/${kind === 'agents' ? `${name}.md` : links.fileOf(kind, name)}`]: hash }));
        const own = (((stamp.readPicked(file) || {}) as Record<string, string[] | undefined>)[kind] || []).some((e) => e.split('@')[0] === name);
        if (!own && !mine && !rooted) stamp.markLine(file, 'member-picks', [...new Set([...(stamp.readMemberPicks(file) || []), line])].map((l) => l.replace(' ', '/')).sort().join(','));
        return present ? 'present' : 'added';
    }
    finally { try { fs.unlinkSync(at.lock); } catch { /* already gone */ } }
}

// ------------------------------------------------------------------ refresh below (2026-11-10)

// Workspace stage 3: a moved member below `top` re-links what it links plus the top's own items of each linked kind, less
// what it or a member between ignores, under its own lock. A child with no `links:` line is not moved yet: its update does it.
function relink(child: string, top: string, rel: string, ignores: Ignore[], log: Log, { aside = false }: { aside?: boolean } = {}): void
{
    const links = require('./links.mts') as typeof import('./links.mts');
    const file = path.join(child, '.claude', brand.BRAND.stamp);
    const prior = stamp.readLinks(file);
    const { members } = chain(child);
    if (!/^links:/m.test(readOr(file)) || !members.length || realOf((members[members.length - 1] as Member).root) !== top) return;
    const topFile = path.join(top, '.claude', brand.BRAND.stamp);
    const held = new Set(stamp.readMemberPicks(topFile) || []);
    const off = new Set([...ignores, ...members.slice(0, -1).flatMap((m) => m.view.ignores || [])].map((i) => `${i.category} ${i.name}`));
    const lib = ((stamp.readLibrary(topFile) || {}) as Record<string, Record<string, string> | undefined>);
    const rows = Object.keys((stamp.readLedger(topFile) || {}).files || {}).map((r) => r.split('/'));
    const want = [...prior.map((e) => ({ kind: (e.path.split('/')[0] as string), name: (e.path.split('/')[1] as string).replace(/\.md$/, '') }))];
    // A set-aside child gains no link: its want is its prior links, re-pointed or removed by the sync below.
    for (const kind of aside ? [] : links.KINDS.filter((k) => links.homeOf(child, k).store))
        for (const name of [...Object.keys(lib[kind] || {}), ...rows.filter((r) => r[0] === kind).map((r) => (r[1] as string).replace(/\.md$/, ''))])
            if (!held.has(`${kind.slice(0, -1)} ${name}`) && !off.has(`${kind.slice(0, -1)} ${name}`)) want.push({ kind, name });
    const at = (locate(child) as LocatedOk);
    let got = false;
    try { got = takeLock(at.lock, { now: Date.now, sleep: sleepMs, retryMs: 500, staleMs: 30000 }); }
    catch { got = false; }
    if (!got) { log(`  !! workspace: ${rel} is locked - its links refresh on its next run`); return; }
    const once = [...new Map(want.map((w) => [`${w.kind}/${w.name}`, w])).values()];
    try { stamp.markLine(file, 'links', stamp.linksValue(links.syncLinks({ projectRoot: child, members, want: once, prior, log: (l) => log(`  ${rel}: ${l.trim()}`) })) || null); }
    finally { try { fs.unlinkSync(at.lock); } catch { /* already gone */ } }
}

// The user's report: a child session loaded the root's rules twice. A project's own run writes `claudeMdExcludes` for
// every stamped folder above it (workspaceStep), so the duplicates came from a child installed before its root, or a rule
// the root added later - until that child's own next run. This brings that write forward from the root's install or
// update: every stamped project below (depth `maxDepth`, RESCAN_SKIP, no link followed, a stamped folder walked into)
// whose own switch is on gets the excludes its own run would write, synced against ITS OWN ledger, under its workspace
// lock. Only that array moves, a member its ledger does not hold is the user's and stays, and every other ledger row is
// re-rendered byte for byte. A failed stamp write puts the settings file back (or removes it, when this made it), so no
// row is ever on disk without its ledger row. Returns { refreshed, current, skipped } as relative posix paths.
export function refreshBelow({ projectRoot, env = process.env, log = () => {}, warnUnignored = () => {}, maxDepth = 5, retryMs = 500, release = '', compare, aside = new Set() }: RefreshOptions = ({} as RefreshOptions)): { refreshed: string[], current: string[], skipped: string[] }
{
    const { syncMembers, MEMBER_PATH } = require('./settings.mts') as typeof import('./settings.mts');
    const top = realOf(projectRoot);
    const ownData = dataRootMod.dataRootOf({ projectDir: top }).root.split('/')[0];
    const below: string[] = [];
    const walk = (dir: string, depth: number): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const d of entries)
        {
            if (!d.isDirectory() || d.isSymbolicLink() || RESCAN_SKIP.has(d.name) || (dir === top && d.name === ownData)) continue;
            const child = path.join(dir, d.name);
            if (isStamped(child)) below.push(child);
            if (depth + 1 < maxDepth) walk(child, depth + 1);
        }
    };
    walk(top, 0);
    // An update (`release`) writes this project's ignore keys plural once - held while a project below runs a release that reads none.
    // With no `compare` a project below cannot be judged, so the rewrite holds, as `olderProjectLines` answers (B36-D5-1).
    const cmp = compare;
    const own = release && cmp ? readWorkspace(top) : null;
    const due = Boolean(own && own.singular && own.view.ignores.some((i) => (workspaceFile.PLURAL as Record<string, string | null | undefined>)[i.category]));
    const older = due && cmp && below.sort().map((dir): [string, string] => [dir, stamp.readVersion(path.join(dir, '.claude', brand.BRAND.stamp))]).find(([, v]) => v && cmp(v, cmp(PLURAL_SINCE, release) > 0 ? release : PLURAL_SINCE) < 0);
    if (older) log(`  workspace.json keeps its singular keys: ${relPosix(top, older[0])} is at ${older[1]}`);
    else if (due) writeWorkspace(top, (record) => record, { runRoot: top, plural: true, log });
    // A set-aside child (the caller's rels) only has its links re-pointed or removed.
    const asideFolded = new Set([...aside].map((rel) => workspaceFile.low(rel)));
    const out: { refreshed: string[], current: string[], skipped: string[] } = { refreshed: [], current: [], skipped: [] };
    // A child's switch and its ancestors are read with the account alone: this run's launch values are not the child's.
    // A launch `0` still freezes the child's switch, as it would its own run.
    const childEnv = { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, ...(env.ALFRED_CODE_WORKSPACE !== undefined ? { ALFRED_CODE_WORKSPACE: env.ALFRED_CODE_WORKSPACE } : {}) };
    const isExclude = (row: string): boolean => { const m = MEMBER_PATH.exec(row); return m !== null && m[1] === 'claudeMdExcludes'; };
    for (const child of below.sort())
    {
        const rel = relPosix(top, child);
        const skip = (why: string) => { out.skipped.push(rel); if (why) log(`  !! workspace: ${rel} ${why}`); };
        let on = false;
        try { on = workspaceOn({ env: childEnv, projectRoot: child }); }
        catch { on = false; }
        if (!on) { skip(''); continue; }
        const ownRead = readWorkspace(child);
        if (ownRead.state === 'garbage') { out.skipped.push(rel); sayGarbage(ownRead.file, top, (l) => log(`  ${l}`)); continue; }
        relink(child, top, rel, ownRead.view.ignores || [], log, { aside: asideFolded.has(workspaceFile.low(rel)) });
        const claudeDir = path.join(child, '.claude');
        const file = path.join(claudeDir, 'settings.local.json');
        const stampFile = path.join(claudeDir, brand.BRAND.stamp);
        const ledger = stamp.readLedger(stampFile);
        if (!ledger) { skip('- its stamp holds no ledger to record the rows in; its excludes refresh on its next run'); continue; }
        const settingsMap = ledger.settings || {};
        const prior = settingsMap['settings.local.json'] || {};
        let want;
        try
        {
            const ignores = ownRead.view.ignores || [];
            const ancestors = stampedAncestors(child, { env: childEnv });
            want = uniqSorted(excludeGlobs(chainExcludes(ancestors, child, ignores), process.platform));
        }
        catch (e) { skip(`- its excludes could not be worked out (${(e as Error).message}); left as it is`); continue; }
        if (!want.length && !Object.keys(prior).some(isExclude)) { out.current.push(rel); log(`workspace: ${rel} - excludes current`); continue; }
        const at = locate(child);
        if (!at.file) { skip(`- its data root is refused (${at.why}); left as it is`); continue; }
        let held = false;
        try
        {
            fs.mkdirSync(at.dir, { recursive: true });
            held = takeLock(at.lock, { now: Date.now, sleep: sleepMs, retryMs, staleMs: 30000 });
        }
        catch { held = false; }
        if (!held) { skip('is locked - its excludes refresh on its next run'); continue; }
        try
        {
            let before = null;
            try { before = fs.readFileSync(file); }
            catch (e) { if (!e || (e as NodeJS.ErrnoException).code !== 'ENOENT') { skip(`- its settings.local.json cannot be read (${e && (e as NodeJS.ErrnoException).code}); left as it is`); continue; } }
            const notes: string[] = [];
            const r = syncMembers({ file, arrayPath: 'claudeMdExcludes', want, prior, log: () => {}, note: (m) => notes.push(m) });
            if (r.refused) { skip(`- ${notes[0] || 'its settings.local.json cannot be read'}`); continue; }
            const mine = Object.fromEntries(Object.entries(prior).filter(([row]) => isExclude(row)));
            const same = Object.keys(mine).length === Object.keys(r.rows).length && Object.entries(r.rows).every(([row, h]) => mine[row] === h);
            if (!r.changed && same) { out.current.push(rel); log(`workspace: ${rel} - excludes current`); continue; }
            const local = { ...Object.fromEntries(Object.entries(prior).filter(([row]) => !isExclude(row))), ...r.rows };
            const next: Record<string, Record<string, string>> = { ...settingsMap, 'settings.local.json': local };
            if (!Object.keys(local).length) delete next['settings.local.json'];
            try { stamp.markLine(stampFile, 'managed-settings', stamp.settingsLine(next)); }
            catch (e)
            {
                try { if (before === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, before); }
                catch { /* named below either way */ }
                skip(`- its stamp could not be written (${e && (e as NodeJS.ErrnoException).code}); its settings.local.json is as it was`);
                continue;
            }
            if (r.created) warnUnignored(child, file);
            out.refreshed.push(rel);
            log(`workspace: ${rel} - excludes refreshed (${Object.keys(r.rows).length} rules)`);
        }
        finally { try { fs.unlinkSync(at.lock); } catch { /* already gone */ } }
    }
    // D7: read-only, once per child this run did not skip (a skipped child's own run decides its files); a failed read is named, never a stop.
    for (const rel of [...out.refreshed, ...out.current].sort())
    {
        try { const lag = laggingLine(path.join(top, ...rel.split('/')), rel, childEnv); if (lag) log(lag); }
        catch (e) { log(`  !! workspace: ${rel} - its versioning could not be read (${(e as Error).message}); no lag line`); }
    }
    return out;
}
export const readOr = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
