// shell-writes-tok.mts - one word of a parsed command (Tok) and the name a command word runs under (normCmd).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { LexResult } from './shell-writes-types.mts';
import { VAR_WORD } from './shell-writes-words-constants.mts';

export const FOLDS_CASE = process.platform === 'darwin' || process.platform === 'win32';
// One word of a parsed command: where it stands, its text as written (`raw`, cut on first use) and dequoted (`dq`).
export class Tok {
  src: string; s: number; e: number; lex: LexResult | null; dq: string | undefined; _raw: string | undefined;
  constructor(src: string, s: number, e: number, lex?: LexResult | null) { this.src = src; this.s = s; this.e = e; this.lex = lex || null; this.dq = undefined; this._raw = undefined; }
  get raw() { return this._raw === undefined ? (this._raw = this.src.slice(this.s, this.e)) : this._raw; }
}

export function normCmd(word: string, assigns?: Map<string, string> | null): string {
  let w = word;
  const v = assigns && VAR_WORD.exec(w);
  if (v && assigns.has(v[1] as string)) w = assigns.get(v[1] as string) as string;
  let base = w.slice(w.lastIndexOf('/') + 1);
  if (process.platform === 'win32') base = base.slice(base.lastIndexOf('\\') + 1);
  if (/\.exe$/i.test(base)) base = base.slice(0, -4);
  return FOLDS_CASE ? base.toLowerCase() : base;
}
