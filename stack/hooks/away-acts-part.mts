// away-acts-part.mts - whether one simple command only reads, and what it reads: each reader by a list of what passes, each
// operand by its place, a folder by what a walk of it would open, each write by whether it stays in the scratchpad.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { gitRead } from './away-acts-git.mts';
import { absOf, fillsOf, folded, globbed, isDir, landsIn, under, type Fill } from './away-acts-lands.mts';
import { credentialPlace, dataNamed, lookThrough } from './away-acts-places.mts';
import {
    CONTENT_READERS, COPY_FLAGS, COPY_RECURSES,DIFF_WALK_CLUSTER, EXEC_GREP_FLAGS, FIND_BARE,FIND_NAME_FLAG, FIND_PRINTS, FIND_VALUE, FIND_WIDENS,
    FLAGS_FREE, GREP_GLUED, HEADS_MAX, HEADS_MS,GREP_WALK_CLUSTER, GREP_WALK_LONG, LIST_READERS, PIPE_OK, READ_FLAGS, SED_FLAGS, SED_STEP, STREAMS, SYSTEM_DIRS, TEST_SIGNS,
    WAY_DASH, WAY_FOLDER, WAY_LOOK, wayEntry,
} from './away-acts-reads-constants.mts';
import type { AwayTools, Part, ReadCtx, WalkFilter } from './away-acts-types.mts';
import { windowsReads, windowsWord } from './away-acts-windows.mts';
import { TEXT_DATA_EXTS } from './guard-data-class-constants.mts';
import { readHead } from './guard-data-class-effects.mts';
import { dumpVerdict } from './guard-data-class-pii.mts';
import { DIFF_FLAGS, FIND_BAD_FLAGS, GREP_FLAGS, RG_FLAGS } from './permission-park-constants.mts';

export type Judged = 'plain' | 'other' | { way: string };
interface Judge { part: Part; ctx: ReadCtx; tools: AwayTools; fills: readonly Fill[] }
interface Words { flags: [string, string | null][]; operands: string[] }

export const UNREAD = '\0';
const real = (file: string): string => fs.realpathSync.native(file);

// A content search from the home folder, above it or from the disk root opens every file under it.
const holdsHome = (dir: string, home: string): boolean =>
{
    try { const at = real(dir); return at === path.parse(at).root || Boolean(home && under(real(home), at)); }
    catch { return true; }
};

// The kinds that can hold rows of data without the name saying so.
const textKind = (file: string): boolean => TEXT_DATA_EXTS.includes(path.extname(file).toLowerCase()) && !dataNamed(file);

// Whether the data guard would deny a Read of this text file, by its own reading of the head. A head that cannot be read, and
// each file past the limits of one call, counts as one it would.
function deniedHead(file: string, ctx: ReadCtx): boolean
{
    const spent = ctx.heads;
    if (spent.count >= HEADS_MAX || spent.ms >= HEADS_MS) return true;
    const from = performance.now();
    const stat = fs.statSync(file);
    if (!stat.isFile()) return true;
    const head = readHead(file, stat.size);
    const denied = head === undefined
        || dumpVerdict({ base: path.basename(file), ext: path.extname(file).toLowerCase(), bytes: stat.size, tracked: true, head }) !== null;
    spent.count += 1;
    spent.ms += performance.now() - from;
    return denied || spent.ms >= HEADS_MS;
}

// A data file outside the project and the scratchpad, by the typed name or the real one.
export function outsideData(file: string, ctx: ReadCtx, at = file): boolean
{
    try
    {
        if (!ctx.outside(at)) return false;
        const there = fs.existsSync(at) ? real(at) : at;
        if (dataNamed(file) || dataNamed(there)) return true;
        return (textKind(file) || textKind(there)) && deniedHead(there, ctx);
    }
    catch { return true; }
}

export function folderWalk(dir: string, walk: WalkFilter, ctx: ReadCtx, tools: AwayTools): Judged
{
    if (holdsHome(dir, ctx.home)) return { way: WAY_FOLDER };
    const look = lookThrough(dir, walk, tools, (typed, at) => outsideData(typed, ctx, at));
    if ('data' in look) return 'other';
    if ('found' in look) return { way: wayEntry(look.found) };
    return 'unread' in look ? { way: WAY_LOOK } : 'plain';
}

