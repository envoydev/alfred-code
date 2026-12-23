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
