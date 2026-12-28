// guard-ungated-commit-exclusions.mts - the paths a message leaves out of the commit ('commit it, but not config.json'), read out of the text.
// A part of guard-ungated-commit-command.mts.
import { CLASS_WORD_IN, COMMIT_NOUN, CURLY_APOSTROPHE, CURLY_QUOTE, EXCLUSION, EXCLUSION_CLASS, EXCLUSION_END, EXCLUSION_NOT_A_PATH, EXCLUSION_SPLIT, MESSAGE_TEXT_WORD, NOUN_AFTER, SENTENCE_KEEP } from './guard-ungated-commit-consent-constants.mts';

const textRule = (sentence: string) => MESSAGE_TEXT_WORD.test(sentence) && !CLASS_WORD_IN.test(sentence)
  && !sentence.split(/[\s,;:()"'\x60]+/).some((w) => { const word = w.replace(/[.!?]+$/, ''); return !!exclusionPath(word) || /^[~/.]\w|\*\.\w/.test(word); });

// The path one list item names, '' for a listed class with no path, null for anything else.
export function exclusionPath(item: string): string | null {
  const word = item.replace(/^the[ \t]+(\S+)[ \t]+file$/i, '$1').replace(/^[\x60'"]|[\x60'"]$/g, '');
  if (EXCLUSION_CLASS.test(word)) return /^node_modules$/i.test(word) ? word : '';
  const rel = word.replace(/^(?:\.\/)+/, '');
  if (!/[a-z0-9]/i.test(rel) || /^[/~]|\.\.|[\\:*?[\]{}$<>]/.test(rel)) return null;
  if (!(word.includes('/') || word.startsWith('.') || /\.[a-z][a-z0-9]{0,7}$/i.test(word))) return null;
  if (rel.toLowerCase().split('/').some((part) => EXCLUSION_NOT_A_PATH.has(part.split('.')[0] as string))) return null;
  return rel.replace(/\/+$/, '');
}
export const blankNoun = (text: string) => text.replace(COMMIT_NOUN, (_hit: string, a?: string, gap?: string, word?: string, b?: string, gap2?: string, word2?: string) => `${a ?? b}${gap ?? gap2}${' '.repeat(String(word ?? word2).length)}`);
// A typed turn with its listed exclusions and noun 'commits' blanked, and the paths the exclusions name.
export function withoutExclusions(text: string): { rest: string, excluded: string[] } {
  const excluded: string[] = [];
  const plain = String(text).replace(/\r\n?/g, '\n').replace(CURLY_APOSTROPHE, "'").replace(CURLY_QUOTE, '"');
  const blanked = plain.replace(EXCLUSION, (hit: string, committed: string | undefined, placed: string | undefined, added: string | undefined, at: number) => {
    const list = String(committed ?? placed ?? added);
    const after = plain.slice(at + hit.length);
    const ends = EXCLUSION_END.test(after);
    // 'X in the commit' keeps its paths when a reason follows; 'the commit message' names the message, not the commit
    if (!ends && (committed !== undefined || NOUN_AFTER.test(after))) return hit;
    const paths = list.split(EXCLUSION_SPLIT).map(exclusionPath);
    if (paths.some((p) => p === null)) return hit;
    for (const p of paths as string[]) if (p) excluded.push(p);
    return ends ? ' '.repeat(hit.length) : hit;
  });
  const rest = blanked.split(SENTENCE_KEEP).map((sentence) => (textRule(sentence) ? blankNoun(sentence) : sentence)).join('');
  return { rest, excluded };
}
// Is this repo-relative file at or under an excluded path? A path with no leading folder matches at any depth, and case is
// ignored: each doubt leaves the commit refused.
export const underExcluded = (file: string, excluded: string[]) => excluded.some((p) => `/${file.toLowerCase()}/`.includes(`/${p.toLowerCase()}/`));
