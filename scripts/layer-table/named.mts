// named.mts - whether a question of validate's walk carries the rows it asks about, where no table of them is judged after it.
// Pure: the ask's input and the catalog's names in, a yes or no out.
import { AUDIT_ROWS_NAMED, KIND_AND_NAME, OWN_QUESTIONS, RECOMMENDED_TAIL, ROUND_COUNT, ROUND_HEADER, ROW_OF_A_LAYER } from './constants.mts';
import { isTypedAsk } from './paste.mts';
import { layersAsked } from './transcript.mts';
import type { ToolInput } from './types.mts';

// A row is named by a state word before the item (the user's own items are in no catalog), or by a catalog item's name in the
// question or an option. A one-word name ('typescript', 'npm') is also an everyday word, so it counts only after a word for its
// kind or as a whole option. A layer's or the environment's round, a typed line's ask and the own-copies question carry their
// own rows or count them over a table, so they are left alone - a round in any wording, known by its counts or its header.
export function namesNoRow(input: ToolInput | undefined, names: { has: (name: string) => boolean }): boolean {
  const questions = Array.isArray(input?.questions) ? input.questions : [];
  if (!questions.length || isTypedAsk(input) || layersAsked(input).length) return false;
  if (questions.some((q) => ROUND_HEADER.test(String(q?.header ?? '')) || [OWN_QUESTIONS, ROUND_COUNT].some((re) => re.test(String(q?.question ?? ''))))) return false;
  const labels = questions.flatMap((q) => (q?.options ?? []).map((o) => String(o?.label ?? '')));
  const said = [...questions.map((q) => String(q?.question ?? '')), ...labels].join('\n');
  if (AUDIT_ROWS_NAMED.test(said) || ROW_OF_A_LAYER.test(said)) return false;
  return !said.split(/[^\w-]+/).some((word) => word.includes('-') && names.has(word))
    && !labels.some((label) => names.has(label.replace(RECOMMENDED_TAIL, '').trim()))
    && ![...said.matchAll(KIND_AND_NAME)].some((m) => names.has(m[1] ?? ''));
}
