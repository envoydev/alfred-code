// guard-secret-value-pairs.mts - the pair readers of each credential file format (ini, netrc, pgpass, yaml, xml, hcl, dotenv ...) and the table that picks one.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include otherPairs, pairHoldsCredential and pairCounts.
import type { OtherPairs, Pair, PairReader } from './guard-secret-value-types.mts';
import { COMMENT_LINE, DOTENV_LINE, HCL_BLOCK, INI_LINE, INI_SECTION, LINES, PEM_PRIVATE, URL_CRED, baseOf, credKey, embeddedCredential, extOf, holdsCredential, isLive, kindByContent, kindByName, maskEmbedded, namesAKey, unnumbered, unquote } from './guard-secret-value-words.mts';
export const CONF_SPACED = /^\s*([A-Za-z_][\w.-]*)\s+("[^"]*"|[^\s;]+);?\s*$/;
const iniPairs: PairReader = (lines, meaningful, text, file) => {
  const out: Pair[] = [];
  const spaced = extOf(file) === 'conf';
  let section = '';
  for (const l of lines) {
    if (COMMENT_LINE.test(l)) continue;
    const sec = l.match(INI_SECTION);
    if (sec) {
      // a gitconfig `[url "https://user:<token>@host/"]` carries its credential in the section's own name, so the
      // section is named by its masked spelling, in its own pair and every key under it
      const raw = (sec[1] as string).trim();
      section = embeddedCredential(raw) ? maskEmbedded(raw, () => '<set>') : raw;
      if (section !== raw) out.push([section, raw]);
      continue;
    }
    const m = l.match(INI_LINE) || (spaced && l.match(CONF_SPACED));
    if (!m) continue;
    const v = unquote(m[2] as string);
    if (section) out.push([`${section}.${m[1]}`, v]);
    out.push([m[1] as string, v]);
  }
  return out;
};
const netrcPairs: PairReader = (lines, meaningful) => {
  const toks = meaningful.join(' ').split(/\s+/).filter(Boolean);
  const out: Pair[] = [];
  let machine = 'default';
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i] as string;
    if (t === 'machine') { machine = toks[++i] || machine; continue; }
    if (t === 'default') { machine = 'default'; continue; }
    if (/^(?:login|password|account)$/.test(t) && i + 1 < toks.length) { const v = toks[++i] as string; out.push([`${machine}.${t}`, v]); out.push([t, v]); }
  }
  return out;
};
// `.pgpass`: `host:port:database:user:password`, a `\:` or `\\` escaped inside a field.
export const pgpassSplit = (line: string): string[] => {
  const fields = [''];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) { (fields[fields.length - 1] as string) += (line[++i] as string); continue; }
    if (line[i] === ':' && fields.length < 5) { fields.push(''); continue; }
    (fields[fields.length - 1] as string) += (line[i] as string);
  }
  return fields;
};
const pgpassPairs: PairReader = (lines, meaningful) => meaningful.map(pgpassSplit).filter((f) => f.length === 5).map((f) => [f.slice(0, 4).join(':'), f[4] as string, 'pos']);
export const HTPASSWD_LINE = /^\s*([^:\s#]+):(\S+)\s*$/;
const htpasswdPairs: PairReader = (lines, meaningful) => (meaningful.map((l) => l.match(HTPASSWD_LINE)).filter(Boolean) as RegExpMatchArray[]).map((m) => [m[1] as string, m[2] as string, 'pos']);
// yarn v1's `.yarnrc`: `key value`, either side quoted.
export const SPACED_LINE = /^(\s*)("[^"]*"|[^\s"]+)(\s+)("[^"]*"|\S+)(\s*)$/;
const spacedPairs: PairReader = (lines, meaningful) => (meaningful.map((l) => l.match(SPACED_LINE)).filter(Boolean) as RegExpMatchArray[]).map((m) => [unquote(m[2] as string), unquote(m[4] as string)]);
export const PPK_PRIVATE = /^Private-Lines:\s*(\d+)\s*$/;
const ppkPairs: PairReader = (lines) => {
  const i = lines.findIndex((l) => PPK_PRIVATE.test(l));
  return i < 0 ? [] : [['private key', lines.slice(i + 1, i + 1 + Number(((lines[i] as string).match(PPK_PRIVATE) as RegExpMatchArray)[1])).join(''), 'always']];
};
const pemPairs: PairReader = (lines, meaningful, text) => [['private key', text.trim(), 'always']];
const tokenPairs: PairReader = (lines, meaningful) => [['token', (meaningful[0] as string).trim(), 'pos']];
const urlPairs: PairReader = (lines, meaningful) => {
  const out: Pair[] = [];
  for (const l of meaningful) { const m = l.match(URL_CRED) as RegExpMatchArray; out.push([m[2] as string, m[1] as string]); out.push(['password', m[1] as string]); }
  return out;
};
// YAML, read by indentation: a mapping key adds a segment to the path, a list item adds none (`users.user.token` in a
// kubeconfig), a `- KEY=VALUE` item is a pair of its own (a compose environment list), a block scalar (`key: |`) is
// one value, and a one-line flow map (`{user: a, password: b}`) its pairs. A Kubernetes Secret's `data` /
// `stringData` values are credentials by position, and so are bundler's host keys (`BUNDLE_GEMS__EXAMPLE__COM`).
export const YAML_KEY = /^("((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|((?:[^\s#'"{}[\]|>!&*%@,]|-(?=\S))[^#]*?))(?<!\s)\s*:(?:\s+((?:.*?\S)?))?\s*$/;
const YAML_ITEM = /^-(?:\s+|$)/;
export const YAML_BLOCK = /^[|>][+-]?\d*(?:\s+#.*)?$/;
export const yamlScalar = (raw: unknown): string | null => {
  let v = String(raw || '').trim().replace(/^(?:!!?\S*\s+|&\S+\s+)+/, '');
  if (/^\*/.test(v)) return null; // an alias carries no value of its own
  if (/^"/.test(v)) { const m = v.match(/^"((?:[^"\\]|\\.)*)"/); return m ? (m[1] as string) : v.slice(1); }
  if (/^'/.test(v)) { const m = v.match(/^'((?:[^']|'')*)'/); return m ? (m[1] as string).replace(/''/g, "'") : v.slice(1); }
  return v.replace(/(?<!\s)\s+#.*$/, '').trim();
};
const BUNDLER_HOST = /^BUNDLE_(?!BUILD__|MIRROR__)\S*__\S+$/;
// a list's items are credentials when the list is named for them, singular or plural (`tokens:`, `api_keys:`)
const listOfCredentials = (name: string) => [unnumbered(name), unnumbered(name).replace(/s$/i, '')].some((n) => credKey(n) && !namesAKey(n));
function yamlPairs(lines: string[], meaningful: string[], text: string, file: string): Pair[] {
  const out: Array<[string, string | null, string | undefined, number]> = [];
  const stack: Array<[number, string]> = [];
  let doc = 0;
  const secretDocs = new Set();
  const bundler = /(?:^|[\\/])\.bundle[\\/]config$/i.test(String(file));
  const push = (path: string, leaf: string, v: string | null) => {
    const mode = bundler && BUNDLER_HOST.test(leaf) ? 'pos' : undefined;
    out.push([path, v, mode, doc]);
    if (path !== leaf) out.push([leaf, v, mode, doc]);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (/^---(?:\s|$)/.test(line)) { doc++; stack.length = 0; continue; }
    if (COMMENT_LINE.test(line) || /^\.\.\.\s*$/.test(line)) continue;
    let indent = (line.match(/^\s*/) as RegExpMatchArray)[0].length;
    let c = line.slice(indent);
    let item = false;
    while (YAML_ITEM.test(c)) { const w = (c.match(YAML_ITEM) as RegExpMatchArray)[0].length; indent += w; c = c.slice(w); item = true; }
    while (stack.length && (stack[stack.length - 1] as [number, string])[0] >= indent) stack.pop();
    const parent = stack.map((s) => s[1]);
    const m = c.match(YAML_KEY);
    if (!m) {
      if (!item || !c) continue;
      const kv = c.match(/^([A-Za-z_][\w.-]*)=(.*)$/);
      if (kv) push([...parent, kv[1]].join('.'), kv[1] as string, unquote(kv[2] as string));
      else if (parent.length && listOfCredentials(parent[parent.length - 1] as string)) { const v = yamlScalar(c); if (v) out.push([parent.join('.'), v, 'pos', doc]); }
      continue;
    }
    const key = (m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3].replace(/''/g, "'") : (m[4] as string)).replace(/^:(?=\S)/, '');
    const path = [...parent, key].join('.');
    const rest = m[5] || '';
    if (!rest || /^#/.test(rest)) { stack.push([indent, key]); continue; }
    if (YAML_BLOCK.test(rest)) {
      const body: string[] = [];
      while (i + 1 < lines.length && (!(lines[i + 1] as string).trim() || ((lines[i + 1] as string).match(/^\s*/) as RegExpMatchArray)[0].length > indent)) body.push(lines[++i] as string);
      // a reduce, never a spread: a block of 130,000 lines overflowed the call stack (audit 2026-11-19 B6-S1)
      const cut = body.reduce((least, l) => (l.trim() ? Math.min(least, (l.match(/^\s*/) as RegExpMatchArray)[0].length) : least), Infinity);
      push(path, key, body.map((l) => l.slice(Number.isFinite(cut) ? cut : 0)).join('\n').trim());
      continue;
    }
    const flow = rest.match(/^\{(.*)\}\s*(?:#.*)?$/);
    if (flow) {
      // split at the colon, never by a pattern: blanks around a part cost a pattern the square of their length (G2-16)
      for (const part of (flow[1] as string).split(',')) { const at = part.indexOf(':'); if (at > 0) { const name = unquote(part.slice(0, at).trim() || part.slice(at - 1, at)); push(`${path}.${name}`, name, yamlScalar(part.slice(at + 1).trim())); } }
      continue;
    }
    const v = yamlScalar(rest);
    if (v === null) continue;
    if (!parent.length && key === 'kind' && v === 'Secret') secretDocs.add(doc);
    push(path, key, v);
  }
  return out.map(([k, v, mode, d]) => [k, v, mode || (secretDocs.has(d) && /^(?:string)?[dD]ata\./.test(k) ? 'pos' : undefined)]);
}
// XML: an element's text by its nested path (`settings.servers.server.password`), a `key="K" value="V"` or
// `name="K" value="V"` pair (a NuGet.Config, an appSettings block, a Spring bean property), a connection string by
// its `name` (a web.config), and any attribute whose own name is credential-shaped (`password="..."`, a publish
// profile's `userPWD`). maven's settings-security.xml keeps its master password under `master`.
const XML_TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][\s\S]*?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const XML_ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
export const xmlText = (s: string) => s.replace(/&(lt|gt|amp|quot|apos);/g, (all, e) => (({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e] as string));
export const localName = (n: string) => n.replace(/^[\w.-]+:/, '');
const PAIR_NAME_ATTR = /^(?:key|name)$/i;
export const PLAIN_ATTR = /^(?:key|name|value|id|type)$/i;
// The pairs one element's attributes carry: [name, value, attribute-to-mask].
export function xmlAttrPairs(attrText: string | undefined): Array<[string, string, string]> {
  const attrs = [...String(attrText || '').matchAll(XML_ATTR)].map((a) => [localName(a[1] as string), xmlText(a[2] !== undefined ? a[2] : (a[3] as string))]) as Array<[string, string]>;
  const get = (re: RegExp) => { const a = attrs.find(([n]) => re.test(n)); return a ? a[1] : undefined; };
  const out: Array<[string, string, string]> = [];
  const pairName = get(PAIR_NAME_ATTR);
  const value = get(/^value$/i);
  if (pairName !== undefined && value !== undefined) out.push([pairName, value, 'value']);
  const cs = get(/^connectionString$/i);
  if (pairName !== undefined && cs !== undefined) out.push([pairName, cs, 'connectionString']);
  for (const [n, v] of attrs) if (!PLAIN_ATTR.test(n) && !/^connectionString$/i.test(n)) out.push([n, v, n]);
  return out;
}
export const xmlMaster = (file: unknown, name: string) => /^settings-security\.xml$/i.test(baseOf(file)) && name === 'master';
function xmlPairs(lines: string[], meaningful: string[], text: string, file: string): Pair[] {
  const out: Pair[] = [];
  // each open element keeps its own nested path, so a deep or unclosed file is one pass
  const stack: Array<{ name: string, child: boolean, path: string }> = [];
  const under = (name: string) => { const top = stack[stack.length - 1]; return top ? `${top.path}.${name}` : name; };
  let buf = '';
  for (const m of text.matchAll(XML_TOKEN)) {
    if (m[1] !== undefined) { buf += m[1]; continue; }
    if (m[6] !== undefined) { buf += xmlText(m[6]); continue; }
    if (!m[3]) continue;
    const name = localName(m[3]);
    if (m[2]) {
      const top = stack.pop();
      const v = buf.trim();
      if (top && !top.child && v) {
        const mode = xmlMaster(file, top.name) ? 'pos' : undefined;
        out.push([top.path, v, mode]);
        if (stack.length) out.push([top.name, v, mode]);
      }
      buf = '';
      continue;
    }
    const open = stack[stack.length - 1];
    if (open) open.child = true;
    for (const [k, v, attr] of xmlAttrPairs(m[4])) {
      const own = attr === 'value' || attr === 'connectionString' ? k : `${name}.${k}`;
      out.push([under(own), v]);
      out.push([k, v]);
    }
    if (!m[5]) stack.push({ name, child: false, path: under(name) });
    buf = '';
  }
  // the first of each (name, value) pair stays; the name's length keeps the two apart in one key
  const seen = new Set<string>();
  return out.filter((p) => { const key = `${p[0].length}:${p[0]}${p[1]}`; return !seen.has(key) && Boolean(seen.add(key)); });
}
// HCL: a block's labels (or its type when it has none) are its segment - `credentials "app.terraform.io" { token =
// "..." }` is `app.terraform.io.token` - and only a QUOTED value is a value: `password = var.db_password` is an
// expression naming a variable, never a credential.
const HCL_OBJ = /^\s*([\w.-]+|"[^"]+")\s*=\s*\{\s*$/;
export const HCL_ATTR = /^(\s*)([\w.-]+|"[^"]+")(\s*=\s*)"((?:[^"\\]|\\.)*)"(\s*(?:(?:#|\/\/).*)?)$/;
function hclPairs(lines: string[]): Pair[] {
  const out: Pair[] = [];
  const stack: string[] = [];
  for (const l of lines) {
    if (/^\s*(?:#|\/\/|$)/.test(l)) continue;
    let m = l.match(HCL_BLOCK);
    if (m) { const labels = [...(m[2] as string).matchAll(/"([^"]*)"/g)].map((x) => x[1]); stack.push(labels.length ? labels.join('.') : (m[1] as string)); continue; }
    if ((m = l.match(HCL_OBJ))) { stack.push(unquote(m[1] as string)); continue; }
    if (/^\s*\}[\s,]*$/.test(l)) { stack.pop(); continue; }
    if ((m = l.match(HCL_ATTR))) {
      const k = unquote(m[2] as string);
      out.push([[...stack, k].join('.'), m[4] as string]);
      if (stack.length) out.push([k, m[4] as string]);
    }
  }
  return out;
}
// The project's own secret store (`<data root>/.secrets`, `.sensitive-data` before; the user's ruling of 2026-10-13): a dotenv whose EVERY
// value is a credential, whatever its key is called - DB_HOST and API_URL included, since the user put them there.
const sensitivePairs: PairReader = (lines) => (lines.map((l) => l.match(DOTENV_LINE)).filter(Boolean) as RegExpMatchArray[]).map((m) => [m[1] as string, unquote(m[2] as string), 'always']);
const READERS: Record<string, PairReader> = {
  sensitive: sensitivePairs, ini: iniPairs, netrc: netrcPairs, urls: urlPairs, pgpass: pgpassPairs, htpasswd: htpasswdPairs, spaced: spacedPairs,
  ppk: ppkPairs, pem: pemPairs, token: tokenPairs, yaml: yamlPairs, xml: xmlPairs, hcl: hclPairs,
};
export function otherPairs(text: string, file: string): OtherPairs | null {
  const lines = text.split(LINES);
  const meaningful = lines.filter((l) => !COMMENT_LINE.test(l));
  if (!meaningful.length) return null;
  const kind = kindByName(file) || kindByContent(text, meaningful, file);
  return kind ? { kind, pairs: (READERS[kind] as PairReader)(lines, meaningful, text, file) } : null;
}
export const pairHoldsCredential = (k: string, v: unknown): boolean => (credKey(k) && !namesAKey(k) && holdsCredential(k, v)) || embeddedCredential(v) || PEM_PRIVATE.test(String(v));
export const pairCounts = ([k, v, mode]: Pair) => (mode === 'always' ? isLive(v) : mode === 'pos' ? holdsCredential('password', v) : pairHoldsCredential(k, v));
