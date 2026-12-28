// denials.mts - what the layer-table gate says when it blocks before a call runs: a walk's next step while a layer has no answered ask or never ran, a layer's ask whose table never ran, and configure step 1's ask without its inventory.
// Pure: the walk so far in, a denial or null out.
import { LAYER_ORDER } from '../typed-selection/constants.mts';
import { EMIT_RE, INSTALL_RE, MARKER, MAX_DENIALS, ORDER, TABLE_RE } from './constants.mts';
import type { TypedState } from './typed.mts';
import type { Walk } from './types.mts';
import { answeredAsk } from './walk.mts';

// `text` is the block's own text, `route` the next step a prompt names, `branch` the row's detail.
export interface Denial
{
  text: string;
  route: string;
  branch: string;
}
interface Progress
{
  ran: Set<string>;
  last: { layer: string; at: number } | null;
  answeredAt: number;
}

function progressOf(w: Walk): Progress {
  const out: Progress = { ran: new Set(), last: null, answeredAt: -1 };
  for (const [at, b] of w.uses.entries()) {
    if (b.typed || answeredAsk(w, b)) out.answeredAt = at;
    const layer = TABLE_RE.exec(String((b.input && b.input.command) || ''))?.[1]?.toLowerCase();
    if (layer !== undefined) { out.last = { layer, at }; out.ran.add(layer); }
  }
  return out;
}

// The walk's next step, judged against the walk so far: the latest layer table needs an answered ask after it, and init's
// walk needs every earlier layer's table to have run. Each has its own valve of MAX_DENIALS since the last answer. A typed line
// (typed.mts) answers its layers: a settled one owes no table and no ask, and a typed configure owes no layer ask at all.
export function nextStep(w: Walk, cmd: string, typed: Pick<TypedState, 'settled' | 'owesNoAsk'> = { settled: new Set(), owesNoAsk: false }): Denial | null {
  const { ran, last, answeredAt } = progressOf(w);
  const settled = (layer: string): boolean => LAYER_ORDER.some((l) => l === layer && typed.settled.has(l));
  const denied = (kind: string) => w.uses.slice(answeredAt + 1).filter((b) => !b.typed && b.id in w.results && (w.results[b.id] ?? '').includes(`${MARKER}: ${kind}`)).length;
  const nextLayer = TABLE_RE.exec(cmd)?.[1]?.toLowerCase();
  if (last && !typed.owesNoAsk && !settled(last.layer) && answeredAt < last.at && nextLayer !== last.layer && denied(`the ${last.layer} ask never happened`) < MAX_DENIALS) return askNeverHappened(last.layer);
  if (w.walk !== 'init' || w.compacted) return null;
  const upTo = nextLayer ? ORDER.indexOf(nextLayer) : (EMIT_RE.test(cmd) || INSTALL_RE.test(cmd)) ? ORDER.length : -1;
  const missing = ORDER.slice(0, Math.max(upTo, 0)).filter((l) => !ran.has(l) && !settled(l));
  return missing.length && denied('layers never walked') < MAX_DENIALS ? layersNeverWalked(missing) : null;
}

function askNeverHappened(layer: string): Denial {
  const title = (layer[0] ?? '').toUpperCase() + layer.slice(1);
  return {
    text: `${MARKER}: the ${layer} ask never happened - the ${layer} table ran, but no answered question ` +
      `followed it, and the user decides every layer (auto mode included). Do not move on: send ONE message - the step ` +
      `banner, the table output byte-for-byte inside a fenced code block (it is already in your context; do not re-run ` +
      `it), then the layer's selection ask from walk.md ('${title}: ...' fresh, 'Add to / Drop from the installed ` +
      `${layer}?' in configure). Only after the answer, run this step.\n`,
    route: 'send ONE message - the step banner, the table output byte-for-byte in a fenced code block, then the layer\'s selection ask from walk.md',
    branch: `${layer} ask`,
  };
}

function layersNeverWalked(missing: string[]): Denial {
  return {
    text: `${MARKER}: layers never walked - init walks all five layers in order (rules, agents, skills, hooks, ` +
      `plugins), and the ${missing.join(', ')} table${missing.length > 1 ? 's' : ''} never ran. Walk each missing layer ` +
      `first (walk.md, its three beats): \`node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ` +
      `${missing[0]} ...\` with the walk's other flags, never redirected and never a table of your own (a \`node -e\` ` +
      `script or a hand-written list is no table), its output pasted in a fenced code block, then the layer's ask.\n`,
    route: `walk each missing layer first (walk.md): node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${missing[0]} - with the walk's other flags, never redirected`,
    branch: 'layers never walked',
  };
}

// Validate's question after its audit rows: they are on screen or empty, and a judgment the model made of them is not.
export const QUESTION_NAMES_NO_ROW = 'the question names no row';
export const NAMES_NO_ROW: Denial = {
  text: `${MARKER}: ${QUESTION_NAMES_NO_ROW} - the user sees the question and its options, never your own table. Send this ` +
    `ask again with each row it asks about written into the question, as 'JUDGMENT-DROP: skill <name> - <citation>. Drop ` +
    `it?' (or 'JUDGMENT-ADD: ...'). A question about something else: send it again after the judgment questions, or name ` +
    `the row it is about.\n`,
  route: 'send the ask again with each row it asks about in the question: \'JUDGMENT-DROP: skill <name> - <citation>. Drop it?\'; a question about something else: send it again after the judgment questions, or name the row it is about',
  branch: 'question names no row',
};

// A layer's selection ask whose table never ran since the typed prompt.
export function tableNeverRan(layer: string): Denial {
  return {
    text: `${MARKER}: the ${layer} table never ran - this ask is the ${layer} layer's selection, and the user decides ` +
      `from the layer's WHOLE catalog. Run \`node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer}\` ` +
      `with the walk's other flags (walk.md, per layer beat 2), never redirected, then send ONE message: the step banner, ` +
      `its output byte-for-byte inside a fenced code block, then this same ask.\n`,
    route: `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer}, with the walk's other flags, never redirected`,
    branch: `${layer} table`,
  };
}

// Configure step 1's closing ask with no inventory table since the typed prompt.
export const INVENTORY_NEVER_RAN: Denial = {
  text: `${MARKER}: the install inventory never ran - this is step 1's closing ask, and the user decides it from the ` +
    `inventory table. Run \`node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json"\` (after the ` +
    `step-1 read-back), then send ONE message: the step banner, its output byte-for-byte inside a fenced code block, ` +
    `the update-preview line, then this same ask.\n`,
  route: 'node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json", then send the step banner, its output in a fenced code block and this same ask',
  branch: 'install inventory',
};
