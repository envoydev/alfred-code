// docs-session-domains.mts - the readers of the docs engine's domains every part of the hook asks: which domain is recomputed, which are durable, and whether any declares a watch entry.
// A part of docs-session-command.mts: it imports types alone, so every part can import it.
import path from 'node:path';
import type { Docs } from './docs-session-types.mts';
// A RECOMPUTED domain's sections (docs.js recomputed: rewritten from the code at each capture, so reading one is no
// orientation and a seat never answers for one). Each reader is guarded, so an older engine reads every domain durable.
export const isRecomputedDomain = (docs: Docs, d: string): boolean => { try { return typeof docs.recomputed === 'function' && docs.recomputed(d); } catch { return false; } };
export const isRecomputedRef = (docs: Docs, ref: string): boolean => { try { return typeof docs.refRecomputed === 'function' && docs.refRecomputed(ref); } catch { return false; } };
export const durableOf = (docs: Docs): string[] => (typeof docs.durableDomains === 'function' ? docs.durableDomains() : docs.domains());
export function durableDocFiles(docs: Docs): string[] {
  const dirs = durableOf(docs).map((d) => docs.domainDir(d));
  const climbsOut = (rel: string): boolean => rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  return docs.docFiles().filter((f) => dirs.some((d) => !climbsOut(path.relative(d, f))));
}
// No domain declares a watch entry or a new-module rule, so no change can hit one: watchHits() would return nothing.
export function noWatch(docs: Docs): boolean {
  try { const w = docs.loadWatch(); return !w.watch.length && !w.newModule.length; } catch { return false; }
}