const worst = (all: readonly Judged[]): Judged => (all.includes('other') ? 'other' : all.find((one) => one !== 'plain') ?? 'plain');

const WHOLE: WalkFilter = { include: [], exclude: [], excludeDir: [], follow: true };

// One path whose content is read. A folder is walked for every reader: what one of them opens in it is not asked of its flags.
function content(file: string, walk: WalkFilter | null, judge: Judge): Judged
{
    const { ctx, tools } = judge;
    const fill = judge.fills.find((one) => under(folded(path.resolve(file)), folded(one.dest)));
    if (fill)
    {
        // Under another spelling of the path, what of the source stands there cannot be said.
        if (fill.kind === 'move' || !under(path.resolve(file), fill.dest)) return 'other';
        if (fill.kind === 'redirect') return 'plain';
        // What a copy put there is what its source holds.
        return content(`${fill.src}${path.resolve(file).slice(fill.dest.length)}`, walk, { ...judge, fills: [] });
    }
    if (credentialPlace(file, ctx.shared)) return 'other';
    if (!isDir(file) && outsideData(file, ctx)) return 'other';
    return isDir(file) ? folderWalk(file, walk ?? WHOLE, ctx, tools) : 'plain';
}

function operand(word: string, walk: WalkFilter | null, judge: Judge): Judged
{
    if (word === '-') return 'plain';
    if (judge.tools.left() <= 0) return 'other';
    const paths = globbed(word, judge.part.cwd, judge.tools.left);
    return paths ? worst(paths.map((file) => content(file, walk, judge))) : 'other';
}

// The words of a command as its flags and operands; null where one flag is not taken.
function split(argv: readonly string[], take: (word: string, next: string) => 0 | 1 | 2, plus = false): Words | null
{
    const out: Words = { flags: [], operands: [] };
    let ended = false;
    for (let i = 0; i < argv.length; i += 1)
    {
        const word = argv[i] as string;
        if (!ended && word === '--') { ended = true; continue; }
        if (ended || !((word.startsWith('-') && word.length > 1) || (plus && word.startsWith('+')))) { out.operands.push(word); continue; }
        const taken = take(word, argv[i + 1] ?? UNREAD);
        if (!taken) return null;
        out.flags.push([word, taken === 2 ? argv[++i] as string : null]);
    }
    return out;
}
const byRow = (name: string) =>
{
    const row = READ_FLAGS[name];
    return (word: string, next: string): 0 | 1 | 2 =>
    {
        if (!row) return 0;
        const value = row.values[word];
        if (value) return value.test(next) ? 2 : 0;
        return row.bare.test(word) ? 1 : 0;
    };
};
const bySpec = (spec: typeof GREP_FLAGS, more: (word: string) => 0 | 1 | 2) => (word: string, next: string): 0 | 1 | 2 =>
{
    const value = spec.values[word];
    if (value) return value.test(next) ? 2 : 0;
    return spec.long.includes(word) || spec.cluster.test(word) ? 1 : more(word);
};

// The text cut at each blank and comma that no `}` closes over, in one pass from the end.
function outsideBraces(pattern: string): string[]
{
    const out: string[] = [];
    let closing = false;
    let end = pattern.length;
    for (let i = pattern.length - 1; i >= 0; i -= 1)
    {
        const c = pattern[i] as string;
        if (c === '}') closing = true;
        else if (c === '{') closing = false;
        else if (!closing && /[\s,]/.test(c)) { out.push(pattern.slice(i + 1, end)); end = i; }
    }
    out.push(pattern.slice(0, end));
    return out.reverse();
}

// The pieces of a `--include` or a Grep `glob`: split at blanks and commas outside braces, the braces expanded. One `!` piece
// makes the whole list count as none.
export function includes(patterns: readonly string[]): string[]
{
    const out = patterns.flatMap(outsideBraces).filter(Boolean).flatMap((piece) =>
    {
        const m = /^([^{}]*)\{([^{}]*)\}([^{}]*)$/.exec(piece);
        return m ? (m[2] as string).split(',').map((one) => `${m[1]}${one}${m[3]}`) : [piece];
    });
    return out.some((piece) => piece.startsWith('!')) ? [] : out;
}

const flagValue = (flags: Words['flags'], name: string): string[] =>
    flags.flatMap(([word, value]) => (word === name && value !== null ? [value] : word.startsWith(`${name}=`) ? [word.slice(name.length + 1)] : []));

