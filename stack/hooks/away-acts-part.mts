// away-acts-part.mts - whether one simple command only reads, and what it reads: each reader by a list of what passes, each
// operand by its place, a folder by what a walk of it would open, each write by whether it stays in the scratchpad.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { absOf, fillsOf, globbed, isDir, landsIn, under, type Fill } from './away-acts-lands.mts';
import { credentialPlace, lookThrough, namedPlace } from './away-acts-places.mts';
import {
    CONTENT_READERS, COPY_FLAGS, COPY_FOLLOWS, COPY_RECURSES, DIFF_WALK_CLUSTER, FIND_BARE, FIND_NAME_FLAG, FIND_VALUE, FIND_WIDENS, FLAGS_FREE, GIT_NAMES_ONLY_FLAG,
    GIT_OUTSIDE, GIT_PATCH_FLAG, GIT_QUIET, GIT_QUIET_VERB, GIT_READ_FLAGS, GREP_GLUED, GREP_WALK_CLUSTER, GREP_WALK_LONG, LIST_READERS, PIPE_OK,
    READ_FLAGS, SED_FLAGS, SED_PIECE, STREAMS, SYSTEM_DIRS, TEST_SIGNS, WAY_DASH, WAY_FOLDER, WAY_LOOK, WAY_PATCH, wayEntry,
} from './away-acts-reads-constants.mts';
import type { AwayTools, Part, ReadCtx, WalkFilter } from './away-acts-types.mts';
import { DIFF_FLAGS, FIND_BAD_FLAGS, GIT_ABBREV_MIN, GIT_BAD_FLAGS, GREP_FLAGS, RG_FLAGS } from './permission-park-constants.mts';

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

export function folderWalk(dir: string, walk: WalkFilter, ctx: ReadCtx, tools: AwayTools): Judged
{
    if (holdsHome(dir, ctx.home)) return { way: WAY_FOLDER };
    const look = lookThrough(dir, walk, tools);
    if ('found' in look) return { way: wayEntry(look.found) };
    return 'unread' in look ? { way: WAY_LOOK } : 'plain';
}

const worst = (all: readonly Judged[]): Judged => (all.includes('other') ? 'other' : all.find((one) => one !== 'plain') ?? 'plain');

// One path whose content is read. A walk goes through a folder; without one a folder gives nothing to read.
function content(file: string, walk: WalkFilter | null, judge: Judge): Judged
{
    const { ctx, tools } = judge;
    const fill = judge.fills.find((one) => under(path.resolve(file), one.dest));
    if (fill)
    {
        if (fill.kind === 'move') return 'other';
        if (fill.kind === 'redirect') return 'plain';
        const source = `${fill.src}${path.resolve(file).slice(fill.dest.length)}`;
        // A recursive copy keeps its links, so what the copy holds is what the source holds with each link followed.
        const seen = isDir(fill.src as string) ? folderWalk(fill.src as string, { include: [], exclude: [], excludeDir: [], follow: true }, ctx, tools) : 'plain';
        return seen !== 'plain' ? seen : content(source, walk, { ...judge, fills: [] });
    }
    if (credentialPlace(file, ctx.shared)) return 'other';
    return walk && isDir(file) ? folderWalk(file, walk, ctx, tools) : 'plain';
}

