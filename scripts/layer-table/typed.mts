// typed.mts - a walk that began with a typed selection ('/alfred-code:configure add sqlite skill'): the line after its naming answers, what the
// newest typed-selection.js call printed, the consents given since, and the denial of a step that runs ahead of them.
// Pure: transcript rows and the catalog in, a denial or null out. The grammar and the naming answers are scripts/typed-selection/parse.mts's.
import { optionOf, readNaming, type Option } from '../typed-selection/answer.mts';
import { place, type Catalog } from '../typed-selection/catalog.mts';
import { ANSWER, KINDS, LAYER_ORDER, LAYER_WORDS, TYPED_ASK } from '../typed-selection/constants.mts';
import { parse, sameLine, withAnswers } from '../typed-selection/parse.mts';
import type { Command, Kind, Layer, NamingAnswer, Typed } from '../typed-selection/types.mts';
import { AREA_ASK, EMIT_RE, MARKER, MAX_DENIALS, SHELL_ROW_RE, SLASH_RE, TABLE_RE } from './constants.mts';
import type { Denial } from './denials.mts';
import { installerCalls } from './installer-call.mts';
import { selectionCalls, type SelectionCall } from './selection-call.mts';
import { layerTableState } from './state.mts';
import { resultText } from './transcript.mts';
import { ACCEPTED_FLAG, ASKED_COUNT_RE, NAMES_LIMIT, APPLY_FINAL_RE, APPLY_PLAN_RE, BACK_ROWS_MB, BARE_INSTALLER, CONSENT_WALKS, DROP_VALUE_RE, DROP_WORD, FOR_FLAG, KEEP_PARKED_RE, MARK_NEEDLES, NAMES_INSTALLER, NO_VALVE, PLUGIN_UNINSTALL, REMOVE_ASK, REMOVE_COUNT_RE, REMOVE_PICK, SHELL_WORD_RE, SELECTION_FLAG, UNINSTALL_WORD, WALK_END, WORDS_FLAG } from './typed-constants.mts';
import type { Block, Row } from './types.mts';

type Writer = Exclude<Command, 'status'>;
interface Question { question: string; options: Option[] }
/** One call or ask since the typed row. `answers` is the ask's own record; an ask without one frees nothing. */
interface Step { command: string; result: string | null; failed: boolean; typed: boolean; questions: Question[]; answers: Record<string, string> | null }
/** The newest typed setup command, the words after its name and the steps since; a compaction between them changes nothing. */
export interface TypedWalk { command: Writer; words: string; steps: Step[]; far?: boolean }
/** `asked`, `dropped` and `taken`: the rows the result's `ask takes`, `drop` and `takes` lines name. */
interface Run { at: number; asks: number | null; settled: string; asked: string[]; dropped: string[]; taken: string[]; accepted: boolean; selection: boolean }
export interface TypedState
{
  command: Writer;
  /** The line after its naming answers; null for one that does not parse. */
  line: Typed[] | null;
  loose: Set<string>;
  /** 'Walk the areas instead', the area ask, a line left with no name, or `settled: none`: the walk is an untyped one from there. */
  ended: boolean;
  /** The newest call that ran, and the place of the newest one that opened an ask. */
  newest: Run | null;
  openedAt: number;
  /** A row the user was asked about and did not agree to is still in play: the newest printed result asks it, or prints it as dropped. */
  takesOpen: boolean;
  /** The `ask takes:` rows of the newest result that asked anything. */
  takesAsked: string[];
  /** 'Walk the areas instead' was picked: the line and its consents are gone. */
  walked: boolean;
  /** The layers no table and no ask is owed for. */
  settled: Set<Layer>;
  owesNoAsk: boolean;
  steps: Step[];
  /** The typed row stands further back than the rows that are read: no step of the walk is seen. */
  far: boolean;
}

const wordsAfter = (text: string): string => {
  const tagged = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
  return (tagged ? tagged[1] ?? '' : text.replace(CONSENT_WALKS, '')).trim();
};
// A transcript is another program's file: a field of any other shape than the one read here says nothing, so it frees nothing.
const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
const fieldsOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const answersOf = (row: Row): Record<string, string> | null => {
  const answers = Object.entries(fieldsOf(fieldsOf(row.toolUseResult).answers)).filter((e): e is [string, string] => typeof e[1] === 'string');
  return answers.length > 0 ? Object.fromEntries(answers) : null;
};
const questionsOf = (input: unknown): Question[] => listOf(fieldsOf(input).questions).map(fieldsOf).flatMap((q) => {
  const options = listOf(q.options).map(fieldsOf).map((o) => ({ label: textOf(o.label), description: textOf(o.description) }));
  return textOf(q.question) !== '' && options.length > 0 && options.every((o) => o.label !== '') ? [{ question: textOf(q.question), options }] : [];
});

