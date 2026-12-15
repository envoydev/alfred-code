// THE RETIRED MCP SERVERS, the shapes and the account file - what a registration of a shipped template looks like, the exact-shape match that
// vouches for a stack registration, and the account file's backups and loss check. The lowest part: mcp.mts imports from it.

import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
// How each server shipped: the copy route's argument templates, the anchor code and the hosted documentation remote.
import SHIPPED from '../../stack/mcp/shipped-mcps.json' with { type: 'json' };
import { engineOfServer } from '../../stack/mcp/data-root.mts';

export type McpEntry = { url?: unknown, type?: unknown, command?: unknown, args?: unknown, env?: unknown, headers?: unknown };
type Remote = { url?: string | undefined, header?: string | undefined };
type HttpShape = { name?: string | undefined, kind: 'http', url: string, header: string };
type StdioShape = { name?: string | undefined, kind: 'stdio', words: string[] };
type HttpWant = { type: string, url: string, headers?: Record<string, string> };
type StdioWant = { type: string, command: string, args: string[], env: Record<string, string> };
type Matcher = { optional: boolean, re: RegExp };

type BackupRow = { file: string, ms: number };

// An engine's server under its name or its 2.0.0 one (`<engine>-control`, `browser-<engine>`) as its engine - the two a
// stack registration's shape is read for; undefined for any other name.
const anyEngineOf = (name: unknown): string | undefined => engineOfServer(name) || (/^browser-(chrome|msedge|firefox|webkit)$/.exec(String(name)) || [])[1];

// The shipped templates' words, split FIRST and then resolved inside each word - so a resolved path with a space stays one
// argument. No globbing, ever.
export function mcpArgv(args: unknown, tokens: Record<string, string | null | undefined> = {}): string[]
{
    return String(args).split(/\s+/).filter(Boolean)
        .map((word) => ([word, Object.entries(tokens)
            .reduce((w, [key, value]) => w.split(`@${key}@`).join(value ?? ''), word)] as [string, string]))
        // A word that is ONE placeholder and resolves to nothing is no argument (an optional flag pair);
        // a placeholder inside a word (`-e KEY=@VALUE@`) keeps its word, empty value and all.
        .filter(([word, out]) => out !== '' || !/^@[A-Z0-9_]+@$/.test(word))
        .map(([, out]) => out);
}

// What a registration of a shipped template looks like once written, from the same words `claude mcp add` was given.
export function expectShape({ name, args, remotes = {}, tokens = {} }: { name: string, args: unknown, remotes?: Record<string, Remote | undefined>, tokens?: Record<string, string | null | undefined> }): HttpShape | StdioShape
{
    if (args === '@HTTP@')
    {
        const remote = remotes[name] || {};
        return { name, kind: 'http', url: remote.url || '', header: remote.header || '' };
    }
    return { name, kind: 'stdio', words: mcpArgv(args, tokens) };
}

export function wantFor(expect: HttpShape): HttpWant;
export function wantFor(expect: StdioShape): StdioWant;
export function wantFor(expect: HttpShape | StdioShape): HttpWant | StdioWant;
export function wantFor(expect: HttpShape | StdioShape): HttpWant | StdioWant
{
    if (expect.kind === 'http')
    {
        const want: HttpWant = { type: 'http', url: expect.url };
        if (expect.header)
        {
            const at = expect.header.indexOf(':');
            want.headers = { [expect.header.slice(0, at).trim()]: expect.header.slice(at + 1).trim() };
        }
        return want;
    }
    const words = expect.words || [];
    const env: Record<string, string> = {};
    let i = 0;
    while (i + 1 < words.length && words[i] === '-e')
    {
        const kv = words[i + 1] as string;
        const at = kv.indexOf('=');
        env[at < 0 ? kv : kv.slice(0, at)] = at < 0 ? '' : kv.slice(at + 1);
        i += 2;
    }
    if (i < words.length && words[i] === '--') i += 1;
    return { type: 'stdio', command: words[i] ?? '', args: words.slice(i + 1), env };
}

// `claude mcp get` PRINTS a stored `${VAR:-default}` as `${VAR}`, so both sides compare with the default dropped.
const shapeNorm = (s: unknown): string => String(s).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*):-[^}]*\}/g, '${$1}');