function grep(judge: Judge): Judged
{
    const { part } = judge;
    const ripgrep = part.name === 'rg';
    if (ripgrep && process.env.RIPGREP_CONFIG_PATH) return 'other';
    const words = split(part.argv, ripgrep ? bySpec(RG_FLAGS, () => 0) : bySpec(GREP_FLAGS, (word) =>
    {
        if (GREP_WALK_CLUSTER.test(word) || GREP_GLUED.test(word)) return 1;
        if (!GREP_WALK_LONG.test(word)) return 0;
        return word.includes('=') ? 1 : 2;
    }));
    if (!words) return 'other';
    const named = words.flags.some(([word]) => word === '-e' || word === '-f');
    const operands = named ? words.operands : words.operands.slice(1);
    const cluster = words.flags.map(([word]) => word).filter((word) => /^-[A-Za-z]+$/.test(word)).join('');
    const walk: WalkFilter = {
        include: includes(flagValue(words.flags, '--include')), exclude: flagValue(words.flags, '--exclude'),
        excludeDir: flagValue(words.flags, '--exclude-dir'), follow: cluster.includes('R'),
    };
    const files = flagValue(words.flags, '-f').map((file) => operand(file, null, judge));
    // With no operand a walk starts in the folder the command runs in; `rg` does that wherever it reads no pipe.
    const walks = ripgrep ? !part.piped && !part.redirects.some((r) => r.reads) : /[rR]/.test(cluster);
    const roots = operands.length ? operands : walks ? ['.'] : [];
    return worst([...files, ...roots.map((word) => operand(word, walk, judge))]);
}

function diff(judge: Judge): Judged
{
    const words = split(judge.part.argv, bySpec(DIFF_FLAGS, (word) => (DIFF_WALK_CLUSTER.test(word) ? 1 : 0)));
    if (!words) return 'other';
    const walks = words.flags.some(([word]) => /^-[A-Za-z]*r/.test(word));
    const walk: WalkFilter | null = walks ? { include: [], exclude: [], excludeDir: [], follow: true } : null;
    return worst(words.operands.map((word) => operand(word, walk, judge)));
}

function sed(judge: Judge): Judged
{
    const words = split(judge.part.argv, (word) => (!SED_FLAGS.includes(word) ? 0 : word === '-e' || word === '--expression' ? 2 : 1));
    if (!words) return 'other';
    const scripts = [...flagValue(words.flags, '-e'), ...flagValue(words.flags, '--expression')];
    const operands = scripts.length ? words.operands : words.operands.slice(1);
    if (!scripts.length) scripts.push(words.operands[0] ?? UNREAD);
    if (!scripts.every((script) => script.split(/[;\n]/).every((step) => SED_STEP.test(step.trim())))) return 'other';
    return worst(operands.map((word) => operand(word, null, judge)));
}

// `-exec grep <listed flags> <word> {} +` or `\;`: where it starts and how many words it takes; null for any other `-exec`.
function execGrep(argv: readonly string[]): { at: number; length: number } | null
{
    const at = argv.indexOf('-exec');
    if (at < 0 || !['grep', ...SYSTEM_DIRS.map((dir) => `${dir}/grep`)].includes(argv[at + 1] ?? '')) return null;
    let end = at + 2;
    while (EXEC_GREP_FLAGS.test(argv[end] ?? '')) end += 1;
    const word = argv[end] ?? '';
    return word && !word.startsWith('-') && !word.includes(UNREAD) && argv[end + 1] === '{}' && [';', '+'].includes(argv[end + 2] ?? '')
        ? { at, length: end + 3 - at } : null;
}

// The words of a `find` that say what it looks for; the `-exec grep` of it opens files and is judged as that walk.
function find(judge: Judge): Judged
{
    const exec = execGrep(judge.part.argv);
    if (!exec) return names(judge);
    const found = { ...judge.part, argv: [...judge.part.argv.slice(0, exec.at), ...judge.part.argv.slice(exec.at + exec.length)] };
    const named = names({ ...judge, part: found });
    return named === 'plain' ? walked(judge, found) : named;
}