function operand(word: string, walk: WalkFilter | null, judge: Judge): Judged
{
    if (word === '-') return 'plain';
    const paths = globbed(word, judge.part.cwd);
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

// The pieces of a `--include` or a Grep `glob`: split at blanks and commas outside braces, the braces expanded. One `!` piece
// makes the whole list count as none.
export function includes(patterns: readonly string[]): string[]
{
    const out = patterns.flatMap((pattern) => pattern.split(/[\s,]+(?![^{}]*\})/)).filter(Boolean).flatMap((piece) =>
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

// A sed script cut at each `;` and line break that stands in no address and no substitution.
function sedPieces(script: string): string[]
{
    const pieces: string[] = [''];
    let delim = '';
    let left = 0;
    for (let i = 0; i < script.length; i += 1)
    {
        const c = script[i] as string;
        if (!left && (c === ';' || c === '\n')) { pieces.push(''); continue; }
        pieces[pieces.length - 1] += c;
        if (c === '\\') { pieces[pieces.length - 1] += script[++i] ?? ''; continue; }
        if (left) { if (c === delim) left -= 1; }
        else if (c === '/') { delim = c; left = 1; }
        else if (c === 's' && /[/|#,]/.test(script[i + 1] ?? '')) { delim = script[++i] as string; pieces[pieces.length - 1] += delim; left = 2; }
    }
    return pieces;
}

function sed(judge: Judge): Judged
{
    const words = split(judge.part.argv, (word) => (!SED_FLAGS.includes(word) ? 0 : word === '-e' || word === '--expression' ? 2 : 1));
    if (!words) return 'other';
    const scripts = [...flagValue(words.flags, '-e'), ...flagValue(words.flags, '--expression')];
    const operands = scripts.length ? words.operands : words.operands.slice(1);
    if (!scripts.length) scripts.push(words.operands[0] ?? UNREAD);
    if (!scripts.every((script) => sedPieces(script).every((piece) => !piece.trim() || SED_PIECE.test(piece)))) return 'other';
    return worst(operands.map((word) => operand(word, null, judge)));
}

function find(judge: Judge): Judged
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
    if (find({ ...judge, part: found }) !== 'plain' || found.argv.some((word) => word.includes(UNREAD))) return 'other';
    const roots: string[] = [];
    for (const word of found.argv) { if (word.startsWith('-') || /^[()!,]$/.test(word)) break; roots.push(word); }
    const names = found.argv.some((word) => FIND_WIDENS.test(word)) ? [] : found.argv.filter((_word, i) => FIND_NAME_FLAG.test(found.argv[i - 1] ?? ''));
    const walk: WalkFilter = { include: names, exclude: [], excludeDir: [], follow: true };
    return worst((roots.length ? roots : ['.']).map((root) =>
    {
        const paths = globbed(root, found.cwd);
        return paths ? worst(paths.map((file) => content(file, walk, judge))) : 'other';
    }));
}

const GIT_DROPPED = (word: string): boolean => GIT_PATCH_FLAG.test(word) || GIT_NAMES_ONLY_FLAG.test(word) || word === '--graph';
const gitBad = (word: string): boolean =>
{
    const name = word.split('=')[0] as string;
    return name.startsWith('--') && name.length >= GIT_ABBREV_MIN && GIT_BAD_FLAGS.some((bad) => bad.startsWith(name));
};

// `git`: `-C` and `--no-pager` alone before a reading verb, no word that names a credential file, and a patch that shows none.
function git(judge: Judge): Judged
{
    const { part, ctx, tools } = judge;
    const argv = [...part.argv];
    let dir = part.cwd;
    while (argv[0]?.startsWith('-'))
    {
        const word = argv.shift() as string;
        if (word === '-C' && argv.length) dir = path.resolve(dir, argv.shift() as string);
        else if (word !== '--no-pager') return 'other';
    }
    const verb = argv.shift() ?? '';
    if (!GIT_OUTSIDE.includes(verb)) return 'other';
    let paths = false;
    for (const word of argv)
    {
        if (word === '--') { paths = true; continue; }
        if (!paths && word.startsWith('-') && (!GIT_READ_FLAGS.test(word) || gitBad(word))) return 'other';
        if (word.startsWith('-') && !paths) continue;
        const after = word.slice(word.lastIndexOf(':') + 1);
        if ([word, after].some((one) => one && namedPlace(absOf(one, dir), ctx.shared))) return 'other';
    }
    const own = argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length);
    // A blob named by its hash prints its content and no name, so `show` takes commits and `<commit>:<path>` alone.
    if (verb === 'show') for (const rev of own) if (!rev.startsWith('-') && !rev.includes(':')) tools.git(dir, [...GIT_QUIET, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
    const flags = own.filter((word) => word.startsWith('-'));
    const prints = verb === 'show' || verb === 'diff';
    const patch = (prints || verb === 'log') && (flags.some((word) => GIT_PATCH_FLAG.test(word)) || (prints && !flags.some((word) => GIT_NAMES_ONLY_FLAG.test(word))));
    if (!patch) return 'plain';
    const asked = argv.filter((word, i) => !GIT_DROPPED(word) || (argv.includes('--') && i > argv.indexOf('--')));
    const shown = tools.git(dir, [...GIT_QUIET, verb, ...GIT_QUIET_VERB, ...asked]).split('\0').map((name) => name.trim()).filter(Boolean);
    const found = shown.find((name) => namedPlace(absOf(name, dir), ctx.shared));
    return found ? { way: WAY_PATCH(path.basename(found)) } : 'plain';
}

// `cp` from anywhere into the scratchpad: each source a path that may be read, each copy landing there.
function copy(judge: Judge, before: readonly Part[]): Judged
{
    const { part, ctx } = judge;
    const words = split(part.argv, (word) => (COPY_FLAGS.test(word) ? 1 : 0));
    if (!words || words.operands.length < 2) return 'other';
    const letters = words.flags.map(([word]) => word).join('');
    const recursive = COPY_RECURSES.test(letters);
    const walk: WalkFilter | null = recursive ? { include: [], exclude: [], excludeDir: [], follow: COPY_FOLLOWS.test(letters) } : null;
    const dest = absOf(words.operands[words.operands.length - 1] as string, part.cwd);
    const into = isDir(dest);
    return worst(words.operands.slice(0, -1).flatMap((word) => globbed(word, part.cwd) ?? [UNREAD]).map((source): Judged =>
    {
        if (source === UNREAD || (isDir(source) && !recursive)) return 'other';
        const lands = into ? path.join(dest, path.basename(source)) : dest;
        // Into a folder that is there, a recursive copy writes over whatever each name under it already is.
        if (isDir(source) && fs.existsSync(lands)) return 'other';
        if (!landsIn(lands, before, ctx)) return 'other';
        return content(source, walk, judge);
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
    if (name === 'echo') return 'plain';
    if (name === 'printf') return argv[0]?.startsWith('-') ? 'other' : 'plain';
    if (name === 'test' || name === '[') return test(part);
    if (argv.some((word) => word.includes(UNREAD))) return 'other';
    if (name === 'docker') return argv[0] === 'ps' ? 'plain' : 'other';
    if (name === 'pwd' || name === 'true') return argv.every((word) => word.startsWith('+')) ? 'plain' : 'other';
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
    if (name === 'git') { try { return git(judge); } catch { return 'other'; } }
    if (name === 'cp') return copy(judge, before);
    if (CONTENT_READERS.includes(name) || LIST_READERS.includes(name))
    {
        const words = split(argv, FLAGS_FREE.includes(name) ? () => 1 : byRow(name), name === 'tail');
        if (!words) return 'other';
        return LIST_READERS.includes(name) ? 'plain' : worst(words.operands.map((word) => operand(word, null, judge)));
    }
    return PIPE_OK.includes(name) || ['date', 'pwd', 'true', 'pgrep', 'docker'].includes(name) ? pathless(judge) : 'other';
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
    if (part.spoiled) return 'other';
    const fills = fillsOf(before);
    const judge: Judge = { part, ctx, tools, fills };
    // An assignment alone, or a redirect that no command of a loop carries: its `$(...)` is judged apart.
    if (!part.rawName) return streams(judge, before);
    if (!bareName(part)) return 'other';
    const next = part.next.map((one): Judged =>
    {
        const fits = !one.rawName || (!one.spoiled && bareName(one) && piped(one));
        return fits ? (one.rawName ? worst([reader({ part: one, ctx, tools, fills }, before), streams({ part: one, ctx, tools, fills }, before)]) : 'plain') : 'other';
    });
    return worst([reader(judge, before), streams(judge, before), ...next]);
}

export function partRead(part: Part, ctx: ReadCtx, tools: AwayTools): Judged
{
    try { return judgePart(part, [], ctx, tools); }
    catch { return 'other'; }
}