// ONE server drives ONE browser, fixed at launch (`--browser`; the server has no tool to switch it
// - measured), so the manifest's single `playwright` row expands into one entry per kept engine,
// each with its own profile folder, because a persistent profile belongs to one engine. The manifest
// spells the folder `@BROWSER_DIR@`, which becomes that engine's own token `@BROWSER_DIR_<ENGINE>@` - the
// run resolves each to where the engine's profile lives (the data root, or a 2.0.0 .playwright/<engine>
// not moved yet); a folder spelled any other way gets `/<engine>` appended, as before the data root.
export function pwArgsFor(args: unknown, engine: string): string
{
    const words = String(args).split(/\s+/).filter(Boolean);
    const own = `@BROWSER_DIR_${engine.toUpperCase()}@`;
    const out = [];
    for (let i = 0; i < words.length; i += 1)
    {
        let word = words[i] as string;
        if (word.includes('@BROWSER_DIR@')) word = word.split('@BROWSER_DIR@').join(own);
        else if (words[i - 1] === '--user-data-dir') word = `${word}/${engine}`;
        out.push(word);
        if (/^@playwright\/mcp/.test(word)) out.push('--browser', engine);
    }
    return out.join(' ');
}

// Re-verify 3 S2: the copy route's project-anchored rows start `node -e <ROOT_BOOT> -- <checkout|project> <command> ...`
// (runAtRoot, the anchor the retired memory engine shipped) - the launcher, never the server, which is the command after the anchor. The Windows
// `cmd /c` wrapper an older release wrote goes the same way.
const ANCHORS = ['checkout', 'project'];
// The server's words and, for an anchored row, the anchor code it runs (null for an unanchored one). Any code naming
// runAtRoot is an anchor for identity; vouching reads the code itself (exactStack, re-verify 4 T5).
function anchorOf(entry: McpEntry): { words: string[], code: string | null }
{
    let words = [String(entry.command ?? ''), ...(Array.isArray(entry.args) ? entry.args.map(String) : [])];
    if (/^cmd(\.exe)?$/i.test(words[0] as string) && /^\/c$/i.test(words[1] || '')) words = words.slice(2);
    const anchored = /^node(\.exe)?$/i.test(path.basename(words[0] || '')) && words[1] === '-e' && /^@ROOT_BOOT@$|runAtRoot/.test(words[2] || '')
        && words[3] === '--' && ANCHORS.includes(words[4] as string);
    return anchored ? { words: words.slice(5), code: (words[2] as string) } : { words, code: null };
}
export const serverWords = (entry: McpEntry): string[] => anchorOf(entry).words;

// F1 (review 2.1.6 B1): the claude CLI keeps an account file it cannot parse (a 0-byte one too) as
// `backups/.claude.json.corrupted.<ms>` in its config folder when it replaces it, beside its own last good copies,
// `.claude.json.backup.<ms>` (measured on 2.1.284). Every file of the `kind` under `dirs`, oldest first.
const ACCOUNT_BACKUP = { corrupted: /^\.claude\.json\.corrupted\.(\d+)$/, good: /^\.claude\.json\.backup\.(\d+)$/ };
export function accountBackups(dirs: Iterable<string>, kind: 'corrupted' | 'good' = 'corrupted'): BackupRow[]
{
    const rows: BackupRow[] = [];
    for (const dir of new Set(dirs))
    {
        let names: string[] = [];
        try { names = fs.readdirSync(dir); } catch { continue; }
        for (const name of names)
        {
            const m = ACCOUNT_BACKUP[kind].exec(name);
            if (m) rows.push({ file: path.join(dir, name), ms: Number(m[1]) });
        }
    }
    return rows.sort((a, b) => a.ms - b.ms);
}

