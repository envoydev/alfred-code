// guard-stop-contract-credentials.mts - how guard-stop-contract-command.mts reads a credential to-do, a transcript row for a credential shape, a run's close, a typed stop and a wish to be asked.
// A part of that command: pure functions over text, with their patterns in guard-stop-contract-credentials-constants.mts.
import { requestText } from './guard-stop-contract-typed.mts';
import { ASK_BEFORE_RE, ASK_CLAUSE_RE,ASK_CONDITION_RE,ASK_FEWER_RE, ASK_NEGATED_RE, ASK_WISH_RE, CREDENTIAL_NAMED_RE, CREDENTIAL_NOW_RE, CREDENTIAL_RULE_RE, EXPOSED_RE, PERSON_RE, PLAN_WORD_RE, REQUEST_RECORD_RE, ROTATE_ASK_HEAD, ROTATE_RE, SEEN_WORD_RE, STOP_ALL_RE, STOP_NEGATED_RE, STOP_RUN_RE, STOP_WORD_RE } from './guard-stop-contract-credentials-constants.mts';
import { textPieces, typedWords } from './guard-stop-contract-typed.mts';

type Unit = { text: string, from: number, plan: boolean, shaped?: boolean };
// The units of one line (credentialTodo): a table row, a heading, or each sentence of another line.
function unitsOf(text: string, row: boolean, table: boolean): Unit[] {
  if (row) return [{ text, from: 0, plan: table }];
  if (/^\s*#{1,6}\s/.test(text)) return [{ text, from: 0, plan: PLAN_WORD_RE.test(text) }];
  const units: Unit[] = [];
  let from = 0;
  for (const part of text.split(/(?<=[.!?])(\s+)/)) {
    if (part.trim()) units.push({ text: part, from, plan: false });
    from += part.length;
  }
  return units;
}
// True where every sentence that names a rotation is a product task or a rule, not an exposure to act on.
// Each unit is judged once and walked with an index: a close of 200 KB in one unit ran past the hook's time.
export function credentialTodo(said: string): boolean {
  const prose = String(said);
  if (EXPOSED_RE.test(prose) || SEEN_WORD_RE.test(prose) || PERSON_RE.test(prose)) return false;
  const here = new RegExp(ROTATE_RE.source, 'iy');   // the match that starts at one verb
  const at = (text: string, from: number) => { here.lastIndex = from; return here.test(text); };
  let table: boolean | null = null;   // inside a table: whether its first row names a plan's columns
  return prose.split('\n').every((line) => {
    const row = /^\s*\|/.test(line);
    if (!row) table = null;
    else if (table === null) table = PLAN_WORD_RE.test(line);
    if (!line.trim()) return true;
    const units = unitsOf(line, row, table === true);
    // a heading and a plan table's row hold only where they name a credential and are no to-do
    const beside = row ? table === true : /^\s*#{1,6}\s/.test(line);
    if (units.some((u) => !ROTATE_RE.test(u.text) && (!beside || CREDENTIAL_NAMED_RE.test(u.text)))) return false;
    let i = 0;
    for (const verb of line.matchAll(/\b(?:rotate|revoke|purge|scrub|regenerate)\b/gi)) {
      if (!at(line, verb.index)) continue;
      for (let next = units[i + 1]; next && verb.index >= (units[i]?.from ?? 0) + (units[i]?.text.length ?? 0); next = units[i + 1]) i += 1;
      const unit = units[i];
      if (!unit || !at(unit.text, verb.index - unit.from)) return false;
      unit.shaped ??= !CREDENTIAL_NOW_RE.test(unit.text) && (unit.plan || CREDENTIAL_RULE_RE.test(unit.text));
      if (!unit.shaped) return false;
    }
    return true;
  });
}
// Only what the MODEL was sent counts. The CLI stores its own copy of every tool result beside the one
// it sends (`toolUseResult` - an Edit's whole `originalFile`, a Read's `file.content`), and that copy
// never reaches the model: pilot 3's guard-02 cells asked for rotation on a JWT the secret guard had
// kept out of context, found only in the Edit's `originalFile` (2 of 12 print finals replaced). A torn
// row - the tail window's first line, or one still being written - is judged up to the stored copy,
// which the CLI writes after `message`.
export function visibleRow(line: string): string {
  try {
    return JSON.stringify(JSON.parse(line), (k, v) => (k === 'toolUseResult' ? undefined : v));
  } catch {
    const at = line.indexOf('"toolUseResult"');
    return at < 0 ? line : line.slice(0, at);
  }
}
// True where a transcript row is one of the CLI's own request records (REQUEST_RECORD_RE).
export function requestRecord(line: string): boolean {
  if (!REQUEST_RECORD_RE.test(line)) return false;
  try { return String(JSON.parse(line).type).startsWith('api-request'); } catch { return false; }
}
// True where a transcript row is this hook's own rotate-ask block (ROTATE_ASK_HEAD), never a tool result that quotes it.
export const isRotateBlock = (line: string): boolean => line.includes(ROTATE_ASK_HEAD) && !line.includes('"tool_result"') && /Stop hook feedback|"stop_hook_summary"/.test(line);
// The pattern of one label of a run close (RUN_CLOSE_PAIRS), at the start of its own line.
export const closeLabel = (name: string): RegExp => new RegExp(`(?:^|\\n)[^\\S\\n]*(?:[-*+]\\s*)?\\**${name}\\**\\s*:`, 'i');
// True where a prompt stops the run itself (STOP_WORD_RE and the patterns beside it).
export function stopsRun(prompt: unknown): boolean {
  const text = typedWords(prompt);
  if (STOP_NEGATED_RE.test(text)) return false;
  return STOP_WORD_RE.test(text) || textPieces(text).some((piece) => STOP_RUN_RE.test(piece) || STOP_ALL_RE.test(piece));
}
// True where the user's own request wishes to be asked (ASK_WISH_RE).
export function asksForQuestions(typed: unknown, present = false): boolean {
  const prompt = requestText(typed);
  const text = typedWords(prompt);
  return [...text.matchAll(ASK_WISH_RE), ...(present ? text.matchAll(ASK_BEFORE_RE) : [])].some((m) => {
    // the last 200 characters hold the match's clause
    const clause = text.slice(Math.max(0, m.index - 200), m.index).split(ASK_CLAUSE_RE).pop() ?? '';
    const condition = ASK_CONDITION_RE.test(clause);
    // 'why do you ask me questions?' asks about the asks
    if (ASK_FEWER_RE.test(m[0]) || /^\s*why\b/i.test(clause)) return false;
    return !ASK_NEGATED_RE.test(`${condition ? '' : clause}${/^(?:ask|let)\b/i.test(m[0]) ? m[0] : ''}`);
  });
}
