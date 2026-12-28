// named.mts - whether a question of validate's walk carries the rows it asks about, where no table of them is judged after it.
// Pure: the ask's input and the catalog's names in, a yes or no out.
import { AUDIT_ROWS_NAMED, OWN_QUESTIONS, ROW_OF_A_LAYER } from './constants.mts';
import { isTypedAsk } from './paste.mts';
import { layersAsked } from './transcript.mts';
import type { ToolInput } from './types.mts';

// A row is named by a catalog item's name, in the question or an option, or by a state word before the item (the user's own
// items are in no catalog). A layer's consent round, a typed line's ask, the environment round and the own-copies question
// carry their own rows or count them over a table, so they are left alone.
export function namesNoRow(input: ToolInput | undefined, names: { has: (name: string) => boolean }): boolean {
  const questions = Array.isArray(input?.questions) ? input.questions : [];
  if (!questions.length || isTypedAsk(input) || layersAsked(input).length) return false;
  if (questions.some((q) => OWN_QUESTIONS.test(String(q?.question ?? '')))) return false;
  const said = questions.flatMap((q) => [String(q?.question ?? ''), ...(q?.options ?? []).map((o) => String(o?.label ?? ''))]).join('\n');
  return !AUDIT_ROWS_NAMED.test(said) && !ROW_OF_A_LAYER.test(said) && !said.split(/[^\w-]+/).some((word) => names.has(word));
}
