import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { Compiled, Dict, ForgeResult, Lexicon, Nouns, OpenKey, Strength, Transport, Verb } from './forge-types.mts';
const require = createRequire(import.meta.url);


export const CONCEPTS = Object.freeze({
  MERGE: 'change.merge', BRANCH: 'branch.write', CREATE: 'change.create', RELEASE: 'release.write',
  ANNOTATE: 'change.annotate', PIPELINE: 'pipeline.write', WATCH: 'pipeline.watch', READ: 'read',
});
export const { MERGE, BRANCH, CREATE, RELEASE, ANNOTATE, PIPELINE, WATCH, READ } = CONCEPTS;
export const PUBLISH: Set<string> = new Set([MERGE, BRANCH]);
export const PREF_HOLD: Set<string> = new Set([MERGE, BRANCH, CREATE, RELEASE]);
// Which result wins when one command carries several: a publish, then an unknown (it may be one), then the rest.
const RANK: Record<string, number> = { [MERGE]: 7, [BRANCH]: 7, [CREATE]: 5, [RELEASE]: 5, [PIPELINE]: 3, [ANNOTATE]: 3, [WATCH]: 2, [READ]: 1 };
export const rankOf = (r: ForgeResult | null | undefined): number => (!r ? 0 : r.strength === 'unknown' ? 6 : RANK[r.concept] || 0);
// Verb classes, strongest first: a tool or a command naming two verbs is read by the stronger.
export const VERB_ORDER = ['merge', 'push', 'create', 'write', 'pipeline', 'annotate', 'watch', 'read'];
export const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const LEX_KEYS = ['nouns', 'groups', 'verbs', 'shellVerbs', 'watchFlags', 'mergeFlags', 'armWords', 'selectors', 'changeKeys', 'refKeys', 'tagKeys',
  'headKeys', 'forgeServerWords', 'apiCommands', 'interpreters', 'requestCalls', 'paths', 'hints'];

