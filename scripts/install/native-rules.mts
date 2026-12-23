// Layered native rules: each picked rule is written to `.claude/rules/<name>.md` with a marker line, so Claude Code loads
// it itself. The store (`.alfred/stack/rules`) stays the source. A file without the marker is the user's and is never
// touched; a marked one is the stack's, rewritten when the store text moves and removed when the rule is no longer picked.
import fs from 'node:fs';
import path from 'node:path';
import * as links from './links.mts';
import { MARKER, CHILD_WINS_LINE, RULES_DIR_PARTS, AWARENESS_FILE, RULE_PICK, LOG, REMOVED_WHY, ruleRel } from './native-rules-constants.mts';
import { bodyStart, eolOf, hasMarker } from '../../stack/hooks/rules-session-read.mts';

export type Stats = import('node:fs').Stats;
export type Log = (line: string) => void;
type NativeWrite = { written: string[], updated: string[], kept: string[], skipped: string[], stale: string[] };
type RuleLibrary = { rules?: Record<string, unknown> } | null | undefined;

const rulesDirOf = (projectRoot: string) => path.join(projectRoot, ...RULES_DIR_PARTS);
const lstatOf = (file: string): Stats | null => fs.lstatSync(file, { throwIfNoEntry: false }) || null;
const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// `line` as the first line after the frontmatter, in the text's own line ending; the text as it is when it is there already.
function withLineAfterFrontmatter(text: string, line: string): string
{
    const eol = eolOf(text);
    const start = bodyStart(text);
    if (start === -1) return `${text}${eol}${line}${eol}`;
    if (text.startsWith(`${line}${eol}`, start) || text.slice(start) === line) return text;
    return `${text.slice(0, start)}${line}${eol}${text.slice(start)}`;
}

export const withMarker = (text: string) => withLineAfterFrontmatter(text, MARKER);

// The rule names an ordinary pick list holds: `rule/<name>` (the card's spelling) and `rule <name>` (stamp.js readOwnPicks).
const ruleNamesOf = (picks: string[] | null | undefined) => (picks || []).map((p) => RULE_PICK.exec(p)).filter(Boolean).map((m) => ((m as RegExpExecArray)[1] as string));

// The rules this project writes natively: a root or standalone project takes every library rule except one only a member
// picked; a child takes its own rule picks that no chain root above holds natively.
// `child` defaults to a non-empty `chainRoots`; a joined child whose chain is unreadable passes it true.
export function nativeNames({ projectRoot, library, ownPicks = [], memberPicks = [], chainRoots = [], child = chainRoots.length > 0 }: { projectRoot: string, library?: RuleLibrary, ownPicks?: string[], memberPicks?: string[], chainRoots?: string[], child?: boolean }): string[]
{
    const own = ruleNamesOf(ownPicks);
    if (child)
        return [...new Set(own)].filter((name) => !chainRoots.some((root) => lstatOf(path.join(rulesDirOf(root), `${name}.md`))));
    const memberOnly = new Set(ruleNamesOf(memberPicks).filter((name) => !own.includes(name)));
    return Object.keys((library && library.rules) || {}).filter((name) => !memberOnly.has(name));
}

// Writes `.claude/rules/<name>.md` = withMarker(store text), only when the bytes differ. A target without the marker, or a
// link, is the user's: kept and named. A name with no store text is skipped. One `writable` refuses is left as it is: in `skipped`
// where there is no file, in `stale` where a copy differs from the store text.
export function writeNative({ projectRoot, names, sourceOf, writable = () => true, log = () => {} }: { projectRoot: string, names: string[], sourceOf: (name: string) => string | null, writable?: ((rel: string) => boolean) | undefined, log?: Log }): NativeWrite
{
    const out: NativeWrite = { written: [], updated: [], kept: [], skipped: [], stale: [] };
    for (const name of names)
    {
        const source = sourceOf(name);
        const stackText = source ? readText(source) : null;
        if (stackText === null) continue;
        const target = path.join(rulesDirOf(projectRoot), `${name}.md`);
        const want = withMarker(stackText);
        const at = lstatOf(target);
        if (at && (at.isSymbolicLink() || !at.isFile() || !hasMarker(readText(target))))
        {
            out.kept.push(name);
            log(LOG.keptUnmarked(name));
            continue;
        }
        if (at && readText(target) === want) continue;
        if (!writable(ruleRel(name))) { (at ? out.stale : out.skipped).push(name); continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, want);
        (at ? out.updated : out.written).push(name);
    }
    return out;
}