// Whether the stack's registrations at one scope left the account file since the last run - decided from the stamp, never
// from the file's parse state at one moment, since every command makes a claude call before the installer and that call
// replaces a corrupt file (review 2.1.6 B1). The first that holds:
//  - 'unreadable': the file cannot be read now;
//  - 'replaced': a corrupted backup the CLI wrote after the stamp - to the millisecond where the stamp records it
//    (`installed-ms:`, stamp.readInstalledAt), else from the second after its whole-second `installed:` (the run's own
//    backup lands before its stamp);
//  - 'emptied': the ledger records registrations here, the file holds none of them, and the file is a rewritten one -
//    no entry for this project (`entry`: a recovered file, or a moved folder) or no firstStartTime or one after the
//    stamp (`started`: a fresh file) - so the user's own removal of every registration is never overridden (N3).
// `backup` names the newest corrupted backup from the stamp on.
export function accountLoss({ unreadable = false, backups = [], stamped = { ms: NaN, precise: false }, recorded = {}, held = {}, entry = true, started = null }: { unreadable?: boolean, backups?: BackupRow[], stamped?: { ms: number, precise: boolean }, recorded?: Record<string, unknown>, held?: Record<string, unknown>, entry?: boolean, started?: string | null }): { lost: boolean, why: string, backup: string }
{
    const at = stamped.ms;
    const floor = Number.isFinite(at) ? (stamped.precise ? at : Math.floor(at / 1000) * 1000) : NaN;
    const later = (b: BackupRow) => (stamped.precise ? b.ms > at : b.ms >= floor + 1000);
    const since = backups.filter((b) => (stamped.precise ? b.ms > at : b.ms >= floor));
    const backup = since.length ? (since[since.length - 1] as BackupRow).file : '';
    if (unreadable) return { lost: true, why: 'unreadable', backup };
    if (backups.some(later)) return { lost: true, why: 'replaced', backup };
    const names = Object.keys(recorded);
    const fresh = started === '' || (typeof started === 'string' && Date.parse(started) > at);
    if (names.length && !names.some((n) => Object.hasOwn(held, n)) && (!entry || fresh)) return { lost: true, why: 'emptied', backup };
    return { lost: false, why: '', backup };
}

