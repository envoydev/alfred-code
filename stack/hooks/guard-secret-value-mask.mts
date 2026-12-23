// guard-secret-value-mask.mts - masking a credential value in a text, format by format.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include maskXmlLine and maskFormatText.
import type { Masker } from './guard-secret-value-types.mts';
import { CONF_SPACED, HCL_ATTR, HTPASSWD_LINE, PLAIN_ATTR, PPK_PRIVATE, SPACED_LINE, YAML_BLOCK, YAML_KEY, localName, otherPairs, pairCounts, pgpassSplit, xmlAttrPairs, xmlMaster, xmlText, yamlScalar } from './guard-secret-value-pairs.mts';
import { dotenvShaped } from './guard-secret-value-text.mts';
import { COMMENT_LINE, DOTENV_LINE, GPG_PRIVATE, LINES, PEM_PRIVATE, SECRET_SHAPE, credKey, extOf, holdsCredential, isLive, maskEmbedded, namesNoCredential, unquote } from './guard-secret-value-words.mts';
// The first line of a redacted view: what it is. No receipt opens the value any more (swap 1) - the user opens the file.
export const noteLine = (what: string) => `# credential guard: ${what} A value never enters the chat.`;
export const SECRET_SHAPE_G = new RegExp(SECRET_SHAPE.source, 'g');
// A value is masked when its KEY is credential-shaped and it holds a credential, or when the value
// itself has a known credential SHAPE (or is a PEM private key) whatever the key - the cases the key test
// cannot see. A password inside a larger value is masked in place by maskEmbedded instead.
export const maskable = (k: string, v: unknown): boolean => typeof v === 'string' && ((credKey(k) && !namesNoCredential(k) && holdsCredential(k, v)) || SECRET_SHAPE.test(v) || PEM_PRIVATE.test(v));
// The redacted view of a text credential file that is not JSON: every line as written, a credential value masked
// where it stands - the value of a pair the reader judged a credential (so a Secret's data, a `.pgpass` password and a
// bundler host key are masked by the same judgement that flagged them), a credential-shaped key's value, a private
// key's body line by line (its BEGIN and END kept), a connection string's or URL's password and any credential shape.
export const PEM_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
// A name is read from its first character only: tried from each one, a long run cost the square of its length (G2-16).
const XML_ATTR_AT = /(?<![^\s=<>/"'])([^\s=<>/"']+)(\s*=\s*)(["'])([^"']*)\3/g;
const XML_LEAF = /(<([A-Za-z_][\w:.-]*)(?:\s[^<>]*)?>)([^<]+)(<\/\2\s*>)/g;
const indentOf = (line: string) => (line.match(/^\s*/) as RegExpMatchArray)[0];
// the index just past the 4th unescaped `:` of a `.pgpass` line - where its password starts
export const pgpassCut = (line: string) => { let n = 0; for (let i = 0; i < line.length; i++) { if (line[i] === '\\') { i++; continue; } if (line[i] === ':' && ++n === 4) return i + 1; } return -1; };
// One XML line with its credential values masked: an element's text under a credential-shaped name (or maven's
// settings-security `master`), the `value` of a `key` / `name` pair naming a credential, a credential-shaped
// attribute, a connection string's password, and - in the redacted view, where `creds` holds what the reader judged -
// any attribute value or bare text line the reader counted (a tag spread over several lines).
const XML_TAG = /<[A-Za-z_][\w:.-]*((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))+)\s*\/?>/g;
export function maskXmlLine(line: string, mask: Masker, creds: Set<string>, file: string | null): string {
  line = line.replace(XML_LEAF, (all, open, tag, txt, close) => {
    const v = xmlText(txt.trim());
    return v && (creds.has(v) || maskable(localName(tag), v) || xmlMaster(file, localName(tag))) ? open + txt.replace(txt.trim(), mask(v)) + close : all;
  });
  line = line.replace(XML_TAG, (tag, attrs) => (xmlAttrPairs(attrs).some(([k, v, attr]) => attr === 'value' && v && !namesNoCredential(k) && maskable(k, v))
    ? tag.replace(/(\svalue\s*=\s*)(["'])([^"']*)\2/i, (all, head, q, raw) => `${head}${q}${mask(xmlText(raw))}${q}`) : tag));
  line = line.replace(XML_ATTR_AT, (all, n, eq, q, raw) => {
    const name = localName(n);
    const v = xmlText(raw);
    if (/^connectionString$/i.test(name)) return `${n}${eq}${q}${maskEmbedded(v, mask)}${q}`;
    if (v && (creds.has(v) || (!PLAIN_ATTR.test(name) && !namesNoCredential(name) && maskable(name, v)))) return `${n}${eq}${q}${mask(v)}${q}`;
    return all;
  });
  // an element's text on a line of its own (`<password>` above it, `</password>` below)
  if (!/[<>]/.test(line) && line.trim() && creds.has(xmlText(line.trim()))) return `${indentOf(line)}${mask(xmlText(line.trim()))}`;
  return line;
}
// ---- a private key block in printed output (G2-18) ------------------------------------------------------------------
// Read over the whole text, not line by line. Between a BEGIN and the END under it every line is hidden. With no END, a
// BEGIN opens a block only where key text stands close under it; in it every line that can be key text is hidden,
// whatever stands before or after it. The first body run gives the block its width, and every run that wide is hidden
// wherever it stands on its line, so a line of another source closes nothing: the block ends at a new BEGIN, another
// commit or file, or after NO_RUN_BOUND lines with no key text. A block with no BEGIN is known by the END under it.
// A bare BEGIN line was shown before this, its first dash read as a diff's `-`.
const KEY_ARMOUR = `-----(?:BEGIN|END) (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----`;
const KEY_BEGIN = new RegExp(KEY_ARMOUR.replace('(?:BEGIN|END)', 'BEGIN'));
const KEY_END = new RegExp(KEY_ARMOUR.replace('(?:BEGIN|END)', 'END'));
// What a print puts before a line: a number (`cat -n`, `grep -n`), a file name, a diff's marks, blanks. Base64 holds
// no `:` or `-`, so a prefix ending in one is never part of the body.
const LINE_PREFIX = /^(?:[ \t]*\d+(?:\t|→)|\S*[:-])?[ \t]*(?:[+<>-]+[ \t]*)?/;
// The same and nothing else but an opening quote: what may stand before an END that closes a block, and not a mention.
const ONLY_PREFIX = new RegExp(`${LINE_PREFIX.source}["'\`]?$`);
// A body line: base64 (or a PGP checksum), with the quotes, written newlines and joining marks of a string around it.
const BODY_LINE = /^["'`]?([A-Za-z0-9+/]+={0,2}|=[A-Za-z0-9+/]{4})(?:\\+[rn])*["'`]?[ \t]*(?:[+,\\.]+[ \t]*)?$/;
const ARMOUR_HEADER = /(?:^|[\t :+<>-])(?:Proc-Type|DEK-Info|Version|Comment|MessageID|Hash|Charset):(?:[ \t]|$)/;
// Colour codes, and the spaces a copied page holds: taken off a line before it is judged.
const COLOUR = /\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const UNICODE_SPACE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]/g;
const ODD_CHAR = /[\x1b\x80-\uffff]/;
const plain = (line: string) => (ODD_CHAR.test(line) ? line.replace(COLOUR, '').replace(UNICODE_SPACE, ' ') : line).trimEnd();
// Marks that hold letters or digits and are no text: a written newline, `cat -v`'s CR, a tag, an entity.
const MARKS = /\^M|(?<!\\)\\+[rnt]|<\/?[A-Za-z][^<>]{0,40}>|&#?\w{1,8};/g;
const RUNS = /[A-Za-z0-9+/=]+/g;
const LETTER_OR_DIGIT = /[A-Za-z0-9]/;
// A run long enough to be key text, both letter cases in it (a commit hash has one): BODY_RUN_MIN characters with a
// digit or a `+` among them, or SURE_RUN_MIN. A shorter run of letters alone is a name in code, such as `loadTheNextThing`.
const LONG_RUNS = /[A-Za-z0-9+/]{16,}/g;
const BODY_RUN_MIN = 16;
const SURE_RUN_MIN = 32;
// A short token with no other text on its line is the last line of a body; this short, a line number.
const LONE_TOKEN_MIN = 4;
// The head of a BEGIN or END line read as a prefix of the body lines (a log stamp, a `svc-1  | `), up to this length.
const HEAD_MAX = 200;
export const KEY_LINE = '<private key line>';
// The collected value that is an armour line alone (a dotenv reader's first line of a key): no secret, and masking it
// first would leave the block with no BEGIN to read the body by.
export const ARMOUR_ONLY = /^\s*["'`]?-----(?:BEGIN|END) [A-Z0-9 ]*-----(?:\\+[rn])*["'`]?\s*$/;
// its numbers and blanks may differ from line to line, and a blank line behind a stamp is printed with no end blanks
const headPattern = (head: string) => new RegExp(`^${head.trimEnd().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ \t]+/g, '[ \\t]+').replace(/\d+/g, '\\d+')}[ \\t]*`);
const prefixOf = (text: string, head: RegExp | null): string => (head && head.exec(text)?.[0]) ?? (LINE_PREFIX.exec(text) as RegExpExecArray)[0];
const mixedCase = (data: string) => /[a-z]/.test(data) && /[A-Z]/.test(data);
const keyRunAt = (text: string): number => {
  for (const m of text.matchAll(LONG_RUNS)) if (mixedCase(m[0]) && (m[0].length >= SURE_RUN_MIN || /[0-9+]/.test(m[0]))) return m.index;
  return -1;
};
const tokensOf = (text: string) => [...text.matchAll(RUNS)].filter((m) => LETTER_OR_DIGIT.test(m[0]));
// One line inside an open block: key text (`keep` is what stays before the placeholder, `sure` that it can be nothing
// else), marks alone, or text.
function inBlock(text: string, head: RegExp | null): { keep: string, sure: boolean } | 'marks' | 'text' {
  if (PUBLIC_KEY.test(text)) return 'text';
  const prefix = prefixOf(text, head);
  const run = keyRunAt(text);
  const upTo = (at: number) => text.slice(0, Math.min(prefix.length, run < 0 ? at : Math.min(at, run)));
  const data = BODY_LINE.exec(text.slice(prefix.length))?.[1];
  // a long run of one letter case or of hex alone is a sum or a hash
  if (data !== undefined) return data.length >= SURE_RUN_MIN && !keyText(data) ? 'text' : { keep: upTo(prefix.length), sure: data.length >= BODY_RUN_MIN };
  if (run >= 0) return { keep: upTo(run), sure: true };
  const bare = text.replace(MARKS, (mark) => ' '.repeat(mark.length));
  const own = tokensOf(bare.slice(prefix.length));
  if (!own.length && head?.test(text)) return 'marks'; // a blank line behind the block's own stamp
  const [only, second] = own.length ? own : tokensOf(bare).filter((m) => m[0].length >= LONE_TOKEN_MIN);
  if (second) return 'text';
  if (!only) return 'marks';
  return { keep: upTo(own.length ? prefix.length + only.index : only.index), sure: only[0].length >= BODY_RUN_MIN };
}
const mixedDigit = (data: string) => mixedCase(data) && /\d/.test(data);
// How many of the lines above an END with no BEGIN, nearest first, are key text: full lines of one length (a diff's mark
// may take one character off), only the last one shorter, and a first one cut in its middle. Words and hashes are none.
function tailLines(data: string[]): number {
  const from = /^=[A-Za-z0-9+/]{4}$/.test(data[0] ?? '') ? 1 : 0; // a PGP checksum
  const last = data[from];
  const above = data[from + 1];
  if (last === undefined) return from;
  let n = from + 1;
  if (above !== undefined && above.length >= SURE_RUN_MIN && mixedCase(above) && last.length <= above.length + 1) {
    while (n < data.length && Math.abs((data[n] as string).length - above.length) <= 1 && mixedCase(data[n] as string)) n++;
  } else if (!(last.length >= SURE_RUN_MIN && mixedCase(last))) {
    return (last.endsWith('=') && last.length % 4 === 0) || (last.length >= BODY_RUN_MIN && mixedDigit(last)) ? n : from;
  }
  const cut = data[n];
  return cut !== undefined && cut.length < (data[n - 1] as string).length && cut.length >= BODY_RUN_MIN && mixedDigit(cut) ? n + 1 : n;
}
// The unit past a line is the RUN of key text: base64 characters, with colour codes, written line ends and marks off.
const KEY_RUNS = /[A-Za-z0-9+/]+={0,2}/g;
const HEX_ONLY = /^[0-9A-Fa-f]+$/;
const PUBLIC_KEY = /(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-[a-z0-9-]{1,40})[ \t]+AAAA/;
const ANY_BEGIN = /-----BEGIN [A-Z0-9 ]+-----/;
const NO_RUN_BOUND = 100;
const NEAR = 5;
const DIFF_MARK = /^(?:[+\- ]|[<>] )?/;
// Where a print moves on to another commit or file (the line reader's own two resets, guard-secret-value-collect.mts).
const SECTION = /^(?:commit [0-9a-f]{7,}\b|\+\+\+ b\/|diff --git a\/.* b\/)/;
// how far past the last full line its short one is looked for (a JSON record is several segments)
const SHORT_REACH = 6;
const BELOW_MAX = 12;
const blank = (mark: string) => ' '.repeat(mark.length);
const keyText = (run: string) => mixedCase(run) && !HEX_ONLY.test(run);
const runsOf = (text: string): string[] => (PUBLIC_KEY.test(text) ? [] : text.replace(MARKS, blank).match(KEY_RUNS) ?? []);
// The width a run gives a block: long, with a digit or `+`, which a name or a path rarely has all of.
const widthOf = (runs: string[], min = SURE_RUN_MIN): number =>
  runs.reduce((width, r) => (r.length > width && r.length >= min && keyText(r) && /[0-9+]/.test(r) ? r.length : width), 0);
// a diff's or a word-diff's mark glued to a run makes it one longer
const wideIn = (runs: string[], width: number) => (width ? runs.filter((r) => Math.abs(r.length - width) <= 1 && keyText(r)) : []);
// the short last line of a body: the run at the place on its line where the full ones stood
function shortRun(runs: string[], at: number, width: number): string | undefined {
  const r = runs[at];
  return r !== undefined && r.length < width && (r.endsWith('=') || (mixedCase(r) && (/[0-9+]/.test(r) || r.length >= BODY_RUN_MIN))) ? r : undefined;
}
type Hidden = Map<number, string>;
type RunsAt = Map<number, string[]>; // the runs to hide on a line not hidden whole
// The block the BEGIN line at `from` opens. True where something in it is hidden.
function readBlock(texts: string[], from: number, head: RegExp | null, hidden: Hidden, partial: RunsAt): boolean {
  const found: Array<[number, string]> = [];
  const runsFound: Array<[number, string]> = [];
  let headers: Array<[number, string]> = []; // hidden only where a body line or the END follows them
  const keep = () => { for (const h of headers) found.push(h); headers = []; };
  let sure = false;
  let ended = false;
  let armed = true; // lines are read whole until one is none; a run of the block's width arms this again
  let [width, at, since, idle] = [0, 0, 0, 0];
  let last: [number, string] | null = null; // a short run that only the END under it makes the last line
  for (let j = from + 1; j < texts.length && idle <= NO_RUN_BOUND; j++) {
    const next = texts[j] as string;
    if (KEY_END.test(next)) { ended = true; keep(); if (last) runsFound.push(last); break; }
    if (SECTION.test(next)) break; // another commit or file
    if (ANY_BEGIN.test(next)) break; // a new armour, a certificate's too, and each line is read for one BEGIN
    // a header before its value is read as one: `Version: x` would pass for a body line past its prefix
    if (ARMOUR_HEADER.test(next)) { headers.push([j, prefixOf(next, null)]); idle++; continue; }
    const read = armed ? inBlock(next, head) : 'text';
    const runs = runsOf(next);
    width ||= widthOf(runs) || (typeof read === 'object' && read.sure ? widthOf(runs, BODY_RUN_MIN) : 0);
    const wide = wideIn(runs, width);
    idle = typeof read === 'object' || wide.length ? 0 : idle + 1;
    if (typeof read === 'object') {
      sure ||= read.sure;
      keep();
      found.push([j, read.keep]);
    } else if (wide.length) {
      sure = armed = true;
      keep();
      for (const r of wide) runsFound.push([j, r]);
    } else {
      if (read === 'text') armed = false;
      const r = width && since < SHORT_REACH ? shortRun(runs, at, width) : undefined;
      if (r?.endsWith('=')) runsFound.push([j, r]);
      else if (r) last = [j, r];
    }
    since++;
    if (wide.length) { at = runs.indexOf(wide[0] as string); since = 0; last = null; }
  }
  const whole = found.length > 0 && (sure || ended);
  if (whole) for (const [j, stays] of found) hidden.set(j, stays);
  // one push each: a line may hold thousands of runs
  for (const [j, r] of runsFound) partial.get(j)?.push(r) ?? partial.set(j, [r]);
  return whole || runsFound.length > 0;
}
// The tail above the END line at `end`, whatever stands around its runs: two or more of one width, line under line, and
// the short one under them. True where it hides a run nothing else does.
function looseTail(texts: string[], lineOf: number[], end: number, hidden: Hidden, partial: RunsAt): boolean {
  const found: Array<[number, string[]]> = [];
  const below: Array<[number, string[]]> = []; // under the first full line
  let [width, count, under] = [0, 0, 0];
  let digit = false;
  let first: [number, string[]] | null = null; // the first full line found, and all its runs
  let line = lineOf[end] as number;
  let full = false; // the printed line being read holds a full run
  for (let j = end - 1; j >= 0; j--) {
    const text = texts[j] as string;
    if (KEY_END.test(text) || KEY_BEGIN.test(text)) break;
    if (lineOf[j] !== line) {
      if (!full && (count || (line !== lineOf[end] && ++under > 1))) break;
      line = lineOf[j] as number;
      full = false;
    }
    const runs = runsOf(text);
    const strong = widthOf(runs);
    // the line right above END can be a long short one: a wider run above it is the block's width, and it the last line
    if (count === 1 && strong > width + 1) {
      below.push(first as [number, string[]]);
      found.length = 0;
      [width, count] = [strong, 0];
    }
    width ||= strong;
    const wide = wideIn(runs, width);
    if (!wide.length) {
      if (!count && below.push([j, runs]) > BELOW_MAX) break;
      continue;
    }
    if (!count) {
      first = [j, runs];
      const at = runs.indexOf(wide[0] as string);
      for (const [k, short] of below) {
        const r = shortRun(short, at, width);
        if (r) found.push([k, [r]]);
      }
    }
    full = true;
    count += wide.length;
    digit ||= wide.some((r) => /[0-9+]/.test(r));
    found.push([j, wide]);
  }
  if (count < 2 || !digit) return false;
  let added = false;
  for (const [j, runs] of found) {
    if (hidden.has(j) || partial.has(j)) continue;
    partial.set(j, runs);
    added = true;
  }
  return added;
}
// `text` with each of `runs` replaced; the whole of it where one cannot be found, a colour code inside it say.
function hideRuns(segment: string, runs: string[]): string {
  const wanted = new Set(runs);
  const seen = new Set<string>();
  let [out, done] = ['', 0];
  for (const m of segment.replace(COLOUR, blank).replace(MARKS, blank).matchAll(KEY_RUNS)) {
    if (!wanted.has(m[0])) continue;
    out += segment.slice(done, m.index) + KEY_LINE;
    done = m.index + m[0].length;
    seen.add(m[0]);
  }
  return seen.size === wanted.size ? out + segment.slice(done) : KEY_LINE;
}
// Whether a BEGIN with no END under it opens a block: key text stands within NEAR printed lines of it, blank lines and
// headers not counted. Else it is a mention, and hides nothing after it.
function opensBlock(texts: string[], lineOf: number[], from: number, head: RegExp | null): boolean {
  let counted = 0;
  let line = lineOf[from] as number;
  // past NO_RUN_BOUND segments the block's own reading ends too
  for (let j = from + 1; j < texts.length && j <= from + NO_RUN_BOUND; j++) {
    const next = texts[j] as string;
    if (!next) continue;
    if (ANY_BEGIN.test(next) || SECTION.test(next)) return false;
    if (ARMOUR_HEADER.test(next)) continue;
    const read = inBlock(next, head);
    if (read === 'marks') continue;
    if (lineOf[j] !== line) {
      line = lineOf[j] as number;
      if (++counted > NEAR) return false;
    }
    if ((typeof read === 'object' && read.sure) || widthOf(runsOf(next))) return true;
  }
  return false;
}
// For each line, whether an END stands below it with no other BEGIN, commit or file between.
function endBelow(texts: string[]): boolean[] {
  const below: boolean[] = [];
  let ahead = false;
  for (let i = texts.length - 1; i >= 0; i--) {
    below[i] = ahead;
    const text = texts[i] as string;
    if (!text) continue;
    if (KEY_END.test(text)) ahead = true;
    else if (KEY_BEGIN.test(text) || SECTION.test(text)) ahead = false;
  }
  return below;
}
// What stood between a BEGIN and the END under it stays hidden, whatever it is: every line with text, a diff's mark kept,
// up to another commit or file. The runs and the reading above only add to this.
function hideBetween(lines: string[], from: number, to: number, hidden: Hidden): boolean {
  let added = false;
  for (let j = from + 1; j < to; j++) {
    if (hidden.has(j)) continue;
    const line = lines[j] as string;
    const mark = (DIFF_MARK.exec(line) as RegExpExecArray)[0];
    if (!line.slice(mark.length).trim()) continue;
    hidden.set(j, mark);
    added = true;
  }
  return added;
}
// The lines that are a private key's body, each with what stays before the placeholder; the runs of key text to hide on
// other lines; and for each block the index of its BEGIN line, -1 where it has none. `lineOf` is each one's printed line.
function keyLines(lines: string[], lineOf: number[]): { hidden: Hidden, partial: RunsAt, blocks: number[] } {
  const hidden: Hidden = new Map();
  const partial: RunsAt = new Map();
  const blocks: number[] = [];
  const texts = lines.map(plain);
  const ended = endBelow(lines);
  let open = -1; // the first BEGIN still waiting for its END
  let counted = false; // its block is in `blocks`
  texts.forEach((line, i) => {
    const begin = KEY_BEGIN.exec(line);
    const end = KEY_END.exec(line);
    // the raw line, as the line reader reads it: a coloured header resets nothing
    if (SECTION.test(lines[i] as string)) open = -1;
    if (end && open >= 0) {
      if (hideBetween(lines, open, i, hidden) && !counted) blocks.push(open);
      open = -1;
    }
    if (begin && !end) {
      const head = begin.index && begin.index <= HEAD_MAX ? headPattern(line.slice(0, begin.index)) : null;
      const found = (ended[i] || opensBlock(texts, lineOf, i, head)) && readBlock(texts, i, head, hidden, partial);
      if (found) blocks.push(i);
      // as the line reader opens it: past a diff's mark, so a bare BEGIN at the line's start (its first dash read as one) does not
      if (open < 0 && KEY_BEGIN.test((lines[i] as string).replace(DIFF_MARK, ''))) [open, counted] = [i, found];
    }
    if (!end || end.index > HEAD_MAX) return;
    // the END line's prefix counts where it is a print's own, or the lines above it carry the same shape of it
    const before = line.slice(0, end.index);
    const bare = ONLY_PREFIX.test(before);
    const head = end.index ? headPattern(before) : null;
    const rows: Array<[number, string, string]> = [];
    let joined = false;
    for (let j = i - 1; j >= 0; j--) {
      if (hidden.has(j)) { joined = true; break; }
      const above = texts[j] as string;
      if (!bare && !head?.test(above)) break;
      const prefix = prefixOf(above, head);
      const data = BODY_LINE.exec(above.slice(prefix.length))?.[1];
      if (data === undefined) break;
      rows.push([j, prefix, data]);
    }
    // under a hidden line every one is that block's own
    const n = joined ? rows.length : tailLines(rows.map((r) => r[2]));
    for (const [j, prefix] of rows.slice(0, n)) hidden.set(j, prefix);
    if (n && !joined) blocks.push(-1);
    if (looseTail(texts, lineOf, i, hidden, partial) && !n && !joined) blocks.push(-1);
  });
  return { hidden, partial, blocks };
}
// What ends a line, written any way a print writes it, the items of a JSON or Python list included.
const LINE_END = /(\n|\r(?!\n|$)|<br[ \t]*\/?>|%0D%0A|%0[AD]|&#(?:1[03]|x0*[AD]);|[\f\u2028\u2029]|["'][ \t]*,[ \t]*["'])/i;
// The text with each private key body line hidden. `whole` holds the lines that are nothing else, which no other pass
// reads; `blocks` the line each block opens on, -1 where it has no BEGIN.
export function hideKeyBlocks(text: string): { text: string, whole: Set<number>, blocks: number[] } {
  const parts = text.split(LINE_END);
  const segments = parts.filter((part, k) => k % 2 === 0);
  let line = 0;
  const lineOf = segments.map((_, i) => (parts[2 * i + 1] === '\n' ? line++ : line));
  const { hidden, partial, blocks } = keyLines(segments, lineOf);
  const whole = new Set<number>();
  segments.forEach((segment, i) => {
    const stays = hidden.get(i);
    const [before, after] = [parts[2 * i - 1], parts[2 * i + 1]];
    const runs = partial.get(i);
    if (stays !== undefined) {
      parts[2 * i] = `${stays}${KEY_LINE}${segment.endsWith('\r') ? '\r' : ''}`;
      if ((before === undefined || before === '\n') && (after === undefined || after === '\n')) whole.add(lineOf[i] as number);
    } else if (runs) {
      parts[2 * i] = hideRuns(segment, runs);
    }
  });
  return { text: parts.join(''), whole, blocks: blocks.map((i) => (i < 0 ? -1 : lineOf[i] as number)) };
}
// A key on one line: the newlines written out (`\n` in JSON or an env value, doubled once per quoting) or turned to
// blanks (`echo $KEY`).
const INLINE_BODY = /(?:(?:Proc-Type|DEK-Info|Version|Comment|MessageID|Hash|Charset):[^\\\n-]*(?:-(?!----)[^\\\n-]*)*|\\+[rnt/]|[A-Za-z0-9+/=]+|[ \t]+)*/y;
const INLINE_LEAD = /^(?:\\+[rnt]|[ \t])*/;
const INLINE_TAIL_CHAR = /[A-Za-z0-9+/=\\]/;
// from a run's first backslash only, so a long run is read once
const WRITTEN_NEWLINE = /(?<!\\)\\+[rn]/g;
const BEGINS = new RegExp(KEY_BEGIN.source, 'g');
const ENDS = new RegExp(KEY_END.source, 'g');
// Where the written newlines and blanks at the end of a body start. A walk, since a pattern anchored at the end only is
// tried from every start.
function tailStart(body: string): number {
  let at = body.length;
  for (;;) {
    if (body[at - 1] === ' ' || body[at - 1] === '\t') at--;
    else if ((body[at - 1] === 'n' || body[at - 1] === 'r') && body[at - 2] === '\\') { at -= 2; while (body[at - 1] === '\\') at--; }
    else return at;
  }
}
export function hideInlineKeys(line: string): { text: string, count: number } {
  if (!line.includes('-----')) return { text: line, count: 0 };
  const spans: Array<[number, number]> = [];
  for (const begin of line.matchAll(BEGINS)) {
    const from = begin.index + begin[0].length;
    INLINE_BODY.lastIndex = from;
    const body = (INLINE_BODY.exec(line) as RegExpExecArray)[0];
    const lead = (INLINE_LEAD.exec(body) as RegExpExecArray)[0].length;
    const stop = tailStart(body);
    if (stop <= lead) continue;
    const data = body.slice(lead).split('\\/').join('/');
    const long = /^(?:[A-Za-z0-9+/]{16}|(?:Proc-Type|DEK-Info|Version|Comment|MessageID|Hash|Charset):)/.test(data) && /[A-Za-z0-9+/]{16}/.test(data);
    if (long || (/^\\+[rn]/.test(body) && line.startsWith('-----END', from + body.length))) spans.push([from + lead, from + stop]);
  }
  // a tail with no BEGIN on the line: what stands, newlines written out, before an END. Both lists run forward, so one
  // cursor over the spans above tells an overlap.
  const above = spans.length;
  let k = 0;
  for (const end of line.matchAll(ENDS)) {
    let at = end.index;
    while (at > 0 && INLINE_TAIL_CHAR.test(line[at - 1] as string)) at--;
    const body = line.slice(at, end.index);
    const stop = tailStart(body);
    if (stop === body.length || body.slice(0, stop).replace(WRITTEN_NEWLINE, '').length < 4) continue;
    const lead = (INLINE_LEAD.exec(body) as RegExpExecArray)[0].length;
    while (k < above && (spans[k] as [number, number])[1] <= at + lead) k++;
    if (!(k < above && (spans[k] as [number, number])[0] < at + stop)) spans.push([at + lead, at + stop]);
  }
  if (!spans.length) return { text: line, count: 0 };
  let text = '';
  let done = 0;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) { text += line.slice(done, a) + KEY_LINE; done = b; }
  return { text: text + line.slice(done), count: spans.length };
}
// HCL's embedded pass reads quoted strings only: `password = var.db_password` is an expression, not a `password=` pair
export const maskQuotedEmbedded = (line: string, mask: Masker) => line.replace(/"((?:[^"\\]|\\.)*)"/g, (all, v) => `"${maskEmbedded(v, mask)}"`);
export function maskFormatText(text: string, file: string, mask: Masker, count: (value: string) => unknown): string {
  const other = otherPairs(text, file);
  const kind = other ? other.kind : null;
  // the values judged whole - by key, position or kind; a password INSIDE a value is masked in place by the passes below
  const creds = new Set(other ? other.pairs.filter((p) => (p[2] ? pairCounts(p) : (credKey(p[0]) && !namesNoCredential(p[0]) && holdsCredential(p[0], p[1])) || PEM_PRIVATE.test(String(p[1])))).map((p) => String(p[1])) : []);
  const credValue = (k: string, v: string | null) => v !== '' && v !== null && (creds.has(v) || maskable(k, v));
  const dotenvToo = !kind || kind === 'ini' || kind === 'netrc' || kind === 'urls' || dotenvShaped(text, file);
  const lines = text.split(LINES);
  let pem = false;
  let gpg = false;
  let ppk = 0;
  let block = -1; // the indent of a YAML key whose block scalar holds a credential
  const keyLine = (line: string) => { count(line.trim()); return `${indentOf(line)}<private key line>`; };
  const out = lines.map((raw, idx) => {
    let line = raw;
    if (pem) { if (PEM_END.test(line)) { pem = false; return line; } return line.trim() ? keyLine(line) : line; }
    if (gpg) return line.trim() ? keyLine(line) : line;
    if (ppk > 0) { ppk--; return keyLine(line); }
    if (block >= 0) {
      if (!line.trim() || indentOf(line).length > block) {
        if (PEM_PRIVATE.test(line) && !PEM_END.test(line)) { pem = true; return line; }
        return !line.trim() || PEM_END.test(line) ? line : `${indentOf(line)}${mask(line.trim())}`;
      }
      block = -1;
    }
    if (PEM_PRIVATE.test(line) && !PEM_END.test(line)) pem = true;
    // a comment or blank line takes only the passes at the end
    const k = COMMENT_LINE.test(line) && kind !== 'xml' ? null : kind;
    if (k === 'pem' && GPG_PRIVATE.test(line)) { gpg = true; count(line.replace(/^\s*(?:Key:\s*)?/, '')); return line.replace(/^(\s*(?:Key:\s*)?).*$/, '$1<private key line>'); }
    if (k === 'ppk') {
      const p = line.match(PPK_PRIVATE);
      if (p) { ppk = Number(p[1]); return line; }
      const mac = line.match(/^(Private-MAC:\s*)(\S+)/);
      if (mac) return mac[1] + mask(mac[2] as string);
    }
    if (k === 'token') return line.replace(/\S+/, (v) => (holdsCredential('password', v) ? mask(v) : v));
    if (k === 'pgpass') {
      const f = pgpassSplit(line);
      const cut = pgpassCut(line);
      if (f.length === 5 && cut > 0 && holdsCredential('password', f[4])) return line.slice(0, cut) + mask(f[4] as string);
    }
    if (k === 'htpasswd') {
      const h = line.match(HTPASSWD_LINE);
      if (h && holdsCredential('password', h[2])) return line.slice(0, line.indexOf(':') + 1) + mask(h[2] as string);
    }
    if (k === 'spaced') {
      const s = line.match(SPACED_LINE);
      if (s && credValue(unquote(s[2] as string), unquote(s[4] as string))) return `${s[1]}${s[2]}${s[3]}${/^"/.test(s[4] as string) ? `"${mask(unquote(s[4] as string))}"` : mask(s[4] as string)}${s[5]}`;
    }
    if (k === 'hcl') {
      const h = line.match(HCL_ATTR);
      if (h && credValue(unquote(h[2] as string), h[4] as string)) return `${h[1]}${h[2]}${h[3]}"${mask(h[4] as string)}"${h[5]}`;
      return maskQuotedEmbedded(line, mask).replace(SECRET_SHAPE_G, (x) => mask(x));
    }
    if (k === 'xml') return maskEmbedded(maskXmlLine(line, mask, creds, file), mask).replace(SECRET_SHAPE_G, (x) => mask(x));
    if (k === 'yaml') {
      const lead = (line.match(/^\s*(?:-(?:\s+|$))*/) as RegExpMatchArray)[0];
      const c = line.slice(lead.length);
      const item = /-/.test(lead);
      const kv = item && c.match(/^([A-Za-z_][\w.-]*)=(.*)$/);
      if (kv) return credValue(kv[1] as string, unquote(kv[2] as string)) ? `${lead}${kv[1]}=${mask(unquote(kv[2] as string))}` : line;
      const m = c.match(YAML_KEY);
      if (m) {
        const key = (m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : (m[4] as string)).replace(/^:(?=\S)/, '');
        const rest = m[5] || '';
        if (YAML_BLOCK.test(rest)) {
          const body: string[] = [];
          for (let j = idx + 1; j < lines.length && (!(lines[j] as string).trim() || indentOf(lines[j] as string).length > lead.length); j++) body.push(lines[j] as string);
          const cut = body.reduce((least, l) => (l.trim() ? Math.min(least, indentOf(l).length) : least), Infinity);
          const v = body.map((l) => l.slice(Number.isFinite(cut) ? cut : 0)).join('\n').trim();
          if (credValue(key, v)) block = lead.length;
          return line;
        }
        const flow = rest.match(/^\{(.*)\}/);
        if (flow) {
          const at = line.lastIndexOf(rest);
          return line.slice(0, at) + rest.replace(/([{,]\s*)(?!\s)([^:,{}]+?)(?<!\s)(\s*:\s*)(?!\s)([^,{}]+?)(?<!\s)(\s*)(?=[,}])/g,
            (all, a, k, s, v, t) => (credValue(unquote(k), yamlScalar(v)) ? `${a}${k}${s}${mask(yamlScalar(v) as string)}${t}` : all));
        }
        const v = yamlScalar(rest);
        if (v && credValue(key, v)) { const at = line.lastIndexOf(rest); return line.slice(0, at) + rest.replace(v, () => mask(v)) + line.slice(at + rest.length); }
        return maskEmbedded(line, mask).replace(SECRET_SHAPE_G, (x) => mask(x));
      }
      if (item && c && creds.has(yamlScalar(c) as string)) return `${lead}${mask(yamlScalar(c) as string)}`;
    }
    if (k === 'ini') {
      // as written, spacing and all: `aws_secret_access_key = <set (40 chars)>`
      const i = line.match(/^(\s*)([A-Za-z_][\w.-]*|\/\/[^=\s]+)(\s*[=:]\s*)(.*)$/);
      if (i && maskable(i[2] as string, unquote(i[4] as string))) return `${i[1]}${i[2]}${i[3]}${mask(unquote(i[4] as string))}`;
      const sp = !i && extOf(file) === 'conf' && line.match(CONF_SPACED);
      if (sp && maskable(sp[1] as string, unquote(sp[2] as string))) {
        const at = line.indexOf(sp[2] as string, line.indexOf(sp[1] as string) + (sp[1] as string).length);
        return line.slice(0, at) + mask(unquote(sp[2] as string)) + line.slice(at + (sp[2] as string).length);
      }
    }
    if (k === 'netrc') {
      line = line.replace(/(\b(?:password|account)\s+)(\S+)/g, (all, head, v) => (holdsCredential('password', v) ? head + mask(v) : all));
    }
    const m = dotenvToo ? line.match(DOTENV_LINE) : null;
    // In the project's .sensitive-data every live value is masked, whatever its key is called.
    if (m && (kind === 'sensitive' ? isLive(unquote(m[2] as string)) : maskable(m[1] as string, unquote(m[2] as string)))) return `${m[1]}=${mask(unquote(m[2] as string))}`;
    if (m) { const v = unquote(m[2] as string); const inPlace = maskEmbedded(v, mask); if (inPlace !== v) return `${m[1]}=${inPlace}`; }
    // a URL on a line of its own (a git-credentials store); a dotenv pair was judged by its value above - `PWD=/home` is no password
    return (m ? line : maskEmbedded(line, mask)).replace(SECRET_SHAPE_G, (x) => mask(x));
  });
  return out.join('\n');
}