// Removes each marked `.claude/rules/*.md` not in `keep`. In a child also each `<childName>.<rule>.md` of a shipped rule that
// carries the marker or holds the stack's own text; one at any other text is the user's: kept and named. `markedWhy` is the
// reason the log gives for a marked file (a rule no longer picked, or Claude Code no longer served). A marked one `tracked` names
// is the team's: named, and in no list, since it is not the user's. `childTracked` asks the same of a child copy at the stack's text.
// `keepAll` removes nothing.
export function pruneNative({ projectRoot, keep, childName, shipped, sourceOf, generated = [], own = [], markedWhy = REMOVED_WHY.unpicked, tracked = () => false, childTracked = () => false, keepAll = false, log = () => {} }: { projectRoot: string, keep: string[], childName?: string | null | undefined, shipped: string[], sourceOf: (name: string) => string | null, generated?: string[], own?: string[], markedWhy?: string, tracked?: ((rel: string) => boolean) | undefined, childTracked?: ((rel: string) => boolean) | undefined, keepAll?: boolean | undefined, log?: Log }): { removed: string[], kept: string[] }
{
    // `own` (filled for the caller): an unmarked file that is no child copy and no generated rule - the user's, left alone and only counted.
    const out: { removed: string[], kept: string[] } = { removed: [], kept: [] };
    const dir = rulesDirOf(projectRoot);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return out; }
    const stackTextOf = (rule: string) => { const source = sourceOf(rule); return source ? readText(source) : null; };
    const remove = (file: string, name: string, why: string) => { fs.unlinkSync(path.join(dir, file)); out.removed.push(name); log(LOG.removed(name, why)); };
    for (const file of files)
    {
        const name = file.slice(0, -3);
        const at = lstatOf(path.join(dir, file));
        if (!at || !at.isFile()) continue;
        const text = readText(path.join(dir, file));
        const childRule = childName && shipped.find((rule) => name === `${childName}.${rule}`);
        if (hasMarker(text))
        {
            if (keep.includes(name) || keepAll) continue;
            if (!tracked(ruleRel(name))) remove(file, name, markedWhy);
            else log(LOG.keptTracked(name));
            continue;
        }
        if (!childRule) { if (!generated.includes(name)) own.push(name); continue; }
        const stackText = stackTextOf(childRule);
        if (stackText !== null && text === stackText)
        {
            if (keepAll) continue;
            if (!childTracked(ruleRel(name))) remove(file, name, REMOVED_WHY.childCopy);
            else log(LOG.keptTracked(name));
        }
        else { out.kept.push(name); log(LOG.keptChildCopy(name)); }
    }
    return out;
}

// Uninstall: every marked file in `.claude/rules` goes (it is the stack's text); an unmarked one is the user's and stays.
export function removeNative({ projectRoot, log = () => {} }: { projectRoot: string, log?: Log }): string[]
{
    const removed: string[] = [];
    const dir = rulesDirOf(projectRoot);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return removed; }
    for (const file of files)
    {
        const at = lstatOf(path.join(dir, file));
        if (!at || !at.isFile() || !hasMarker(readText(path.join(dir, file)))) continue;
        fs.unlinkSync(path.join(dir, file));
        removed.push(file.slice(0, -3));
        log(`  rule removed: ${file.slice(0, -3)} (native)`);
    }
    return removed;
}

// A root whose record lists a child: its awareness rule carries the child-wins line after the frontmatter; with no child
// the line goes. True when the file changed. The capture's writer (awareness-state.js) writes the same bytes.
export function ensureChildWins({ projectRoot, hasChildren }: { projectRoot: string, hasChildren: boolean }): boolean
{
    const file = path.join(rulesDirOf(projectRoot), AWARENESS_FILE);
    const text = readText(file);
    if (text === null || !(lstatOf(file) as Stats).isFile()) return false;
    let next = text;
    if (hasChildren) next = withLineAfterFrontmatter(text, CHILD_WINS_LINE);
    else
    {
        const eol = eolOf(text);
        const start = bodyStart(text);
        if (start >= 0 && text.startsWith(`${CHILD_WINS_LINE}${eol}`, start)) next = `${text.slice(0, start)}${text.slice(start + CHILD_WINS_LINE.length + eol.length)}`;
    }
    if (next === text) return false;
    fs.writeFileSync(file, next);
    return true;
}

