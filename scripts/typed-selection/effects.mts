// The file work of one `typed-selection.js` call: it reads the catalog, the set the line changes and the memory of the last call, and
// writes the files the command's next step reads - only when no ask is open.
import fs from 'node:fs';
import path from 'node:path';
import { parseAccepted } from '../apply-plan/final.mts';
import { relPosix } from '../core/paths.mts';
import { isPlainObject } from '../core/values.mts';
import { BRAND } from '../install/brand.mts';
import { chain, planDoubt, readWorkspace, workspaceOn } from '../install/workspace.mts';
import { readIgnoresOf } from '../redundant-ignored/effects.mts';
import { CATEGORY_LAYER, LAYER_CATEGORY } from '../stack-select/constants.mts';
import { GRAPH_FILE, readText, snapshotRecs, writeText } from '../stack-select/effects.mts';
import { Inputs, Stop, requiredJson, requiredText } from '../stack-select/inputs.mts';
import { normalizeRecord } from '../stack-select/selection.mts';
import { tableRows } from '../stack-select/table.mts';
import type { Graph, Selection } from '../stack-select/types.mts';
import { readNaming } from './answer.mts';
import { catalogOf } from './catalog.mts';
import { COMMANDS, EXIT, KINDS, LAYER_AREA, LAYER_ORDER, USAGE } from './constants.mts';
import { parse } from './parse.mts';
import { emptyMemory, holds, resolve, rowsOf, said, selectionOf, within } from './resolve.mts';
import type { Command, Kind, Later, Layer, Memory, Parsed, Resolved, Row } from './types.mts';

const FILE = { raw: 'raw.json', dropped: 'dropped.json', accepted: 'accepted.txt', ignores: 'ignores.txt' } as const;
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const stopOnWords = (command: Command, problem: string): Stop => new Stop(`${USAGE[command]}\n${problem}`, EXIT.usage);

function kindsOf(argv: string[], flag: string): Kind[]
{
    const given = argv.flatMap((a, i) => (a === flag ? [argv[i + 1] ?? ''] : []));
    for (const g of given) if (!(KINDS as readonly string[]).includes(g)) throw new Stop(`typed-selection: ${flag} wants ${KINDS.join('|')}, got '${g}'`, EXIT.usage);
    return given as Kind[];
}

function memoryOf(file: string, command: Command): Memory
{
    if (!fs.existsSync(file)) return emptyMemory(command);
    const value = requiredJson(`--out ${file}`, file) as Memory;
    const rows = (list: unknown): boolean => Array.isArray(list) && list.every((r) => isPlainObject(r) && typeof r.layer === 'string' && typeof r.name === 'string');
    const open = (at: unknown): boolean => isPlainObject(at) && KINDS.every((kind) => rows(at[kind]) && (at[kind] as unknown[]).every((r) => rows((r as { by?: unknown }).by)));
    if (!isPlainObject(value) || value.version !== 1 || value.for !== command || !open(value.open) || ![value.agreed, value.out, value.left].every(rows)) throw new Stop(`typed-selection: ${file} is no memory of this command - remove it and run the call without --agreed or --refused`, EXIT.failed);
    return value;
}

function objectOf(inputs: Inputs, flag: string): Record<string, unknown>
{
    const file = inputs.arg(flag);
    if (!file) throw new Stop(`typed-selection: this command needs ${flag} <file>`, EXIT.usage);
    const value: unknown = requiredJson(`${flag} ${file}`, file);
    if (!isPlainObject(value)) throw new Stop(`typed-selection: cannot read ${flag} ${file}: not a JSON object`, EXIT.failed);
    return value;
}

/** A joined child whose parent is not settled: why a drop stops, what to do about it, and what an add is told. */
interface Unsettled { why: string; next: string; note: string; own?: true }

const NO_DROP = 'or run it with no drop.';
const FIX_FILE = `Fix that file by hand and type the command again, ${NO_DROP}`;
const recordName = (root: string, file: string): string => relPosix(path.resolve(root), file);

// The record reader calls a refused read garbage too, so the file is read again for the error that names it.
function readError(file: string): string | null
{
    try { fs.readFileSync(file); return null; }
    catch (err) { return (err as NodeJS.ErrnoException).code ?? 'unknown'; }
}
function brokenWhy(root: string, file: string): string
{
    const code = readError(file);
    return `${recordName(root, file)} ${code ? `could not be read (${code})` : 'is not valid JSON'}`;
}
// A child's record that reads as holding no parent only because nothing could be read from it: the from-root rows would be lost unsaid.
function parentless(own: ReturnType<typeof readWorkspace>): string | null
{
    if (own.view.parent || !own.file || own.state !== 'ok') return null;
    if (own.problems.some((p) => p.startsWith('invalid parent '))) return 'its parent is no path';
    return !own.view.role && own.source === 'json' && fs.readFileSync(own.file, 'utf8').trim() === '' ? 'it is empty' : null;
}

