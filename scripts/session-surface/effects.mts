// The files of an install as the map reads them: the stack's own names, the settings layers, the memory files and the loader's markers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginsRoot } from '../../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { injectedRuleText } from '../always-on-surface.mts';
import { BYTE_ORDER_MARK } from '../core/text-files-constants.mts';
import { AGENTS_FILES, CLAUDE_FILES, GENERATED_RULE, IMPORT_HOPS, MAIN_ACTOR, MARKER_FILE, ROOT, SESSIONS_DIR, UNSENT_LINE } from './constants.mts';
import { importsOf } from './texts.mts';
import type { Account, Inventory, Json, JsonRead, Layer, Marker, Member, MemoryFile } from './types.mts';
import { isDirectory, namesIn } from '../core/disk-reads.mts';

/** Reads a file's text, or null where it cannot be read. */
export const readSoft = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// { value } or { error }: a malformed file is a row of its own, never a crash and never silently empty.
export function readJson(file: string): JsonRead
{
    const text = readSoft(file);
    if (text === null) return { missing: true };
    try { return { value: JSON.parse(text.replace(BYTE_ORDER_MARK, '')) }; }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}

/** Lists a folder's Markdown files by name. */
export const listMd = (dir: string): string[] => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return []; } };

// An agents folder's definitions as paths under it: a seat held as a folder `<name>/<name>.md` first, else a flat `<name>.md`.
export function listAgents(dir: string): string[]
{
    const out = new Map<string, string>();
    for (const f of listMd(dir)) out.set(f.slice(0, -3), f);
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => !n.endsWith('.md')); } catch { /* no folder */ }
    for (const n of names) if (fs.existsSync(path.join(dir, n, `${n}.md`))) out.set(n, path.join(n, `${n}.md`));
    return [...out.values()].sort();
}

// The names this repo ships, so an installed copy reads as the stack's and anything else as the project's own.
export function stackInventory(root: string = ROOT): Inventory
{
    const names = (dir: string, pick: (file: string) => string): Set<string> => { try { return new Set(fs.readdirSync(dir).map(pick).filter(Boolean)); } catch { return new Set(); } };
    const skills = names(path.join(root, 'stack', 'skills'), (f: string) => f);
    const rules = names(path.join(root, 'stack', 'rules'), (f: string) => (f.endsWith('.md') ? f.slice(0, -3) : ''));
    // A generated rule is one a capture skill writes: named as `.claude/rules/<name>.md` in a stack skill.
    const generated = new Set<string>();
    const walk = (dir: string): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith('.md'))
                for (const m of String(readSoft(p) || '').matchAll(GENERATED_RULE))
                    if (!rules.has(m[1] ?? '')) generated.add(m[1] ?? '');
        }
    };
    walk(path.join(root, 'stack', 'skills'));
    const manifest = readJson(path.join(root, 'meta', 'stack-manifest.json')).value || {};
    const plugins = (manifest.plugins || []).map((p: Json) => String((p && p.id) || p).split('@')[0]);
    return { skills, rules, generated, plugins: new Set(plugins) };
}

export function accountPaths({ configDir, env = process.env, home = os.homedir() }: { configDir?: string | undefined; env?: NodeJS.ProcessEnv; home?: string }): Account
{
    const dir = configDir || env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
    // The installer's own rule: the account file sits in CLAUDE_CONFIG_DIR when one is set, else in the home dir.
    const accountFile = configDir || env.CLAUDE_CONFIG_DIR ? path.join(dir, '.claude.json') : path.join(home, '.claude.json');
    // The registry, the marketplace list and cache/ sit in the plugins root, which CLAUDE_CODE_PLUGIN_CACHE_DIR moves.
    return { dir, accountFile, plugins: pluginsRoot(env, dir) };
}

// Every settings layer the session merges, lowest first; each one read or reported unreadable.
export function settingsLayers(projectRoot: string, account: Account): Layer[]
{
    const layers: { scope: string; file: string }[] = [
        { scope: 'user', file: path.join(account.dir, 'settings.json') },
        { scope: 'project', file: path.join(projectRoot, '.claude', 'settings.json') },
        { scope: 'local', file: path.join(projectRoot, '.claude', 'settings.local.json') },
    ];
    return layers.map((l) => ({ ...l, ...readJson(l.file) }));
}

export function memoryFiles(projectRoot: string): MemoryFile[]
{
    const chain: string[] = [];
    for (let dir = projectRoot; ; dir = path.dirname(dir))
    {
        chain.unshift(dir);
        if (path.dirname(dir) === dir) break;
    }
    const present = (names: string[]): string[] => chain.flatMap((dir) => names.map((n) => path.join(dir, n)).filter((p) => fs.existsSync(p)));
    const claude = present(CLAUDE_FILES);
    const found = claude.length ? claude : present(AGENTS_FILES);
    const out: MemoryFile[] = [];
    const seen = new Set<string>();
    const add = (abs: string, hops: number, via: string): void =>
    {
        if (seen.has(abs) || hops > IMPORT_HOPS) return;
        seen.add(abs);
        const shownAs = path.relative(projectRoot, abs) || path.basename(abs);
        const text = readSoft(abs);
        if (text === null) { out.push({ source: shownAs, chars: 0, note: `import from ${via} - missing` }); return; }
        const sent = injectedRuleText(text);
        out.push({ source: shownAs, chars: sent.length, note: via ? `imported by ${via}` : 'memory file', text: sent });
        for (const target of importsOf(text))
            add(target.startsWith('~/') ? path.join(os.homedir(), target.slice(2)) : path.resolve(path.dirname(abs), target), hops + 1, shownAs);
    };
    for (const f of found) add(f, 0, '');
    return out;
}

// The members the newest session entered (stage 5), a row per member and actor: a loader marker's first line, read from its end.
export function membersEntered(projectRoot: string, dir: string = path.join(projectRoot, SESSIONS_DIR)): Member[]
{
    const one = (file: string): Marker | null =>
    {
        const lines = String(readSoft(path.join(dir, file)) || '').split('\n');
        const words = (lines[0] ?? '').split(' ');
        const [chars, session, actor] = words.slice(-3);
        if (words[0] !== '/' || words.length < 5 || !Number.isInteger(Number(chars))) return null;
        const unsent = lines.filter((line) => line.startsWith(UNSENT_LINE)).flatMap((line) => line.slice(UNSENT_LINE.length).split(', '));
        return { member: words.slice(1, -3).join(' '), chars: Number(chars), session: session ?? '', actor: actor ?? '', unsent, at: fs.statSync(path.join(dir, file)).mtimeMs };
    };
    const marks = namesIn(dir).filter((file) => MARKER_FILE.test(file)).map(one).filter((mark) => mark !== null).sort((a, b) => b.at - a.at);
    const rows = new Map<string, Member>();
    for (const m of marks.filter((x) => x.session === marks[0]?.session))
    {
        const r: Member = rows.get(`${m.member}\0${m.actor}`) || { member: m.member, actor: m.actor, parts: 0, chars: 0, unsent: [] };
        rows.set(`${m.member}\0${m.actor}`, { ...r, parts: r.parts + 1, chars: r.chars + m.chars, unsent: [...r.unsent, ...m.unsent] });
    }
    const key = (r: Member): string => `${r.member}\0${r.actor === MAIN_ACTOR ? '' : r.actor}`;   // by member, then actor, main first
    return [...rows.values()].sort((x, y) => (key(x) < key(y) ? -1 : 1));
}
