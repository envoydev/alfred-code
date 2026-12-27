// layout-sensitive.mts - the project's list of sensitive paths (.alfred/.sensitive-paths): its name, its parser and which path it
// covers. The data-class guard reads it, and `history.js find` leaves a listed file out. It sits with the layout parts because
// the engine is copied to a project without the guard (HOOK_ENGINES).

// The card and IBAN parsers sit here for the same reason: the data-class guard counts by them, the history record masks by them.
// A run without separators right after one plain number and its point is a decimal fraction, and about one long fraction in ten
// passes the check digit: no card is read there. A bare `7.<card>` reads the same way and is missed.
export const CARD_RUN = /(?<![\w+])(?!(?<=(?<![\w.])\d+\.)\d+(?!\d|[ -]\d(?!\d*\.\d)))(?:[2-6]|8[12])(?:[ -]?\d){12,18}(?!\w)/g;
// A separated run is a card only in a real card grouping: 4-4-4-1 (13), 4-4-4-4 (a fifth group of 1-3 digits for 19), Amex 4-6-5, Diners 4-6-4.
export const CARD_GROUPINGS = ['4,4,4,1', '4,4,4,4', '4,4,4,4,1', '4,4,4,4,2', '4,4,4,4,3', '4,6,5', '4,6,4'];
export const CARD_SEPARATOR = /[ -]/;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export function mod97(iban: string): boolean {
  if (iban.length < 15 || iban.length > 34) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch.charCodeAt(0);
    const n = code >= 65 ? code - 55 : code - 48;
    rem = n > 9 ? (rem * 100 + n) % 97 : (rem * 10 + n) % 97;
  }
  return rem === 1;
}

// The card number in a run, or null: the longest span of whole groups that is unseparated or in a card grouping and
// passes Luhn, so a number before or after a card ('qty 2 4111 ...', '... 1111 123') neither makes a card nor hides one.
// A run holds at most 19 groups, so the spans tried stay under 200.
export function cardDigits(run: string): string | null {
  const groups = run.split(CARD_SEPARATOR);
  const isCard = (span: string[]) => {
    const digits = span.join('');
    const grouped = span.length === 1 || CARD_GROUPINGS.includes(span.map((g) => g.length).join(','));
    return grouped && digits.length >= 13 && digits.length <= 19 && /^(?:[2-6]|8[12])/.test(digits) && luhn(digits) ? digits : null;
  };
  for (let size = groups.length; size >= 1; size--) {
    for (let from = 0; from + size <= groups.length; from++) {
      const digits = isCard(groups.slice(from, from + size));
      if (digits) return digits;
    }
  }
  return null;
}

export const LIST_NAME = '.sensitive-paths';
export type SensitiveLists = { listed: string[], cleared: string[] };

export function parseSensitivePaths(text: unknown): SensitiveLists {
  const listed: string[] = [];
  const cleared: string[] = [];
  if (typeof text !== 'string') return { listed, cleared };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('!')) {
      const rest = line.slice(1).trim();
      if (rest) cleared.push(rest);
    } else {
      listed.push(line);
    }
  }
  return { listed, cleared };
}

export function globMatch(glob: string, rel: string): boolean {
  let re = glob.includes('/') ? '^' : '^(?:.*/)?';
  for (let i = 0; i < glob.length; i++) {
    const c = (glob[i] as string);
    if (c === '*') {
      if (glob[i + 1] === '*' && glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\/]/g, '\\$&');
    }
  }
  // a run of `**/` or of `**` is one: a group for each would backtrack through every split of the path
  re = re.replace(/(?:\.\*|\(\?:\.\*\/\)\?){2,}/g, (run) => (run.split('(?:.*/)?').join('') ? '.*' : '(?:.*/)?'));
  return new RegExp(re + '$', 'i').test(rel);
}

// The globs a line stands for (pathState says which lines are read so), written as a person writes a path: a leading ./ and Windows separators are read, and a line
// that names a folder covers what is under it - at any depth where the line holds no other slash, as a bare glob matches.
function globsOf(line: string): string[] {
  const glob = line.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (glob.startsWith('/') || glob.split('/').includes('..')) return [];
  const folder = glob.replace(/(?<!\/)\/+$/, '');
  if (!folder || (folder === glob && /[*?]/.test(glob))) return glob ? [glob] : [];
  const under = `${folder.includes('/') ? '' : '**/'}${folder}/**`;
  return folder === glob ? [glob, under] : [under];
}

export function pathState(rel: string | null | undefined, lists: SensitiveLists | null | undefined): 'cleared' | 'listed' | null {
  if (rel === null || rel === undefined) return null;
  const cleared = lists?.cleared || [];
  const hits = (line: string): boolean => globsOf(line).some((g) => globMatch(g, rel));
  // As git ignores: a `!` line's own glob clears; a `!` folder undoes the listed line naming that same folder, never a
  // part of a wider listed one (`hr/**` + `!docs` keeps hr/docs listed).
  if (cleared.some((line) => globsOf(line).length > 0 && globMatch(line, rel))) return 'cleared';
  const folder = (line: string): string | undefined => globsOf(line).at(-1);
  const undone = new Set(cleared.map(folder));
  if ((lists?.listed || []).some((line) => !undone.has(folder(line)) && hits(line))) return 'listed';
  return cleared.some(hits) ? 'cleared' : null;
}