// Only 'not found' is no install. isStamped reads every refusal as none, which its installer callers rest on, so the code is asked here.
function stampRefusal(parent: string): { held: boolean; code: string | null }
{
    try { fs.statSync(path.join(parent, '.claude', BRAND.stamp)); return { held: true, code: null }; }
    catch (err)
    {
        const code = (err as NodeJS.ErrnoException).code ?? 'unknown';
        return { held: false, code: code === 'ENOENT' || code === 'ENOTDIR' ? null : code };
    }
}

// The parent by the project's own record and the readers the installer joins with (install/workspace-chain.mts); null with none. A record
// nobody can parse is unsettled too, the child's own or its parent's: the installer joins nothing there, and the parent's items still load.
function unsettledParent(root: string): Unsettled | null
{
    if (!workspaceOn({ env: process.env, projectRoot: root })) return null;
    const own = readWorkspace(root);
    if (own.file && own.state === 'garbage')
    {
        const why = brokenWhy(root, own.file);
        return { why: `this project's record ${why}`, next: FIX_FILE, note: `${why} - no row is marked from root`, own: true };
    }
    const none = parentless(own);
    if (none && own.file)
    {
        const why = `${recordName(root, own.file)} names no parent it can be read for (${none})`;
        return { why: `this project's record ${why}`, next: FIX_FILE, note: `${why} - no row is marked from root`, own: true };
    }
    const member = chain(root).members[0];
    const named = member?.rel ?? own.view.parent;
    if (!named) return null;
    const unread = { note: `the parent at ${named} was not read - its rows are not marked from root` };
    if (member) return { ...unread, why: `the parent at ${named} was not read`, next: 'Read the parent\'s set as typed-change.md says and pass --inherited; if that read fails, run the command with no drop.' };
    const parent = path.resolve(root, ...named.split('/'));
    const stamp = stampRefusal(parent);
    if (stamp.code) return { ...unread, why: `the parent at ${named} could not be checked (${stamp.code})`, next: `Fix what refuses the read of that folder and type the command again, ${NO_DROP}` };
    const record = stamp.held ? readWorkspace(parent) : null;
    return record?.file && record.state === 'garbage' ? { ...unread, why: `the parent's record ${brokenWhy(root, record.file)}`, next: FIX_FILE } : null;
}

const notSettled = (why: string, next: string): Stop => new Stop(`typed-selection: ${why}, so the drop in your line is not settled - nothing was changed. ${next}`, EXIT.failed);

// A parent read-back with a doubt marks nothing, as in the tables (stack-select/selection-modes.mts tableOptions). A drop is not settled over
// one, nor over a parent that was never read: a row of the parent the child does not hold itself would read as `already:` while it still loads.
function parentOf(inputs: Inputs, drops: boolean, root: () => string): Selection | null
{
    const open = unsettledParent(root());
    // A set handed in says nothing about the child's own record: that one stops with --inherited too.
    if (open && (!inputs.arg('--inherited') || open.own))
    {
        if (drops) throw notSettled(open.why, open.next);
        console.error(`!! inherited: ${open.note}`);
        return null;
    }
    if (!inputs.arg('--inherited')) return null;
    const value = objectOf(inputs, '--inherited');
    const doubt = planDoubt(value);
    if (doubt && drops) throw notSettled(`the parent could not be read (${doubt})`, 'Fix what the parent\'s read reports and type the command again, or run it with no drop.');
    if (doubt) console.error(`!! inherited: ${doubt} - no row is marked from root`);
    return doubt ? null : normalizeRecord(value);
}

// The rows init's walk would mark: its own tables, read with nothing picked. A locked row rides every install and a required one comes with what needs it.
function marksOf(graph: Graph, inputs: Inputs, inherited: Selection | null, always: Record<string, string[] | undefined>): Selection
{
    const recs = inputs.recs();
    if (!recs) throw new Stop('typed-selection: init needs --recs <file>', EXIT.usage);
    const options = { recs, stacks: inputs.stacks(recs), evidence: inputs.found(), inherited, always, leftOut: inputs.leftOut(recs) };
    const marked = (status: string): boolean => status === 'evidence' || status === 'recommended' || status.startsWith('stack:');
    return Object.fromEntries(LAYER_ORDER.map((layer) => [layer, (tableRows(graph, layer, options) ?? []).filter((r) => marked(r.status)).map((r) => r.name)]));
}