// A row the user typed, as text; null for any other row.
const typedText = (o: Row): string | null => {
  const content = o.message?.content;
  return o.type === 'user' && typeof content === 'string' && !layerTableState.harnessPrompt(content) && !SHELL_ROW_RE.test(content) ? content : null;
};
/** Whether a transcript line opens a typed walk or ends one, null for every other line. */
export function markOf(line: string): 'walk' | 'end' | null {
  if (!MARK_NEEDLES.some((needle) => line.includes(needle))) return null;
  let o: Row;
  try { o = JSON.parse(line); } catch { return null; }
  if (!o || o.isCompactSummary || o.isMeta) return null;
  const content = typedText(o);
  if (content === null) return null;
  return CONSENT_WALKS.test(content) ? 'walk' : WALK_END.test(content) ? 'end' : null;
}
/** The walk of a typed row that stands past the rows bound: its command and words, and no step. */
export function farWalk(line: string): TypedWalk | null {
  const walk = markOf(line) === 'walk' ? typedWalk([line]) : null;
  return walk && { ...walk, far: true };
}

export function typedWalk(rs: string[]): TypedWalk | null {
  const rows: Row[] = [];
  let walk: { command: Writer; words: string } | null = null;
  for (let i = rs.length - 1; i >= 0 && !walk; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    if (!o || o.isCompactSummary || o.isMeta) continue;
    const content = o.message?.content;
    if (o.type !== 'user' || typeof content !== 'string') { rows.unshift(o); continue; }
    const text = typedText(o);
    if (text === null) continue;
    const m = CONSENT_WALKS.exec(text);
    if (m) walk = { command: m[1] as Writer, words: wordsAfter(text) };
    else if (WALK_END.test(text)) return null;
    else if (!SLASH_RE.test(text)) rows.unshift(o);
  }
  if (!walk) return null;
  // Fail closed: rows that cannot be read leave the line with no call and no answer, which holds every writing step.
  try { return { ...walk, steps: stepsOf(rows) }; }
  catch { return { ...walk, steps: [] }; }
}

function stepsOf(rows: Row[]): Step[] {
  const steps: Step[] = [];
  const at = new Map<string, Step>();
  for (const o of rows) {
    const content = o.message?.content;
    const blank: Step = { command: '', result: null, failed: false, typed: false, questions: [], answers: null };
    if (typeof content === 'string') { if (o.type === 'user') steps.push({ ...blank, typed: true }); continue; }
    for (const b of (Array.isArray(content) ? content : []) as (Block | null)[]) {
      if (!b) continue;
      if (o.type === 'assistant' && b.type === 'tool_use' && b.id !== layerTableState.ownId) {
        const step: Step = { ...blank, command: b.name === 'Bash' ? textOf(fieldsOf(b.input).command) : '', questions: b.name === 'AskUserQuestion' ? questionsOf(b.input) : [] };
        steps.push(step);
        at.set(b.id, step);
      }
      const step = o.type === 'user' && b.type === 'tool_result' ? at.get(b.tool_use_id) : undefined;
      if (!step) continue;
      step.result = resultText(b.content);
      step.failed = Boolean(b.is_error);
      step.answers = step.failed || step.result === '' ? null : answersOf(o);
    }
  }
  return steps;
}

const held = (s: Step): boolean => (s.result ?? '').includes(MARKER);
const answered = (s: Step): boolean => s.answers !== null && !held(s) && !layerTableState.askTimedOut(s.result ?? '');
/** Each answered question of a step: its text, the chosen label or typed text, and its options. */
const picksOf = (s: Step) => (answered(s) ? s.questions.flatMap((q) => { const a = s.answers?.[q.question]; return a === undefined ? [] : [{ ...q, answer: a }]; }) : []);