// Claude Code is not served: nothing is written, and each marked file goes by its marker, unless `tracked` names it. An unmarked file is
// the user's and stays.
function pruneUnserved({ projectRoot, rulesDir, child, shippedRules, generated, tracked, childTracked, keepAll, log }: { projectRoot: string, rulesDir: string, child: { holders: string[] } | null, shippedRules: string[], generated: string[], tracked: ((rel: string) => boolean) | undefined, childTracked: ((rel: string) => boolean) | undefined, keepAll: boolean, log: Log })
{
    const stores = [rulesDir, ...(child ? child.holders : []).map((root) => links.storeOf(root, 'rules'))];
    const sourceOf = (name: string) => stores.map((dir) => path.join(dir, `${name}.md`)).find((file) => fs.existsSync(file)) || null;
    const own: string[] = [];
    const pruned = pruneNative({ projectRoot, keep: [], childName: child ? path.basename(projectRoot) : null, shipped: shippedRules, sourceOf, generated, own, markedWhy: REMOVED_WHY.notServed, tracked, childTracked, keepAll, log });
    return { written: [], updated: [], skipped: [] as string[], stale: [] as string[], kept: [...pruned.kept, ...own], removed: pruned.removed, names: [] as string[] };
}

// One run's pass over a project: the child-wins line, then the native files of the rules this project picks, then the prune.
// `child` is null for a root or standalone project, else { holders: the chain roots, parentLines: the lines it inherits }.
export function syncNative({ projectRoot, rulesDir, child, listedRules, heldRules, library, shippedRules, hasChildren, generated = [], serve = true, tracked, writable, childTracked, keepAll = false, log = () => {} }: { projectRoot: string, rulesDir: string, child: { holders: string[], parentLines: string[] } | null, listedRules: string[], heldRules: string[], library: RuleLibrary, shippedRules: string[], hasChildren: boolean, generated?: string[], serve?: boolean, tracked?: ((rel: string) => boolean) | undefined, writable?: ((rel: string) => boolean) | undefined, childTracked?: ((rel: string) => boolean) | undefined, keepAll?: boolean, log?: Log })
{
    ensureChildWins({ projectRoot, hasChildren });
    if (!serve) return pruneUnserved({ projectRoot, rulesDir, child, shippedRules, generated, tracked, childTracked, keepAll, log });
    if (rulesDir !== links.storeOf(projectRoot, 'rules')) return { written: [], updated: [], skipped: [], stale: [], kept: [], removed: [], names: [] };   // the store was not made: rules stay in .claude
    const chainRoots = child ? child.holders : [];
    const inherited = new Set(child ? child.parentLines.filter((l) => l.startsWith('rule ')).map((l) => l.slice(5)) : []);
    const stores = [rulesDir, ...chainRoots.map((root) => links.storeOf(root, 'rules'))];
    const sourceOf = (name: string) => stores.map((dir) => path.join(dir, `${name}.md`)).find((file) => fs.existsSync(file)) || null;
    // A rule the parent lists and holds no file of yet (a root repaired after this child's run): the copy here stays until it does.
    const waiting = child ? listedRules.filter((name) =>
    {
        const mine = path.join(rulesDirOf(projectRoot), `${name}.md`);
        return inherited.has(name) && !chainRoots.some((root) => lstatOf(path.join(rulesDirOf(root), `${name}.md`))) && Boolean(lstatOf(mine)?.isFile()) && hasMarker(readText(mine));
    }) : [];
    const names = [...waiting, ...nativeNames({ projectRoot, library, chainRoots, child: Boolean(child),
        ownPicks: listedRules.filter((name) => !inherited.has(name)).map((name) => `rule/${name}`), memberPicks: heldRules.map((name) => `rule/${name}`) })];
    const wrote = writeNative({ projectRoot, names, sourceOf, writable, log });
    const own: string[] = [];
    const pruned = pruneNative({ projectRoot, keep: names, childName: child ? path.basename(projectRoot) : null, shipped: shippedRules, sourceOf, generated, own, tracked, childTracked, keepAll, log });
    return { ...wrote, removed: pruned.removed, kept: [...wrote.kept, ...pruned.kept, ...own], names };
}

export { MARKER, CHILD_WINS_LINE, hasMarker };