// Re-verify 3 S1 / S4 / S7: a registration no ledger row vouches for is the stack's only in the release template's EXACT
// shape - the template's words one for one and its env keys exactly, free only where a token sits (a pin, the cut-off date,
// the python, a path). The package and marks alone are shared by a server the user registers under a stack name, which
// usually adds a flag or an env key. A whole-word token matches one word that is no flag, unless TOKEN_WORDS gives it its
// own shape (the cut-off pair and serena's project word may be absent); an engine's profile is its own folder. The Windows
// wrapper is no difference (serverWords), and an older release's unanchored row matches too. Re-verify 4 T5: an anchored
// row runs this release's ROOT_BOOT or one an earlier release registered (`boots`) - code of the user's own that merely
// names runAtRoot is not the stack's - and an engine's profile is the project's own: relative (inside it), or absolute under
// `projectRoot`. Another project's profile, or the user's own folder that happens to end browser/<engine>, is not.
const TOKEN_WORDS: Record<string, Matcher> = {
    UV_EXCLUDE_FLAG: { optional: true, re: /^--exclude-newer$/ },
    UV_EXCLUDE_NEWER: { optional: true, re: /^\d{4}-\d{2}-\d{2}\S*$/ },
    SERENA_PROJECT_FLAG: { optional: false, re: /^--project(-from-cwd)?$/ },
    SERENA_PROJECT_DIR: { optional: true, re: /^\.$/ },
};
// An env key a later release ADDED to a template: a registration an earlier release wrote lacks it and is still the
// stack's, while one that carries it must carry the template's value. Audit 2026-10-14: serena's usage ping off (PL1),
// mobile-control's npm cut-off (PL4).
const ADDED_ENV_KEYS = new Set(['SERENA_USAGE_REPORTING', 'npm_config_before']);
// The same for the argument words a later release ADDED: absent from an earlier release's registration, still the stack's.
// Audit 2026-10-14 PL10: serena 2.0.0's interface pinned to tools.
const ADDED_ARG_WORDS = [['--agent-interface', 'tools']];
function withAddedArgs(matchers: Matcher[], words: string[]): Matcher[]
{
    const out = matchers.slice();
    for (const run of ADDED_ARG_WORDS)
        for (let i = 0; i + run.length <= words.length; i += 1)
            if (run.every((w, k) => words[i + k] === w)) for (let k = 0; k < run.length; k += 1) out[i + k] = { ...(out[i + k] as Matcher), optional: true };
    return out;
}
const TOKEN_RE = /@[A-Z][A-Z0-9_]*@/g;
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function wordMatcher(word: string): Matcher
{
    const whole = /^@([A-Z][A-Z0-9_]*)@$/.exec(word);
    if (whole) return { optional: false, re: /^(?!-)\S/, ...(TOKEN_WORDS[whole[1] as string] || {}) };
    if (!word.match(TOKEN_RE)) return { optional: false, re: new RegExp(`^${escapeRe(word)}$`) };
    return { optional: false, re: new RegExp(`^${word.split(TOKEN_RE).map(escapeRe).join('\\S*')}$`) };
}
function wordsMatch(template: Matcher[], words: string[], i: number = 0, j: number = 0): boolean
{
    if (i === template.length) return j === words.length;
    const m = template[i] as Matcher;
    if (m.optional && wordsMatch(template, words, i + 1, j)) return true;
    return j < words.length && m.re.test(words[j] as string) && wordsMatch(template, words, i + 1, j + 1);
}
// The anchor code the copy-route rows ran (the record's rootBoot - the only one any release registered).
const STACK_BOOTS = [SHIPPED.rootBoot];
function ownProfile(dir: unknown, projectRoot: string | undefined): boolean
{
    const d = String(dir).replace(/^\$\{CLAUDE_PROJECT_DIR(?::-[^}]*)?\}[\\/]/, '');
    if (!path.win32.isAbsolute(d) && !path.posix.isAbsolute(d)) return !d.split(/[\\/]/).includes('..');
    if (!projectRoot) return false;
    const roots = [path.resolve(projectRoot)];
    try { roots.push(fs.realpathSync(projectRoot)); } catch { /* not on disk */ }
    return roots.some((root) => { const rel = path.relative(root, path.resolve(d)); return Boolean(rel) && !rel.split(/[\\/]/).includes('..') && !path.isAbsolute(rel); });
}
// The copy route's templates as it shipped them, `name|args` (the record's copy rows).
const SHIPPED_CATALOG = Object.entries(SHIPPED.copy).map(([name, row]) => `${name}|${row.args}`);
// Whether the record holds the template exactStack reads `name` against - an engine's server by the browser row.
export const hasShippedTemplate = (name: unknown): boolean => Object.hasOwn(SHIPPED.copy, anyEngineOf(name) ? 'browser' : String(name));
export function exactStack(name: string, entry: McpEntry | null | undefined, { catalog = SHIPPED_CATALOG, remotes = SHIPPED.remotes, projectRoot = '', boots = STACK_BOOTS }: { catalog?: unknown[], remotes?: Record<string, Remote | undefined>, projectRoot?: string, boots?: string[] } = {}): boolean
{
    if (!entry || typeof entry !== 'object') return false;
    const engine = anyEngineOf(name);
    const row = catalog.map(String).find((e) => e.split('|')[0] === (engine ? 'browser' : name));
    if (!row) return false;
    let args = row.slice(row.indexOf('|') + 1);
    if (args === '@HTTP@')
    {
        const want = wantFor(expectShape({ name, args, remotes })) as HttpWant;
        const headers = (entry.headers && typeof entry.headers === 'object' ? entry.headers : {}) as Record<string, unknown>;
        const wantHeaders = want.headers || {};
        return String(entry.url || '').replace(/\/+$/, '') === want.url.replace(/\/+$/, '')
            && isDeepStrictEqual(Object.keys(headers).sort(), Object.keys(wantHeaders).sort())
            && Object.keys(wantHeaders).every((k) => shapeNorm(headers[k]) === shapeNorm(wantHeaders[k]));
    }
    if (entry.url || entry.type === 'http' || entry.type === 'sse') return false;
    if (engine) args = pwArgsFor(args, engine);
    // The template split as wantFor splits a registration: its env pairs, then the command words.
    const want = wantFor({ kind: 'stdio', words: String(args).split(/\s+/).filter(Boolean) });
    const env = (entry.env && typeof entry.env === 'object' ? entry.env : {}) as Record<string, unknown>;
    const wantKeys = Object.keys(want.env).filter((k) => Object.hasOwn(env, k) || !ADDED_ENV_KEYS.has(k));
    if (!isDeepStrictEqual(Object.keys(env).sort(), wantKeys.sort())) return false;
    // An env value is free wherever a token sits in it (any text, empty included); the rest of it is literal.
    const envRe = (v: unknown) => new RegExp(`^${String(v).split(TOKEN_RE).map(escapeRe).join('[^]*')}$`);
    if (!wantKeys.every((k) => envRe(want.env[k]).test(String(env[k])))) return false;
    const { words, code } = anchorOf(entry);
    if (code !== null && !boots.includes(code)) return false;
    const template = serverWords(want);
    if (!wordsMatch(withAddedArgs(template.map(wordMatcher), template), words)) return false;
    if (!engine) return true;
    const dir = words[words.indexOf('--user-data-dir') + 1] || '';
    return ownProfile(dir, projectRoot) && new RegExp(`(^|[\\\\/])(?:${engine}-control|(?:browser|\\.playwright)[\\\\/]${engine})$`).test(dir.replace(/[\\/]+$/, ''));
}
