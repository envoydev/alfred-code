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
import { layerTableState } from './state.mts';
import { resultText } from './transcript.mts';
import { ACCEPTED_FLAG, APPLY_FINAL_RE, APPLY_PLAN_RE, CONSENT_FLAG_RE, CONSENT_WALKS, NO_VALVE, REMOVE_ASK, REMOVE_PICK, SELECTION_FLAG, TYPED_CALL_RE, WALK_END, WORDS_FLAG, WORDS_RE } from './typed-constants.mts';
import type { Block, Row } from './types.mts';

type Writer = Exclude<Command, 'status'>;
interface Question { question: string; options: Option[] }
/** One call or ask since the typed row. `answers` is the ask's own record; an ask without one frees nothing. */
interface Step { command: string; result: string | null; failed: boolean; typed: boolean; questions: Question[]; answers: Record<string, string> | null }
/** The newest typed setup command, the words after its name and the steps since; a compaction between them changes nothing. */
export interface TypedWalk { command: Writer; words: string; steps: Step[] }
interface Run { at: number; asks: number | null; settled: string; accepted: boolean; selection: boolean }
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
  /** The layers no table and no ask is owed for. */
  settled: Set<Layer>;
  owesNoAsk: boolean;
  steps: Step[];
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

export function typedWalk(rs: string[]): TypedWalk | null {
  const rows: Row[] = [];
  let walk: { command: Writer; words: string } | null = null;
  for (let i = rs.length - 1; i >= 0 && !walk; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    if (!o || o.isCompactSummary || o.isMeta) continue;
    const content = o.message?.content;
    if (o.type !== 'user' || typeof content !== 'string') { rows.unshift(o); continue; }
    if (layerTableState.harnessPrompt(content) || SHELL_ROW_RE.test(content)) continue;
    const m = CONSENT_WALKS.exec(content);
    if (m) walk = { command: m[1] as Writer, words: wordsAfter(content) };
    else if (WALK_END.test(content)) return null;
    else if (!SLASH_RE.test(content)) rows.unshift(o);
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

/** The option the newest answer to a question is, among those that are one; null with none. A text beside the options is no answer. */
const optionPicked = (steps: Step[], question: RegExp): string | null =>
  steps.flatMap(picksOf).filter((p) => question.test(p.question)).map((p) => optionOf(p.options, p.answer)?.label).findLast((l) => l !== undefined) ?? null;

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

const runOf = (s: Step, at: number): Run => {
  const asks = s.failed ? null : /^asks: (\d+)\s*$/m.exec(s.result ?? '')?.[1];
  return { at, asks: asks === undefined || asks === null ? null : Number(asks), settled: /^settled: (.*)$/m.exec(s.result ?? '')?.[1]?.trim() ?? '',
    accepted: s.command.includes(ACCEPTED_FLAG), selection: s.command.includes(SELECTION_FLAG) };
};

/** The state of a typed walk. `catalog` null is one that cannot be read: it settles no layer, and the consent hold stands all the same. */
export function typedState(walk: TypedWalk, catalog: Catalog | null): TypedState {
  const { command, steps } = walk;
  const out: TypedState = { command, line: null, loose: new Set(), ended: false, newest: null, openedAt: -1, settled: new Set(), owesNoAsk: false, steps };
  const parsed = parse(walk.words, command);
  if (parsed.kind !== 'change') return out;
  const { answers, walked } = namingAnswers(steps, catalog ?? new Map());
  out.line = withAnswers(parsed.typed, answers);
  for (const a of answers) for (const p of a.picks) if (p.layer === null) out.loose.add(p.name);
  const runs = steps.flatMap((s, at) => (TYPED_CALL_RE.test(s.command) && s.command.includes(WORDS_FLAG) && !(s.failed && held(s)) ? [runOf(s, at)] : []));
  out.newest = runs.at(-1) ?? null;
  out.openedAt = runs.findLast((r) => (r.asks ?? 0) > 0)?.at ?? -1;
  out.ended = walked || steps.some((s) => s.questions.some((q) => AREA_ASK.test(q.question))) || out.line.length === 0 || (out.newest?.asks === 0 && out.newest.settled === 'none');
  if (out.ended || !catalog) return out;
  const named = new Set(out.line.flatMap((t) => { const at = place(t, catalog); return 'placed' in at ? [at.placed.layer] : t.layer !== null ? [t.layer] : []; }));
  out.owesNoAsk = command === 'configure' && named.size > 0;
  // The script's own word only narrows: a refusal that emptied a layer makes it owed again.
  const last = runs.findLast((r) => r.asks === 0);
  if (last) out.settled = new Set(LAYER_ORDER.filter((l) => named.has(l) && last.settled.split(/,\s*/).includes(l)));
  return out;
}

const segments = (cmd: string): string[] => cmd.replace(/\\\r?\n/g, ' ').split(/&&|\|\||[;|\n]/);
const writes = (cmd: string, command: Writer): boolean => installerCalls(cmd).some((c) => c.verb !== null && !c.printPlan)
  || segments(cmd).some((s) => EMIT_RE.test(s) || APPLY_PLAN_RE.test(s) || (command === 'validate' && APPLY_FINAL_RE.test(s)));

/** The seed's whole uninstall where words were typed after the command's name, whatever they say and whatever was answered. */
export const wholeUninstall = (walk: TypedWalk, cmd: string): Denial | null =>
  (walk.words !== '' && installerCalls(cmd).some((c) => c.verb === 'uninstall') ? WHOLE_UNINSTALL : null);

/** The next step of a typed walk, or null where it may run. */
export function typedStep(state: TypedState, cmd: string): Denial | null {
  const { command, line, steps, newest } = state;
  if (line === null || (state.ended && command !== 'uninstall')) return null;
  const lastAnswer = steps.findLastIndex((s) => s.typed || answered(s));
  const spent = (kind: string): boolean => steps.slice(lastAnswer + 1).filter((s) => (s.result ?? '').includes(`${MARKER}: ${kind}`)).length >= MAX_DENIALS;
  const freed = (kind: Kind, side: 'agreed' | 'refused'): boolean =>
    state.openedAt >= 0 && ANSWER[kind][side].test(optionPicked(steps.slice(state.openedAt + 1), TYPED_ASK[kind]) ?? '');
  if (TYPED_CALL_RE.test(cmd)) {
    for (const m of cmd.matchAll(CONSENT_FLAG_RE)) {
      const side = m[1] as 'agreed' | 'refused';
      const kind = KINDS.find((k) => k === m[2]);
      if (!kind || freed(kind, side)) continue;
      const lasting = side === 'agreed' && kind === 'takes';
      if (lasting || !spent(`no answer for --${side} ${kind}`)) return noAnswer(side, kind, lasting);
    }
    for (const m of cmd.matchAll(WORDS_RE)) {
      const read = parse(m[1] ?? m[2] ?? m[3] ?? '', command);
      if ((read.kind !== 'change' || !sameLine(line, read.typed, state.loose)) && !spent('the typed words changed')) return WORDS_CHANGED;
    }
  }
  if (!writes(cmd, command)) return null;
  const table = steps.findLastIndex((s) => TABLE_RE.test(s.command));
  const need = command === 'validate' || command === 'update' ? ACCEPTED_FLAG : command === 'init' && table >= 0 ? SELECTION_FLAG : null;
  const counts = newest !== null && newest.asks === 0 && (need === null || (need === ACCEPTED_FLAG ? newest.accepted : newest.selection && newest.at > table));
  if (!counts) {
    if (command === 'uninstall' && spent('the typed line is not settled')) return NOT_CONFIRMED;
    if (!spent('the typed line is not settled')) return notSettled(need);
  }
  if (command === 'uninstall' && !REMOVE_PICK.test(optionPicked(steps.slice((newest?.at ?? steps.length) + 1), REMOVE_ASK) ?? '')) return NOT_CONFIRMED;
  return null;
}

const CALL = 'the call of typed-change.md (`node "$TMP/repo/scripts/typed-selection.js" --for <command> --words "<the words>" ...`)';
function notSettled(need: string | null): Denial {
  const which = need === ACCEPTED_FLAG ? ' The result that counts here is the second call\'s, with `--accepted "$TMP/accepted.txt"` - an empty file where nothing was accepted.'
    : need === SELECTION_FLAG ? ' A layer was walked, so the result that counts here is the second call\'s, with `--selection "$TMP/raw.json"`, after the last layer\'s answer.' : '';
  return {
    text: `${MARKER}: the typed line is not settled - this step writes from the items the user typed, and the newest typed-selection.js result of this walk is no readable 'asks: 0'.${which} ` +
      `Run ${CALL}, its output in the result and never in a file; put the question of each 'ask' line and run it again with the answer. This step comes after 'asks: 0'.\n`,
    route: `run ${CALL} until it prints 'asks: 0', then this step`,
    branch: 'typed line',
  };
}
function noAnswer(side: 'agreed' | 'refused', kind: Kind, lasting: boolean): Denial {
  return {
    text: `${MARKER}: no answer for --${side} ${kind} - since the call that opened it, no '${kind}' question of typed-change.md was answered with its ${side === 'agreed' ? 'agreeing' : 'refusing'} option, so the user has not said it. ` +
      `Put that question in its fixed words and pass only what they pick. A flag of an earlier answer is not sent again: typed.json keeps it.${lasting ? ` ${NO_VALVE}` : ''}\n`,
    route: `put the '${kind}' question of typed-change.md again, in its fixed words, and pass the flag of the option the user picks`,
    branch: `typed ${kind}`,
  };
}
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
  text: `${MARKER}: a line with words never runs the whole uninstall - \`alfred-code.js uninstall\` removes the stack, and the user typed items. The named items go through steps 10 and 11 of the snapshot's configure.md ` +
    `(\`apply-plan.js check\`, \`apply-plan.js plan\`, the \`run:\` line it prints). For the whole stack the user types /alfred-code:uninstall with nothing after it. ${NO_VALVE}\n`,
  route: 'remove the named items through steps 10 and 11 of the snapshot\'s configure.md; the whole stack goes only on a bare /alfred-code:uninstall',
  branch: 'whole uninstall',
};