const rowsIn = (pairs: (string | undefined)[][]): Row[] => pairs
    .flatMap(([category, name]) => (category && name && Object.hasOwn(CATEGORY_LAYER, category) ? [{ layer: CATEGORY_LAYER[category as keyof typeof CATEGORY_LAYER] as Layer, name }] : []));
const ignoredRows = (file: string): Row[] => rowsIn((fs.existsSync(file) ? readText(file) : '').split(/\r?\n/).map((l) => l.trim().split(/\s+/)));

// The read-back with the line applied, every other key and every {name, scope} entry as it was: what the DELTA walk keeps in raw.json.
function changed(installed: Record<string, unknown>, made: Resolved): Record<string, unknown>
{
    const out: Record<string, unknown> = { ...installed };
    const nameOf = (e: unknown): string => String(isPlainObject(e) ? e.name : e).replace(/\.js$/, '');
    for (const layer of LAYER_ORDER)
    {
        const list = Array.isArray(installed[layer]) ? installed[layer] : [];
        out[layer] = [...list.filter((e) => !within(made.drops, { layer, name: nameOf(e) })), ...made.adds.filter((r) => r.layer === layer).map((r) => r.name)];
    }
    return out;
}

/** The areas `status` shows for its words. */
export function areasOf(parsed: Extract<Parsed, { kind: 'areas' }>, graph: Graph): number[]
{
    const catalog = catalogOf(graph);
    const layers = [...parsed.layers];
    for (const t of parsed.typed)
    {
        const held = catalog.get(t.name);
        if (!held) throw stopOnWords('status', `'${t.name}' is no area and no item`);
        layers.push(...(t.layer !== null && held.includes(t.layer) ? [t.layer] : held));
    }
    return [...new Set([...parsed.numbers, ...layers.map((l) => LAYER_AREA[l])])].sort((a, b) => a - b);
}

// `answer`: whether a text typed beside the options of a naming ask is a pick, and the words it puts in the line.
function answerLine(inputs: Inputs): string
{
    const [asked, typed] = [inputs.arg('--asked'), inputs.arg('--typed')];
    if (!asked || !typed) throw new Stop('typed-selection: answer needs --asked <name> --typed "<text>"', EXIT.usage);
    const catalog = catalogOf(requiredJson(`graph ${GRAPH_FILE}`, GRAPH_FILE));
    const picks = readNaming({ asked: asked.toLowerCase(), layers: [], options: [] }, typed, catalog);
    const pick = Array.isArray(picks) ? picks[0] : undefined;
    return pick ? `pick: ${pick.name}${pick.layer === null ? '' : ` ${LAYER_CATEGORY[pick.layer]}`}` : 'no answer';
}

/** One call: the lines to print. A stop carries its own exit code and this script's name, the shared readers' stops included. */
export function call(argv: string[]): string[]
{
    try { return answer(argv); }
    catch (err)
    {
        if (!(err instanceof Stop)) throw err;
        throw new Stop(err.message.replace(/^stack-select:/, 'typed-selection:'), err.code);
    }
}

