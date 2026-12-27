// guard-data-class-pii.mts - the pure judges of a Read: the personal-data counters, the lines of the clear list and the verdicts on a dump and on a document.
import path from 'path';
import { insideRel } from './guard-data-class-brief.mts';
import { CARD_RUN, DATA_EXTS, DOC_EXTS, DUMP_MIN_BYTES, DUMP_WORD, LIST_FILE, PII_MIN, RESERVED_DOMAINS, RESERVED_TLDS, SESSION_STORES, TEXT_DATA_EXTS } from './guard-data-class-constants.mts';
import { cardDigits, mod97 } from './layout-sensitive.mts';
export { parseSensitivePaths, globMatch, pathState } from './layout-sensitive.mts';
import type { DocumentVerdict, DumpFacts, DumpVerdict, PiiCounts, SessionStores } from './guard-data-class-types.mts';

const isLocal = (c: string) => /[A-Za-z0-9._%+-]/.test(c);
const isDomain = (c: string) => /[A-Za-z0-9.-]/.test(c);

function reservedDomain(domain: string): boolean {
  if (domain === 'localhost') return true;
  if (RESERVED_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d))) return true;
  return RESERVED_TLDS.has(domain.slice(domain.lastIndexOf('.') + 1));
}

function emailsIn(text: string): number {
  const found = new Set<string>();
  let at = text.indexOf('@');
  while (at !== -1) {
    let start = at;
    while (start > 0 && at - start < 64 && isLocal(text[start - 1] as string)) start--;
    let end = at + 1;
    while (end < text.length && end - at < 256 && isDomain(text[end] as string)) end++;
    const local = text.slice(start, at);
    const domain = text.slice(at + 1, end).replace(/[.-]+$/, '').toLowerCase();
    const labels = domain.split('.');
    if (local && labels.length > 1 && labels.every((l) => l) && /^[a-z]{2,}$/.test(labels[labels.length - 1] as string) && !reservedDomain(domain)) {
      found.add(local.toLowerCase() + '@' + domain);
    }
    at = text.indexOf('@', at + 1);
  }
  return found.size;
}

// Whether a file is one of the session stores the stack and Claude Code write for themselves: the account's transcripts
// and the data root's statistics and state. Reading them is the stack's own tooling, never a data dump.
export function sessionStore(file: string, { configDir, root, dataRoot }: SessionStores): boolean {
  const under = (dir: string) => insideRel(dir, file) !== null;
  if (configDir && under(path.join(configDir, SESSION_STORES.transcripts))) return true;
  const data = path.resolve(root, dataRoot);
  return [SESSION_STORES.statsDir, SESSION_STORES.stateDir].some((d) => under(path.join(data, d)));
}

export function piiCounts(text: unknown): PiiCounts {
  const src = String(text);
  const ibans = new Set<string>();
  const cards = new Set<string>();
  const phones = new Set<string>();
  const compact = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}[A-Z0-9]{11,30}(?![A-Za-z0-9])/g;
  const grouped = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?(?![A-Za-z0-9])/g;
  let rest = src.replace(compact, (m) => {
    if (!mod97(m)) return m;
    ibans.add(m);
    return ' ';
  });
  rest = rest.replace(grouped, (m) => {
    let cut = m;
    while (cut.length >= 15) {
      if (mod97(cut.replace(/ /g, ''))) {
        ibans.add(cut.replace(/ /g, ''));
        return ' ' + m.slice(cut.length);
      }
      const i = cut.lastIndexOf(' ');
      if (i < 0) break;
      cut = cut.slice(0, i);
    }
    return m;
  });
  for (const m of rest.matchAll(CARD_RUN)) {
    const digits = cardDigits(m[0]);
    if (digits) cards.add(digits);
  }
  for (const m of rest.matchAll(/(?<![\w+])\+\d{10,15}(?!\d)/g)) phones.add(m[0]);
  const emails = emailsIn(src);
  return { emails, cards: cards.size, ibans: ibans.size, phones: phones.size, total: emails + cards.size + ibans.size + phones.size };
}

function counts(c: PiiCounts): string {
  const parts: string[] = [];
  if (c.emails) parts.push(c.emails + (c.emails === 1 ? ' email' : ' emails'));
  if (c.cards) parts.push(c.cards + (c.cards === 1 ? ' card' : ' cards'));
  if (c.ibans) parts.push(c.ibans + (c.ibans === 1 ? ' IBAN' : ' IBANs'));
  if (c.phones) parts.push(c.phones + (c.phones === 1 ? ' phone' : ' phones'));
  return parts.join(', ');
}

export function dumpVerdict({ base, ext, bytes, tracked, head }: DumpFacts): DumpVerdict | null {
  const e = String(ext || '').toLowerCase();
  if (DATA_EXTS.includes(e)) {
    const word = DUMP_WORD.exec(String(base || ''));
    if (word) return { branch: 'dump-name', why: `name says '${(word[1] as string).toLowerCase()}'` };
    if (bytes > DUMP_MIN_BYTES && !tracked) return { branch: 'dump-size', why: `${Math.round(bytes / 1024)} KB ${e}` };
  }
  if (TEXT_DATA_EXTS.includes(e) && typeof head === 'string') {
    const c = piiCounts(head);
    if (c.total >= PII_MIN) return { branch: 'dump-pii', why: `${c.total} personal-data values: ${counts(c)}` };
  }
  return null;
}

export function documentVerdict({ ext, tracked, listed }: { ext?: unknown, tracked?: boolean | undefined, listed?: boolean | undefined }): DocumentVerdict | null {
  const e = String(ext || '').toLowerCase();
  if (listed) return { branch: 'document-listed', kind: `listed in ${LIST_FILE}` };
  if (DOC_EXTS.includes(e) && !tracked) return { branch: 'document-untracked', kind: `an untracked ${e}` };
  return null;
}