function names(judge: Judge): Judged
{
    let tested = false;
    for (let i = 0; i < judge.part.argv.length; i += 1)
    {
        const word = judge.part.argv[i] as string;
        const flag = (word.startsWith('-') && word.length > 1) || /^[()!,]$/.test(word);
        if (!flag) { if (tested) return 'other'; continue; }
        if (FIND_BAD_FLAGS.test(word)) return 'other';
        if (FIND_VALUE.test(word)) i += 1;
        else if (!FIND_BARE.test(word)) return 'other';
        tested ||= !/^-[HLPEXdsx]+$/.test(word);
    }
    return 'plain';
}

// The walk a content reader makes of the files a `find` lists into its loop.
function listed(judge: Judge): Judged
{
    const { part } = judge;
    const found = part.names as Part;
    if (names({ ...judge, part: found }) !== 'plain' || found.argv.some((word) => word.includes(UNREAD) || FIND_PRINTS.test(word))) return 'other';
    return walked(judge, found);
}

// The walk of what a `find` lists, by the names it looks for.
function walked(judge: Judge, found: Part): Judged
{
    if (found.argv.some((word) => word.includes(UNREAD))) return 'other';
    const roots: string[] = [];
    // `find`'s own flags stand before its folders: `find -L <folder>`.
    for (const word of found.argv) { if (!roots.length && /^-[HLPEXdsx]+$/.test(word)) continue; if (word.startsWith('-') || /^[()!,]$/.test(word)) break; roots.push(word); }
    const named = found.argv.some((word) => FIND_WIDENS.test(word)) ? [] : found.argv.filter((_word, i) => FIND_NAME_FLAG.test(found.argv[i - 1] ?? ''));
    const walk: WalkFilter = { include: named, exclude: [], excludeDir: [], follow: true };
    return worst((roots.length ? roots : ['.']).map((root) =>
    {
        const paths = globbed(root, found.cwd, judge.tools.left);
        return paths ? worst(paths.map((file) => content(file, walk, judge))) : 'other';
    }));
}

// `cp` from anywhere into the scratchpad: each source a path that may be read, each copy landing there.
function copy(judge: Judge, before: readonly Part[]): Judged
{
    const { part, ctx } = judge;
    const words = split(part.argv, (word) => (COPY_FLAGS.test(word) ? 1 : 0));
    if (!words || words.operands.length < 2) return 'other';
    // A recursive copy brings in every link under its source, and nothing reads them before the next command does.
    if (words.flags.some(([word]) => COPY_RECURSES.test(word))) return 'other';
    const dest = absOf(words.operands[words.operands.length - 1] as string, part.cwd);
    const into = isDir(dest);
    return worst(words.operands.slice(0, -1).flatMap((word) => globbed(word, part.cwd, judge.tools.left) ?? [UNREAD]).map((source): Judged =>
    {
        if (source === UNREAD || isDir(source)) return 'other';
        if (!landsIn(into ? path.join(dest, path.basename(source)) : dest, before, ctx)) return 'other';
        return content(source, null, judge);
    }));
}

function test(part: Part): Judged
{
    const words = part.name === '[' ? part.argv.slice(0, -1) : part.argv;
    if (part.name === '[' && part.argv[part.argv.length - 1] !== ']') return 'other';
    const fits = words.every((word, i) =>
    {
        if (word === '-v' || word === '-R') return false;
        if (!word.includes(UNREAD)) return true;
        if (part.bare[i]) return false;
        // An unread word that opens the test could be `-v`, which runs what a subscript holds.
        return i === 0 ? TEST_SIGNS.test(words[1] ?? '') : TEST_SIGNS.test(words[i - 1] ?? '') || /^-[a-z]$/.test(words[i - 1] ?? '');
    });
    return fits ? 'plain' : 'other';
}

// A filter or a command that reads no file of its own.
function pathless(judge: Judge): Judged
{
    const { part } = judge;
    const { name, argv } = part;
    // away-acts-parts.mts takes `which NAME` and `command -v NAME` alone.
    if (name === 'echo' || name === 'which' || name === 'command') return 'plain';
    if (name === 'printf') return argv[0]?.startsWith('-') ? 'other' : 'plain';
    if (name === 'test' || name === '[') return test(part);
    if (argv.some((word) => word.includes(UNREAD))) return 'other';
    if (name === 'docker') return argv[0] === 'ps' ? 'plain' : 'other';
    if (name === 'true' || name === 'false' || name === ':') return 'plain';
    if (name === 'pwd') return argv.every((word) => /^-[LP]$/.test(word)) ? 'plain' : 'other';
    const words = split(argv, byRow(name), name === 'date');
    if (!words) return 'other';
    const operands = words.operands.filter((word) => word !== '-');
    if (name === 'read') return operands.every((word) => /^[A-Za-z_]\w*$/.test(word)) ? 'plain' : 'other';
    const most = name === 'tr' ? 2 : name === 'pgrep' ? 1 : 0;
    return operands.length <= most ? 'plain' : 'other';
}

