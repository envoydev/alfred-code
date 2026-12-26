// The forge vocabulary as it stands on disk: forge-lexicon.json beside this file, and the overlay of the data root laid over it.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { CLI_NAME, FORMULA, HOST_KEY, LEX_KEYS, NEVER_KEYS } from './forge-constants.mts';
import type { Dict, Lexicon, OpenKey } from './forge-types.mts';
const require = createRequire(import.meta.url);

let BASE: Lexicon | null = null;
export const baseLexicon = (): Lexicon => BASE || (BASE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'forge-lexicon.json'), 'utf8')) as Lexicon);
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
// Arrays are appended, objects of arrays merged class by class under the keys the base already has - an overlay adds
// words, it never replaces the vocabulary or reaches an inherited key. A NEW key is taken only where OPEN_KEYS accepts it
// (R013: a self-hosted host's kind, a kind's CLI, that CLI's install line); every other one is pushed to `dropped` by its
// path, so the session start can name it. `after` is never taken from an overlay - the installer runs it after
// `brew install`, and a data-root overlay can arrive in a clone.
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