function answer(argv: string[]): string[]
{
    const inputs = new Inputs(argv);
    if (argv[0] === 'answer') return [answerLine(inputs)];
    const command = inputs.arg('--for') as Command;
    if (!COMMANDS.includes(command)) throw new Stop(`typed-selection: --for wants ${COMMANDS.join('|')}`, EXIT.usage);
    const parsed = parse(inputs.arg('--words') ?? '', command);
    if (parsed.kind === 'none') throw stopOnWords(command, 'no item is named');
    if (parsed.kind === 'wrong') throw stopOnWords(command, parsed.problem);
    const graphFile = inputs.arg('--graph') || GRAPH_FILE;
    const graph: Graph = requiredJson(`graph ${graphFile}`, graphFile);
    if (parsed.kind === 'areas') return [`areas: ${areasOf(parsed, graph).join(',')}`];
    if (command === 'status') throw stopOnWords(command, 'no area is named');

    const out = inputs.arg('--out');
    if (!out) throw new Stop('typed-selection: this command needs --out <file>', EXIT.usage);
    const beside = (name: string): string => path.join(path.dirname(path.resolve(out)), name);
    const always = snapshotRecs().always ?? {};
    // The project is the one its read-back was taken in; `init` has none yet and runs in it.
    const root = (): string => (command === 'init' ? '.' : String(objectOf(inputs, '--installed').root ?? '.'));
    const inherited = parentOf(inputs, parsed.typed.some((t) => t.verb === 'drop'), root);
    const memory = memoryOf(out, command);
    const answers = { agreed: kindsOf(argv, '--agreed'), refused: kindsOf(argv, '--refused') };
    const common = { graph, command, typed: parsed.typed, memory, ...answers, always, inherited };

    if (command === 'init')
    {
        const marks = marksOf(graph, inputs, inherited, always);
        const again = inputs.arg('--selection') ? normalizeRecord(objectOf(inputs, '--selection')) : null;
        const ignored = again ? ignoredRows(beside(FILE.ignores)) : [];
        const made = resolve({ ...common, base: again ?? marks, marks, ignored, later: again ? [] : null });
        if (made.asks > 0 || made.settled.length === 0) clear(out, [FILE.dropped, ...(again ? [] : [FILE.raw, FILE.ignores])].map(beside), made);
        else
        {
            // Settled layers hold their marked rows with the line applied; a walked layer holds what its answers picked.
            const parentRow = (row: Row): boolean => inherited !== null && holds(inherited, row);
            const stand = [...rowsOf(again ?? marks).filter((r) => again !== null || made.settled.includes(r.layer)), ...made.adds, ...made.restored]
                .filter((r) => !within(made.drops, r) && !within(made.memory.left, r) && !within(made.removed, r) && !parentRow(r));
            // A typed add that left the line takes no ignore back: the user's table ignored it.
            const back = [...made.memory.out.filter((r) => r.verb === 'drop'), ...made.memory.agreed, ...made.restored].filter((r) => !within(made.drops, r));
            const ignores = [...ignored.filter((r) => !within(back, r)), ...[...made.drops, ...made.memory.left].filter(parentRow)];
            writeText(beside(FILE.raw), json(selectionOf(stand)));
            writeText(beside(FILE.dropped), json(selectionOf(made.drops)));
            if (ignores.length > 0) writeText(beside(FILE.ignores), `${[...new Set(ignores.map(said))].join('\n')}\n`);
            else fs.rmSync(beside(FILE.ignores), { force: true });
            writeText(out, json(made.memory));
        }
        return made.lines;
    }

    const installed = objectOf(inputs, '--installed');
    const acceptedFile = inputs.arg('--accepted');
    const text = acceptedFile ? requiredText(`--accepted ${acceptedFile}`, acceptedFile) : null;
    const later: Later[] | null = text === null ? null : parseAccepted(text).filter((a) => a.category !== 'mcp')
        .map((a) => ({ verb: a.sign === '+' ? 'add' : 'drop', layer: CATEGORY_LAYER[a.category] as Layer, name: a.name, text: a.text }));
    const ignored = inherited ? rowsIn(readIgnoresOf(String(installed.root ?? '.')).map((i) => [i.category, i.name])) : [];
    const hooksUnread = isPlainObject(installed.answered) && installed.answered.hooks === false;
    const made = resolve({ ...common, base: normalizeRecord(installed), marks: null, ignored, later, hooksUnread });
    const files = command === 'validate' ? (acceptedFile ? [] : [FILE.accepted]) : command === 'update' ? [] : [FILE.raw, FILE.dropped];
    const nothing = made.settled.length === 0 || (command === 'uninstall' && made.drops.length === 0);
    if (made.asks > 0 || nothing) { clear(out, files.map(beside), made); return made.lines; }
    const lines = [...made.adds.map((r) => `+ ${said(r)}`), ...made.drops.map((r) => `- ${said(r)}`), ...made.later.map((r) => r.text ?? '')];
    if (command === 'validate') writeText(acceptedFile ?? beside(FILE.accepted), lines.length ? `${lines.join('\n')}\n` : '');
    else if (command === 'update')
    {
        const flag = (r: Later): string => `--${r.verb} "${said(r)}"`;
        made.lines.splice(-1, 0, `flags: ${[...made.adds, ...made.drops, ...made.later].map(flag).join(' ') || 'none'}`);
    }
    else
    {
        writeText(beside(FILE.raw), json(changed(installed, made)));
        writeText(beside(FILE.dropped), json(selectionOf(made.drops)));
    }
    writeText(out, json(made.memory));
    return made.lines;
}

// An ask is open, or nothing of the line is left: an older set must not be read as this line's.
function clear(out: string, files: string[], made: Resolved): void
{
    for (const file of files) fs.rmSync(file, { force: true });
    writeText(out, json(made.memory));
}