function reader(judge: Judge, before: readonly Part[]): Judged
{
    const { part } = judge;
    const { name, argv } = part;
    const walks = (CONTENT_READERS.includes(name) || name === 'cp' || name === 'find' || name === 'git');
    if (part.dash && (walks || name === 'sort' || name === 'uniq')) return { way: WAY_DASH };
    const unread = argv.some((word) => word.includes(UNREAD));
    if (unread && !['echo', 'printf', 'test', '[', 'ls', 'stat', 'du'].includes(name))
    {
        if (!part.names || !CONTENT_READERS.includes(name)) return 'other';
        // The unread words are the find's paths: the reader is judged by its flags, and by a walk of what the find lists.
        const rest = { ...judge, part: { ...part, argv: argv.filter((word) => word !== UNREAD), names: null } };
        if (argv.some((word) => word.includes(UNREAD) && word !== UNREAD)) return 'other';
        return worst([reader(rest, before), listed(judge)]);
    }
    if (name === 'grep' || name === 'rg') return grep(judge);
    if (name === 'diff') return diff(judge);
    if (name === 'sed') return sed(judge);
    if (name === 'find') return find(judge);
    // A git that fails or times out has shown nothing about the patch.
    if (name === 'git') { try { return gitRead(part.argv, part.cwd, judge.ctx, judge.tools); } catch { return 'other'; } }
    if (windowsWord(name)) return windowsReads(part) ? 'plain' : 'other';
    if (name === 'cp') return copy(judge, before);
    if (CONTENT_READERS.includes(name) || LIST_READERS.includes(name))
    {
        const words = split(argv, FLAGS_FREE.includes(name) ? () => 1 : byRow(name), name === 'tail');
        // The second operand of `uniq` is the file it writes.
        if (!words || (name === 'uniq' && words.operands.length > 1)) return 'other';
        return LIST_READERS.includes(name) ? 'plain' : worst(words.operands.map((word) => operand(word, null, judge)));
    }
    return PIPE_OK.includes(name) || ['date', 'pwd', 'pgrep', 'docker'].includes(name) ? pathless(judge) : 'other';
}

const bareName = (part: Part): boolean => part.rawName === part.name || SYSTEM_DIRS.some((dir) => part.rawName === `${dir}/${part.name}`);
const piped = (part: Part): boolean => LIST_READERS.includes(part.name) || CONTENT_READERS.includes(part.name) || PIPE_OK.includes(part.name);

function streams(judge: Judge, before: readonly Part[]): Judged
{
    return worst(judge.part.redirects.map((r) =>
    {
        if (r.target === UNREAD) return 'other';
        if (STREAMS.includes(r.target)) return 'plain';
        const file = absOf(r.target, judge.part.cwd);
        if (!r.reads) return landsIn(file, before, judge.ctx) ? 'plain' : 'other';
        return operand(r.target, null, judge);
    }));
}

// One command with what it pipes into. `before` holds the commands that stand earlier in the call.
export function judgePart(part: Part, before: readonly Part[], ctx: ReadCtx, tools: AwayTools): Judged
{
    const fills = fillsOf(before);
    const judge: Judge = { part, ctx, tools, fills };
    // An assignment alone, or a redirect that no command of a loop carries: its `$(...)` is judged apart.
    if (!part.rawName) return streams(judge, before);
    if (!bareName(part)) return 'other';
    const next = part.next.map((one): Judged =>
    {
        if (!one.rawName) return 'plain';
        return bareName(one) && piped(one) ? worst([reader({ part: one, ctx, tools, fills }, before), streams({ part: one, ctx, tools, fills }, before)]) : 'other';
    });
    return worst([reader(judge, before), streams(judge, before), ...next]);
}

export function partRead(part: Part, ctx: ReadCtx, tools: AwayTools): Judged
{
    try { return judgePart(part, [], ctx, tools); }
    catch { return 'other'; }
}
