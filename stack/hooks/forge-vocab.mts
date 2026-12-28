// The words of a call read by a lexicon: names cut into words, the verb and the nouns among them, and the concept they make.
import { ANNOTATE, BRANCH, CREATE, MERGE, PIPELINE, RANK, READ, RELEASE, VERB_ORDER, WATCH } from './forge-constants.mts';
import type { Compiled, ForgeResult, Lexicon, Nouns, Strength, Transport, Verb } from './forge-types.mts';

export const rankOf = (r: ForgeResult | null | undefined): number => (!r ? 0 : r.strength === 'unknown' ? 6 : RANK[r.concept] || 0);

// A lexicon compiled once into lookups.
const compiled = new WeakMap<Lexicon, Compiled>();
export function compile(lex: Lexicon): Compiled {
  const known = compiled.get(lex);
  if (known) return known;
  const nounOf = new Map<string, string>();
  for (const [cls, words] of Object.entries(lex.nouns || {})) for (const w of words || []) if (!nounOf.has(w)) nounOf.set(w, cls);
  const verbOf = new Map<string, string>();
  for (const cls of VERB_ORDER) for (const w of (lex.verbs || {})[cls] || []) if (!verbOf.has(w)) verbOf.set(w, cls);
  const paths: { re: RegExp; concept: string }[] = [];
  for (const p of lex.paths || []) { try { paths.push({ re: new RegExp(p.re), concept: p.concept }); } catch { /* an overlay's bad regex */ } }
  const c: Compiled = {
    lex, nounOf, verbOf, paths,
    groups: new Set(lex.groups || []), selectors: new Set(lex.selectors || []), watchFlags: new Set(lex.watchFlags || []),
    mergeFlags: new Set(lex.mergeFlags || []), armWords: new Set(lex.armWords || []), apiCommands: new Set(lex.apiCommands || []), interpreters: new Set(lex.interpreters || []),
    requestCall: new RegExp(`(?:^|[^a-z0-9_])(?:${(lex.requestCalls || []).map((w) => String(w).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)'})`, 'i'),
    forgeServer: new RegExp(`(?:^|[^a-z])(?:${(lex.forgeServerWords || ['git']).map((w) => String(w).toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean).join('|') || '(?!)'})`, 'i'),
  };
  compiled.set(lex, c);
  return c;
}

// ---- words ---------------------------------------------------------------------------------------------------------
// A name split into lower-case words: camelCase, `_`, `-`, `/`, `.`, spaces; `pull request` / `merge request` and
// `auto merge` / `auto complete` joined back into the one noun or verb they spell.
export function tokens(text: unknown): string[] {
  const raw = String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i] as string, n = raw[i + 1];
    if ((t === 'pull' || t === 'merge') && (n === 'request' || n === 'requests')) { out.push(`${t}_request`); i++; continue; }
    if (t === 'auto' && (n === 'merge' || n === 'complete')) { out.push(`auto${n}`); i++; continue; }
    if (t === 'bypass' && n === 'policy') { out.push('bypasspolicy'); i++; continue; }
    out.push(t);
  }
  return out;
}
export function bestVerb(c: Compiled, words: string[]): Verb | null {
  let best: Verb | null = null;
  for (const w of words) {
    const cls = c.verbOf.get(w);
    if (cls && (!best || VERB_ORDER.indexOf(cls) < VERB_ORDER.indexOf(best.cls))) best = { cls, word: w };
  }
  return best;
}
// A merge that lands LATER - an auto-merge, a merge queue: the result carries `armed`.
export const armedBy = (c: Compiled, words: unknown[]): boolean => words.some((w) => c.armWords.has(String(w).toLowerCase()));
export function nounsIn(c: Compiled, words: string[]): Nouns {
  const found: Nouns = {};
  for (const w of words) { const cls = c.nounOf.get(w); if (cls && !found[cls]) found[cls] = w; }
  return found;
}
// The concept a verb class makes of the object its nouns name. `fileAsRef` reads a file word as a ref write - on the MCP
// route the forge-shape check then decides, so a bare `write_file` on a filesystem server is never a branch.
export function conceptOf(verb: string, nouns: Nouns, fileAsRef: boolean): string | null {
  const change = nouns.change || nouns.review;
  const ref = nouns.ref || (fileAsRef && nouns.file);
  if (verb === 'merge') return change ? MERGE : ref ? BRANCH : nouns.release ? RELEASE : null;
  if (verb === 'push') return BRANCH;
  if (verb === 'create' || verb === 'write') {
    if (nouns.review || (change && nouns.annotation)) return ANNOTATE;
    if (change) return verb === 'create' ? CREATE : ANNOTATE;
    if (nouns.release) return RELEASE;
    if (ref) return BRANCH;
    return nouns.pipeline ? PIPELINE : null;
  }
  if (verb === 'pipeline') return nouns.pipeline || change ? PIPELINE : null;
  if (verb === 'annotate') return nouns.pipeline && !change ? PIPELINE : change ? ANNOTATE : null;
  if (verb === 'watch') return nouns.pipeline || change ? WATCH : null;
  if (verb === 'read') return change || nouns.release || nouns.pipeline || ref || nouns.file ? READ : null;
  return null;
}
export const result = (concept: string, strength: Strength, transport: Transport, why: string, extra: Partial<ForgeResult> = {}): ForgeResult => ({ concept, strength, transport, change: null, ref: null, head: null, branch: null, why, ...extra });
// A forge noun the call names, with no verb any class knows: the strongest act that noun admits, `unknown` - the gates ask.
export function unknownOf(nouns: Nouns, transport: Transport, why: string, extra?: Partial<ForgeResult>): ForgeResult | null {
  const concept = nouns.change || nouns.review ? MERGE : nouns.release ? RELEASE : nouns.ref ? BRANCH : null;
  return concept ? result(concept, 'unknown', transport, why, extra) : null;
}