/** The newest answer to a question that is one of its options, with the question put; null with none. A text beside the options is no answer. */
const pickOf = (steps: Step[], question: RegExp) =>
  steps.flatMap(picksOf).filter((p) => question.test(p.question)).map((p) => ({ question: p.question, option: optionOf(p.options, p.answer) })).findLast((p) => Boolean(p.option)) ?? null;
const optionPicked = (steps: Step[], question: RegExp): string | null => pickOf(steps, question)?.option?.label ?? null;

/** The rows whose names stand neither in the question nor in the picked option; none where a list past the bound is told by its number. */
function unnamedIn(rows: string[], pick: NonNullable<ReturnType<typeof pickOf>>): string[] {
  const count = ASKED_COUNT_RE.exec(pick.question);
  if (rows.length > NAMES_LIMIT && Number(count?.[1] ?? count?.[2]) === rows.length) return [];
  const said = `${pick.question} ${pick.option?.label ?? ''} ${pick.option?.description ?? ''}`;
  return rows.filter((row) => !new RegExp(`(?<![\\w-])${row.slice(row.indexOf(' ') + 1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(said));
}

// The naming asks that have an answer, each with its newest one, by the reader the walk's own call uses (typed-selection/answer.mts).
// 'Stop here' leaves the name in the line, so its question stays open and nothing is written.
function namingAnswers(steps: Step[], catalog: Catalog): { answers: NamingAnswer[]; walked: boolean } {
  const read = new Map<string, NamingAnswer['picks'] | 'walk' | 'stop'>();
  for (const { question, answer, options } of steps.flatMap(picksOf)) {
    const unknown = TYPED_ASK.unknown.exec(question)?.[1]?.toLowerCase();
    const two = /^\s*Two layers hold (\S+): ([a-z]+) and ([a-z]+)\. /.exec(question);
    const asked = unknown ?? two?.[1]?.toLowerCase();
    if (asked === undefined) continue;
    const layers = unknown === undefined ? [two?.[2], two?.[3]].flatMap((w) => LAYER_WORDS[w ?? ''] ?? []) : [];
    const picks = readNaming({ asked, layers, options }, answer, catalog);
    if (picks !== null) read.set(asked, picks);
  }
  return { answers: [...read].flatMap(([asked, picks]) => (typeof picks === 'string' ? [] : [{ asked, picks }])), walked: [...read.values()].includes('walk') };
}

const valuesOf = (call: SelectionCall, flag: string): (string | null)[] => call.given.filter((g) => g.flag === flag).map((g) => g.value);
const forCommand = (call: SelectionCall, command: Writer): boolean => valuesOf(call, FOR_FLAG).length > 0 && valuesOf(call, FOR_FLAG).every((v) => v === command);
/** The one call of the line a command holds, where the gate can read all of it and it is for the typed command. */
function lineCall(cmd: string, command: Writer): SelectionCall | null {
  const { calls, loose } = selectionCalls(cmd);
  const [call, ...more] = calls.filter((c) => !c.answer);
  return call && more.length === 0 && !loose && calls.every((c) => c.readable) && forCommand(call, command) && valuesOf(call, WORDS_FLAG).length > 0 ? call : null;
}

// The rows a kind of line names: `<category> <name>`, less what follows a dash.
const rowsOn = (result: string, line: string): string[] => [...result.matchAll(new RegExp(`^${line}: (.+?)(?: - .*)?\\s*$`, 'gm'))].map((m) => m[1] ?? '');

const runOf = (s: Step, call: SelectionCall, at: number): Run => {
  const result = s.failed ? '' : s.result ?? '';
  const asks = /^asks: (\d+)\s*$/m.exec(result)?.[1];
  return { at, asks: asks === undefined ? null : Number(asks), settled: /^settled: (.*)$/m.exec(s.result ?? '')?.[1]?.trim() ?? '',
    asked: rowsOn(result, 'ask takes'), dropped: rowsOn(result, 'drop'), taken: rowsOn(result, 'takes'), accepted: call.paths.has(ACCEPTED_FLAG), selection: call.paths.has(SELECTION_FLAG) };
};

/** The state of a typed walk. `catalog` null is one that cannot be read: it settles no layer, and the consent hold stands all the same. */
export function typedState(walk: TypedWalk, catalog: Catalog | null): TypedState {
  const { command, steps } = walk;
  const out: TypedState = { command, line: null, loose: new Set(), ended: false, newest: null, openedAt: -1, takesOpen: false, takesAsked: [], walked: false, settled: new Set(), owesNoAsk: false, steps, far: walk.far === true };
  const parsed = parse(walk.words, command);
  if (parsed.kind !== 'change') return out;
  const { answers, walked } = namingAnswers(steps, catalog ?? new Map());
  out.line = withAnswers(parsed.typed, answers);
  for (const a of answers) for (const p of a.picks) if (p.layer === null) out.loose.add(p.name);
  const runs = steps.flatMap((s, at) => {
    const call = s.failed && held(s) ? null : lineCall(s.command, command);
    return call ? [runOf(s, call, at)] : [];
  });
  out.newest = runs.at(-1) ?? null;
  out.walked = walked;
  const printed = runs.findLast((r) => r.asks !== null);
  const asked = new Set(runs.flatMap((r) => r.asked));
  const agreed = ANSWER.takes.agreed.test(optionPicked(steps, TYPED_ASK.takes) ?? '');
  out.takesOpen = printed !== undefined && (printed.asked.length > 0 || (!agreed && printed.dropped.some((row) => asked.has(row))));
  const opened = runs.findLast((r) => (r.asks ?? 0) > 0);
  out.openedAt = opened?.at ?? -1;
  out.takesAsked = opened?.asked ?? [];
  out.ended = walked || steps.flatMap(picksOf).some((p) => AREA_ASK.test(p.question)) || out.line.length === 0 || (out.newest?.asks === 0 && out.newest.settled === 'none');
  if (out.ended || !catalog) return out;
  const named = new Set(out.line.flatMap((t) => { const at = place(t, catalog); return 'placed' in at ? [at.placed.layer] : t.layer !== null ? [t.layer] : []; }));
  out.owesNoAsk = command === 'configure' && named.size > 0;
  // The script's own word only narrows: a refusal that emptied a layer makes it owed again.
  const last = runs.findLast((r) => r.asks === 0);
  if (last) out.settled = new Set(LAYER_ORDER.filter((l) => named.has(l) && last.settled.split(/,\s*/).includes(l)));
  return out;
}

const segments = (cmd: string): string[] => cmd.replace(/\\\r?\n/g, ' ').split(/&&|\|\||[;|\n]/);
/** A command that names the installer and holds `--drop`, however its path or its verb is written - a flag spelled in pieces included, as the shell joins it. */
export const dropsBy = (cmd: string): boolean => NAMES_INSTALLER.test(cmd) && DROP_WORD.test(unquoted(cmd.replace(/\\\r?\n/g, '')));
const writes = (cmd: string, command: Writer): boolean => dropsBy(cmd) || installerCalls(cmd).some((c) => c.verb !== null && !c.printPlan)
  || segments(cmd).some((s) => EMIT_RE.test(s) || APPLY_PLAN_RE.test(s) || (command === 'validate' && APPLY_FINAL_RE.test(s)));

/** The seed's whole uninstall where words were typed after the command's name, whatever they say and whatever was answered. On a typed
 *  `uninstall` line any command that names the installer and holds the word is one, however its path or its verb is written. */
export function wholeUninstall(walk: TypedWalk, cmd: string): Denial | null {
  if (walk.words === '') return null;
  // The installer called by its bare name, from its own folder, is read as the plain form is.
  const verb = installerCalls(cmd.replace(BARE_INSTALLER, '$1install/')).some((c) => c.verb === 'uninstall');
  if (!verb && !(walk.command === 'uninstall' && NAMES_INSTALLER.test(cmd) && UNINSTALL_WORD.test(cmd))) return null;
  if (walk.far) return PAST_BOUND;
  // The only `uninstall` of the command is the plugin's own: the two calls are to be run apart.
  return !verb && !UNINSTALL_WORD.test(cmd.replace(PLUGIN_UNINSTALL, '')) ? JOINED_UNINSTALL : WHOLE_UNINSTALL;
}

/** The next step of a typed walk, or null where it may run. */
export function typedStep(state: TypedState, cmd: string): Denial | null {
  const { command, line, steps, newest } = state;
  if (line === null) return null;
  // A walk that ended holds no writing step; its consents stay held unless 'Walk the areas instead' was picked.
  const over = state.ended && command !== 'uninstall';
  if (over && state.walked) return null;
  const { calls, loose } = selectionCalls(cmd);
  if (state.far && (calls.length > 0 || loose || (!over && writes(cmd, command)))) return PAST_BOUND;
  const lastAnswer = steps.findLastIndex((s) => s.typed || answered(s));
  const spent = (kind: string): boolean => steps.slice(lastAnswer + 1).filter((s) => (s.result ?? '').includes(`${MARKER}: ${kind}`)).length >= MAX_DENIALS;
  const freed = (kind: Kind, side: 'agreed' | 'refused'): boolean =>
    state.openedAt >= 0 && ANSWER[kind][side].test(optionPicked(steps.slice(state.openedAt + 1), TYPED_ASK[kind]) ?? '');
  // A consent the gate cannot read is none, and has no valve: the script would keep it in typed.json.
  for (const { flag, value } of calls.flatMap((c) => c.given)) {
    if (flag !== '--agreed' && flag !== '--refused') continue;
    const side = flag === '--agreed' ? 'agreed' : 'refused';
    const kind = KINDS.find((k) => k === value);
    if (!kind) return noAnswer(side, 'unread', true);
    if (freed(kind, side)) {
      // The yes is for the rows the run printed, so the question it answered holds them.
      const pick = kind === 'takes' && side === 'agreed' ? pickOf(steps.slice(state.openedAt + 1), TYPED_ASK.takes) : null;
      const missing = pick ? unnamedIn(state.takesAsked, pick) : [];
      if (missing.length > 0) return unnamedTakes(missing);
      continue;
    }
    const lasting = side === 'agreed' && kind === 'takes';
    if (lasting || !spent(`no answer for --${side} ${kind}`)) return noAnswer(side, kind, lasting);
  }
  if (loose || calls.some((c) => !c.readable)) return UNREADABLE;
  for (const call of calls) {
    if (call.answer) continue;
    if (!forCommand(call, command)) return OTHER_COMMAND;
    if (over) continue;
    for (const words of valuesOf(call, WORDS_FLAG)) {
      const read = parse(words ?? '', command);
      if ((read.kind !== 'change' || !sameLine(line, read.typed, state.loose)) && !spent('the typed words changed')) return WORDS_CHANGED;
    }
  }
  if (over || !writes(cmd, command)) return null;
  const table = steps.findLastIndex((s) => TABLE_RE.test(s.command));
  const need = command === 'validate' || command === 'update' ? ACCEPTED_FLAG : command === 'init' && table >= 0 ? SELECTION_FLAG : null;
  const counts = !state.takesOpen && newest !== null && newest.asks === 0 && (need === null || (need === ACCEPTED_FLAG ? newest.accepted : newest.selection && newest.at > table));
  if (!counts) {
    // A drop the user has not agreed to, and the installer's own `--drop`: no valve for either.
    const lasting = state.takesOpen ? ' A row of an \'ask takes\' line has no agreeing answer.' : dropsBy(cmd) ? ' The command drops items.' : '';
    if (command === 'uninstall' && !lasting && spent('the typed line is not settled')) return NOT_CONFIRMED;
    if (lasting || !spent('the typed line is not settled')) return notSettled(need, lasting);
  }
  const since = steps.slice((newest?.at ?? steps.length) + 1);
  if (command === 'uninstall') return removalStep(since, newest, cmd);
  // A typed configure walks no layer, so its drops are the printed ones too. update, init and validate drop rows their walk picked.
  return command === 'configure' ? unnamedDrop(since, [...(newest?.dropped ?? [])], cmd, CONFIGURE_ROWS) : null;
}

/** The denial's words for one command: what was not confirmed, what to do next and the route. */
interface RowsText { head: string; next: string; route: string; branch: string }
const UNINSTALL_ROWS: RowsText = {
  head: 'the removal is not confirmed', next: 'Put the question again with each of them',
  route: 'put the \'Remove <n> items from this project?\' question of uninstall.md with every drop: and takes: row, and pass --drop for those rows alone', branch: 'typed uninstall',
};
const CONFIGURE_ROWS: RowsText = {
  head: 'the drop is not confirmed', next: 'The typed line drops these alone',
  route: 'pass --drop for the drop: rows of the newest typed-selection.js result alone', branch: 'typed line',
};

/** A `--drop` that names no row of the result and no plugin the plan keeps parked. */
function unnamedDrop(since: Step[], rows: string[], cmd: string, says: RowsText): Denial | null {
  if (!dropsBy(cmd)) return null;
  const parked = since.filter((s) => !s.failed && !held(s) && APPLY_PLAN_RE.test(s.command)).flatMap((s) => [...(s.result ?? '').matchAll(KEEP_PARKED_RE)].map((m) => m[1] ?? ''));
  const extra = dropped(cmd).find((v) => !rows.includes(v) && !parked.includes(v));
  return extra === undefined ? null : unconfirmedRows(`--drop '${extra}' names no row the newest result dropped`, rows, says);
}

/** A typed uninstall's writing step: the yes is for the rows the newest result printed, in number, and each `--drop` is one of them. */
function removalStep(since: Step[], newest: Run | null, cmd: string): Denial | null {
  const pick = pickOf(since, REMOVE_ASK);
  const picked = pick?.option?.label ?? '';
  if (!pick || !REMOVE_PICK.test(picked)) return NOT_CONFIRMED;
  const rows = [...(newest?.dropped ?? []), ...(newest?.taken ?? [])];
  if (Number(REMOVE_COUNT_RE.exec(picked)?.[1]) !== rows.length) return unconfirmedRows(`'${picked}' was picked and the newest result names ${rows.length}`, rows, UNINSTALL_ROWS);
  const missing = unnamedIn(rows, pick);
  if (missing.length > 0) return unconfirmedRows(`the question does not name ${missing.join(', ')}`, rows, UNINSTALL_ROWS);
  return unnamedDrop(since, rows, cmd, UNINSTALL_ROWS);
}

const unquoted = (word: string): string => word.replace(/\\([\s\S])|["']/g, '$1');
/** The value of each `--drop`, read twice over: in the text, which sees into a wrapper's quote, and word by word, which joins a flag spelled in pieces. */
function dropped(cmd: string): string[] {
  const joined = cmd.replace(/\\\r?\n/g, ' ');
  const inText = [...joined.matchAll(DROP_VALUE_RE)].map((m) => unquoted(m[1] ?? ''));
  const words = [...joined.matchAll(SHELL_WORD_RE)].map((m) => unquoted(m[0]));
  return [...inText, ...words.flatMap((w, i) => (w === '--drop' ? [words[i + 1] ?? ''] : w.startsWith('--drop=') ? [w.slice('--drop='.length)] : []))];
}

function unconfirmedRows(why: string, rows: string[], says: RowsText): Denial {
  return {
    text: `${MARKER}: ${says.head} - ${why}. ${says.next}: ${rows.join(', ') || 'none'}. Drop those alone, or settle the line again first. ${NO_VALVE}\n`,
    route: says.route,
    branch: says.branch,
  };
}

const CALL = 'the call of typed-change.md (`node "$TMP/repo/scripts/typed-selection.js" --for <command> --words "<the words>" ...`)';
function notSettled(need: string | null, lasting: string): Denial {
  const past = lasting ? `${lasting} ${NO_VALVE}` : '';
  const which = need === ACCEPTED_FLAG ? ' The result that counts here is the second call\'s, with `--accepted "$TMP/accepted.txt"` - an empty file where nothing was accepted.'
    : need === SELECTION_FLAG ? ' A layer was walked, so the result that counts here is the second call\'s, with `--selection "$TMP/raw.json"`, after the last layer\'s answer.' : '';
  return {
    text: `${MARKER}: the typed line is not settled - this step writes from the items the user typed, and the newest typed-selection.js result of this walk is no readable 'asks: 0'.${which} ` +
      `Run ${CALL}, its output in the result and never in a file; put the question of each 'ask' line and run it again with the answer. This step comes after 'asks: 0'.${past}\n`,
    route: `run ${CALL} until it prints 'asks: 0', then this step`,
    branch: 'typed line',
  };
}
function noAnswer(side: 'agreed' | 'refused', kind: Kind | 'unread', lasting: boolean): Denial {
  const why = kind === 'unread'
    ? `the value of --${side} is not one of the words ${KINDS.join(', ')} written out, and the gate takes no consent it cannot read`
    : `since the call that opened it, no '${kind}' question of typed-change.md was answered with its ${side === 'agreed' ? 'agreeing' : 'refusing'} option, so the user has not said it`;
  return {
    text: `${MARKER}: no answer for --${side} ${kind} - ${why}. ` +
      `Put that question in its fixed words and pass only what they pick. A flag of an earlier answer is not sent again: typed.json keeps it.${lasting ? ` ${NO_VALVE}` : ''}\n`,
    route: `put the question of typed-change.md again, in its fixed words, and pass the flag of the option the user picks`,
    branch: `typed ${kind}`,
  };
}
function unnamedTakes(missing: string[]): Denial {
  return {
    text: `${MARKER}: no answer for --agreed takes - the question you put does not name ${missing.join(', ')}, which goes with the drop, so the user has not said it. ` +
      `Put that question again with the name of each 'ask takes' row as the script prints it. ${NO_VALVE}\n`,
    route: `put the question of typed-change.md again, naming each 'ask takes' row, and pass the flag of the option the user picks`,
    branch: 'typed takes',
  };
}
const UNREADABLE: Denial = {
  text: `${MARKER}: the typed call cannot be read - every word of a typed-selection.js call is written out, in quotes where it holds a space: no variable, substitution, brace or escape in a flag or in the value of ` +
    `--for, --words, --asked and --typed, and the script's path never comes from a variable of the command. A file is one double-quoted path. A typed text with \`$\` or a backtick goes in single quotes. ${NO_VALVE}\n`,
  route: 'run the call of typed-change.md as written there, one call in the command, its words written out',
  branch: 'typed call',
};
const OTHER_COMMAND: Denial = {
  text: `${MARKER}: the typed call names another command - --for is the command the user typed, written out. ${NO_VALVE}\n`,
  route: 'run the call of typed-change.md with --for set to the command the user typed',
  branch: 'typed for',
};
/** A walk whose typed row stands past the rows that are read: one route, since no later call or answer is seen. */
const PAST_BOUND: Denial = {
  text: `${MARKER}: clear the session and type the line again - the typed command stands more than ${BACK_ROWS_MB} MB back in the transcript, past what is read, so no later step or answer counts. ${NO_VALVE}\n`,
  route: 'clear the session and type the line again',
  branch: 'typed line',
};
const JOINED_UNINSTALL: Denial = {
  text: `${MARKER}: one command joins the installer call and a plugin uninstall - on a typed uninstall line the gate takes the word for the whole uninstall there. Run the installer call alone, then run \`claude plugin uninstall\` as a call of its own. ${NO_VALVE}\n`,
  route: 'run the installer call alone, then `claude plugin uninstall` as a call of its own',
  branch: 'whole uninstall',
};
/** The uninstall or drop of a walk whose typed row was not found within the bound of the look back. */
export const UNFOUND: Denial = {
  text: `${MARKER}: the typed line is not settled - the transcript is past what is read back for the typed command, so nothing shows that the user's line settles this removal. Clear the session and type the command again. ${NO_VALVE}\n`,
  route: 'clear the session and type the setup command again',
  branch: 'typed line',
};
const WORDS_CHANGED: Denial = {
  text: `${MARKER}: the typed words changed - --words holds another list than the user typed. Send the words after the command's name as typed; only an answered 'No item is named' or 'Two layers hold' question ` +
    `changes them: the asked name goes out of its list, and the picked row is a group of its own at the end, such as 'add csharp skill'.\n`,
  route: 'send the words after the command\'s name as the user typed them, changed by the answered naming questions alone',
  branch: 'typed words',
};
const NOT_CONFIRMED: Denial = {
  text: `${MARKER}: the removal is not confirmed - nothing is removed before the user picks 'Remove these <n>' on the 'Remove <n> items from this project?' question of uninstall.md, put after the newest 'asks: 0'. ` +
    `Put it now, or again where they typed something else; 'Keep them' ends the run with nothing changed. ${NO_VALVE}\n`,
  route: 'put the \'Remove <n> items from this project?\' question of uninstall.md, and go on only on \'Remove these <n>\'',
  branch: 'typed uninstall',
};
const WHOLE_UNINSTALL: Denial = {
  text: `${MARKER}: a line with words never runs the whole uninstall - \`alfred-code.js uninstall\` removes the stack, and the user typed items. The named items go through steps 10 and 11 of the snapshot's references/apply-selection.md ` +
    `(\`apply-plan.js check\`, \`apply-plan.js plan\`, the \`run:\` line it prints). For the whole stack the user types /alfred-code:uninstall with nothing after it. ${NO_VALVE}\n`,
  route: 'remove the named items through steps 10 and 11 of the snapshot\'s references/apply-selection.md; the whole stack goes only on a bare /alfred-code:uninstall',
  branch: 'whole uninstall',
};