// ---- the vocabulary ------------------------------------------------------------------------------------------------
let BASE: Lexicon | null = null;
export const baseLexicon = (): Lexicon => BASE || (BASE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'forge-lexicon.json'), 'utf8')) as Lexicon);
// Arrays are appended, objects of arrays merged class by class under the keys the base already has - an overlay adds
// words, it never replaces the vocabulary or reaches an inherited key. A NEW key is taken only where OPEN_KEYS accepts it
// (R013: a self-hosted host's kind, a kind's CLI, that CLI's install line); every other one is pushed to `dropped` by its
// path, so the session start can name it. `after` is never taken from an overlay - the installer runs it after
// `brew install`, and a data-root overlay can arrive in a clone.
const NEVER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HOST_KEY = /^[A-Za-z0-9.-]{1,253}$/;
const CLI_NAME = /^[A-Za-z0-9._-]{1,64}$/;
const FORMULA = /^[a-z0-9][a-z0-9+_.@-]{0,63}$/;
const baseKinds = (): Set<string> => new Set(Object.values((baseLexicon().hints || {}).kinds || {}));
const OPEN_KEYS: Record<string, OpenKey> = {
  'hints.kinds': (k, v, at, dropped) => {
    if (!HOST_KEY.test(k)) return void dropped.push(`${at} (not a host name)`);
    if (typeof v !== 'string' || !baseKinds().has(v)) return void dropped.push(`${at} (not a known kind)`);
    return v;
  },
  'hints.clis': (k, v, at, dropped) => {
    if (!baseKinds().has(k)) return void dropped.push(`${at} (not a known kind)`);
    if (typeof v !== 'string' || !CLI_NAME.test(v)) return void dropped.push(`${at} (not a CLI name)`);
    return v;
  },
  'hints.install': (k, v, at, dropped) => {
    if (!CLI_NAME.test(k)) return void dropped.push(`${at} (not a CLI name)`);
    const install = v as Dict | null | undefined;
    if (!install || typeof install !== 'object' || Array.isArray(install) || typeof install.how !== 'string' || !/^https:\/\/\S+$/.test(install.how)) return void dropped.push(`${at} (how is no https URL)`);
    const out: { how: string; brew?: string } = { how: install.how };
    for (const key of Object.keys(install)) {
      if (key === 'how') continue;
      if (key === 'brew' && typeof install.brew === 'string' && FORMULA.test(install.brew)) out.brew = install.brew;
      else dropped.push(`${at}.${key}${key === 'brew' ? ' (not a formula name)' : key === 'after' ? ' (after is not taken from an overlay)' : ''}`);
    }
    return out;
  },
};
function mergeInto(base: unknown, add: unknown, at = '', dropped: string[] = []): unknown {
  if (Array.isArray(base)) return Array.isArray(add) ? [...base, ...add.filter((w: unknown) => !base.includes(w))] : base;
  if (!base || typeof base !== 'object' || !add || typeof add !== 'object' || Array.isArray(add)) return base;
  const baseObject = base as Dict;
  const addObject = add as Dict;
  const out: Dict = { ...baseObject };
  for (const k of Object.keys(addObject)) {
    const p = at ? `${at}.${k}` : k;
    if (NEVER_KEYS.has(k)) { dropped.push(p); continue; }
    if (Object.prototype.hasOwnProperty.call(baseObject, k)) {
      if (k === 'after' && /^hints\.install\.[^.]+$/.test(at)) { dropped.push(`${p} (after is not taken from an overlay)`); continue; }
      out[k] = mergeInto(baseObject[k], addObject[k], p, dropped);
      continue;
    }
    const open = OPEN_KEYS[at];
    if (!open) { dropped.push(p); continue; }
    const v = open(k, addObject[k], p, dropped);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
const loaded = new Map<string, Lexicon>();
export function loadLexicon(projectRoot?: string | null, env: NodeJS.ProcessEnv = process.env): Lexicon {
  let root = 'unused';
  try { root = path.join(String(projectRoot || process.cwd()), (require('./layout.mts') as typeof import('./layout.mts')).dataRoot(env)); } catch { /* no layout */ }
  const cached = loaded.get(root);
  if (cached) return cached;
  const base = baseLexicon();
  let lex: Lexicon = { ...base };
  const overlay = path.join(root, 'forge-lexicon.json');
  let notice: string | null = null;
  if (fs.existsSync(overlay)) {
    try {
      const add: Dict | null = JSON.parse(fs.readFileSync(overlay, 'utf8'));
      const dropped: string[] = [];
      if (add && typeof add === 'object' && !Array.isArray(add)) {
        for (const k of Object.keys(add)) {
          if (k.startsWith('_')) continue; // a comment key, as the base file's own _note
          if (!LEX_KEYS.includes(k)) { dropped.push(k); continue; }
          if (k === 'hints' && (!add['hints'] || typeof add['hints'] !== 'object' || Array.isArray(add['hints']))) { dropped.push('hints'); continue; }
          lex[k] = mergeInto(base[k], add[k], k, dropped);
        }
      }
      if (dropped.length) notice = `the forge-lexicon.json overlay at ${overlay} names keys the vocabulary does not read - ignored: ${dropped.slice(0, 8).join(', ')}${dropped.length > 8 ? ` and ${dropped.length - 8} more` : ''}`;
    } catch (err) {
      notice = `the forge-lexicon.json overlay at ${overlay} is not valid JSON (${(err as Error).message}) - ignored, the base vocabulary applies`;
    }
  }
  lex = Object.freeze({ ...lex, notice });
  loaded.set(root, lex);
  return lex;
}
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
    forgeServer: new RegExp(`(?:^|[^a-z])(?:${(lex.forgeServerWords || ['git']).map((w) => w.replace(/[^a-z0-9]/g, '')).join('|')})`, 'i'),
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
