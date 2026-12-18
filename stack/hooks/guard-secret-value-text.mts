// guard-secret-value-text.mts - reading a file as text and judging it - encodings, a read window, JSON and JSONC, the dotenv shape - and the name-only credential test.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include secretIn and credentialByName.
import fs from 'node:fs';
import pathMod from 'node:path';
import type { ReadWindow } from './guard-secret-value-types.mts';
import { otherPairs, pairCounts, pairHoldsCredential } from './guard-secret-value-pairs.mts';
import { DOTENV_LINE, KEYSTORE_FILE, KEY_STORE, LINES, MAX_BYTES, NPMRC_FILE, SECRET_SHAPE, TEMPLATE_FILE, baseOf, kindByName, secretKeyIn, secretLineIn } from './guard-secret-value-words.mts';
// A key store is judged by its KIND, never its bytes: a PKCS#12, JKS or KeePass file is binary, and printing it hands
// the chat what an offline attack needs.
export const isKeyStore = (file: unknown) => KEYSTORE_FILE.test(baseOf(file));
// Whether a path is a credential file by its NAME alone, with no read: the kinds kindByName calls a pgpass, an htpasswd, a
// netrc, a token or the secrets store (a dotenv that is no template included), a key store, and a path ending in a
// well-known home credential file (`.npmrc`, `.pypirc`, `.git-credentials`, `.aws/credentials` among them). For a caller
// that judges a path it will not open, as the permission-park hook does.
// The credential files a home folder holds, as paths below it: the well-known list's home rows, and credentialByName's.
export const HOME_CREDENTIALS: readonly string[] = Object.freeze(['.aws/credentials', '.netrc', '.git-credentials', '.npmrc', '.pypirc', '.pgpass', '.docker/config.json', '.kube/config', '.config/gh/hosts.yml']);
const NAME_KINDS: ReadonlySet<string> = new Set(['pgpass', 'htpasswd', 'netrc', 'token', 'sensitive']);
// A key or a service account by its own name, with no dot to mark it: an SSH private key, a PEM or key file, a Google client or service
// account file. A public half (`id_rsa.pub`) is no match.
const KEY_FILE_NAME = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:_[\w-]+)?|credentials\.json|client_secrets?\.json|service[-_]?account[\w.-]*\.json|.+\.(?:pem|key|ppk))$/i;
export function credentialByName(file: string): boolean {
  try {
    const kind = kindByName(file);
    if (kind && NAME_KINDS.has(kind)) return true;
    if (isKeyStore(file) || KEY_FILE_NAME.test(baseOf(file))) return true;
    const path = String(file).replace(/\\/g, '/').toLowerCase();
    return HOME_CREDENTIALS.some((rel) => path === rel.toLowerCase() || path.endsWith(`/${rel.toLowerCase()}`));
  } catch { return true; }   // a name that cannot be read is judged a credential: the caller parks
}
// Judge one file by CONTENT: the key that makes it a credential file, or null. JSON first (a
// settings.json, .mcp.json, appsettings.json), then the formats above, then dotenv (a `.conf` holding `export
// KEY=value` lines is read both ways); anything else - source code, docs - is never a credential file here (source
// dumps are guard-read-whole-file's concern).
// A translation bundle's own tree: `src/assets/i18n/en.json`, `locales/uk/common.json`. The path
// is the only tell a one-word label has, and a stack that keeps credentials in a locales directory
// is a shape nobody ships - the accepted gap is stated rather than guessed at.
export const TRANSLATION_PATH = /(?:^|[\\/])(?:i18n|locales?|translations?|lang|langs)[\\/]/i;
export const dotenvShaped = (text: string, file: unknown) => DOTENV_LINE.test(text.split(LINES).find((l) => l.trim() && !l.trim().startsWith('#')) || '') && !NPMRC_FILE.test(String(file));
// A credential file is text in the encoding its writer chose: Windows PowerShell 5 writes UTF-16LE with a BOM, and those
// bytes read as UTF-8 never form a KEY=value line (review item 5 of 2.1.6). A BOM decides it; without one, NUL bytes on
// every other position of the first 64 bytes and none on the rest decide it. Every route reads through here - the
// content judgment, the presence read and the redacted view.
function swap16(buf: Buffer): Buffer { const b = Buffer.from(buf.subarray(0, buf.length - (buf.length % 2))); return b.swap16(); }
// The first `bytes` of a file (HK-07: past MAX_BYTES only the head is read).
function headBytes(file: string, bytes: number): Buffer {
  const fd = fs.openSync(file, 'r');
  try { const buf = Buffer.alloc(bytes); return buf.subarray(0, fs.readSync(fd, buf, 0, bytes, 0)); } finally { fs.closeSync(fd); }
}
// UTF-16's byte order ('le-bom', 'be-bom', 'le', 'be'), or null for UTF-8.
function wideOf(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xfe) return 'le-bom';
  if (buf[0] === 0xfe && buf[1] === 0xff) return 'be-bom';
  const head = buf.subarray(0, 64);
  if (head.length >= 4) {
    let even = 0; let odd = 0;
    for (let i = 0; i < head.length; i++) if (head[i] === 0) { if (i % 2) odd++; else even++; }
    const half = head.length >> 1;
    if (even === 0 && odd >= half * 0.9) return 'le';
    if (odd === 0 && even >= half * 0.9) return 'be';
  }
  return null;
}
function decodeText(buf: Buffer): string {
  const wide = wideOf(buf);
  if (wide === 'le-bom') return buf.subarray(2).toString('utf16le');
  if (wide === 'be-bom') return swap16(buf.subarray(2)).toString('utf16le');
  if (wide === 'le') return buf.toString('utf16le');
  if (wide === 'be') return swap16(buf).toString('utf16le');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}
export function readText(file: string, bytes: number = Infinity): string { return decodeText(bytes === Infinity ? fs.readFileSync(file) : headBytes(file, bytes)); }
// The lines a Read window asks for (1-based `offset`, `limit` lines; Claude Code's Read takes 2000 by default), read in
// chunks up to MAX_BYTES of them; a window past WINDOW_SCAN bytes into the file is not reached (null). UTF-8 only: a
// UTF-16 file is judged by its head.
const WINDOW_SCAN = 64 * 1024 * 1024;
function windowText(file: string, window: ReadWindow): string | null {
  const from = Math.max(1, Math.floor(Number(window.offset) || 1));
  const count = Math.max(1, Math.floor(Number(window.limit) || 2000));
  const fd = fs.openSync(file, 'r');
  try {
    const chunk = Buffer.alloc(64 * 1024);
    const out = [];
    let kept = 0;
    let line = 1;
    let start = from === 1 ? 0 : -1; // where the window's bytes start in the current chunk
    for (let pos = 0; pos < WINDOW_SCAN;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, pos);
      if (!n) break;
      let i = 0;
      for (; i < n; i++) {
        if (chunk[i] !== 10) continue;
        line++;
        if (line === from) start = i + 1;
        if (line === from + count) break;
      }
      if (start >= 0) {
        const part = chunk.subarray(start, Math.min(i + 1, n));
        out.push(Buffer.from(part));
        kept += part.length;
        start = 0;
      }
      if (line >= from + count || kept >= MAX_BYTES) return Buffer.concat(out).subarray(0, MAX_BYTES).toString('utf8');
      pos += n;
    }
    return out.length ? Buffer.concat(out).subarray(0, MAX_BYTES).toString('utf8') : null;
  } finally { fs.closeSync(fd); }
}
// A JSON document cut at MAX_BYTES (or a window inside one) no longer parses: its `"key": "value"` pairs are judged one by
// one, the way the whole document's would be (HK-07: a 910KB terraform state's `"password"`).
export const JSON_PAIR_RE = /("((?:[^"\\\n]|\\.){1,200})"\s*:\s*")((?:[^"\\\n]|\\.){0,4000})"/g;
// A JSON string's escapes read as the parser reads them; a malformed escape keeps the raw text.
export const jsonUnescape = (raw: string) => { try { return JSON.parse(`"${raw}"`); } catch { return raw; } };
// Every `"key": "value"` pair on one line, [key, value] - the reading of a JSON no parser takes (SG1-F2).
export const jsonPairs = (text: unknown): Array<[string, string]> => [...String(text).matchAll(JSON_PAIR_RE)].map((m) => [jsonUnescape(m[2] as string), jsonUnescape(m[3] as string)]);
function jsonPairIn(text: string, labels: boolean): string | null {
  for (const [k, v] of jsonPairs(text)) if (labels ? SECRET_SHAPE.test(v) : pairHoldsCredential(k, v)) return k;
  return null;
}
// SG1-F2 (3.12): a `.json` / `.jsonc` the strict parser rejects - JSONC's `//` and `/* */` comments (a tsconfig,
// `.vscode/settings.json`, a devcontainer), a trailing comma, a truncated file - was judged by no reader, so a credential
// in one passed the Read, Grep and MCP routes, `--presence` said `absent` and `--redacted` printed it. Such a file is
// read leniently (`jsonDoc`), and one no lenient read parses (a truncated file) by its `"key": "value"` pairs.
// `.code-workspace` is VS Code's workspace file, JSONC like `.vscode/settings.json` (review of bb686875, I2).
export const JSONISH_FILE = /\.(?:jsonc?|json5|code-workspace)$/i;
// JSONC's comments and trailing commas removed OUTSIDE strings. Two string-aware passes, so a `//` or `/*` inside a
// string (`"https://..."`) and a `,}` inside one stay text. A string ends at its closing quote or, unterminated, at
// the line's end (JSON allows no raw newline in one), so a torn string swallows no later line. The result may still not
// parse (a truncated file); the caller then reads the pairs.
function stripJsonc(text: string): string {
  const stringEnd = (s: string, i: number): number => { let j = i + 1; while (j < s.length && s[j] !== '"' && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1; return Math.min(j + 1, s.length); };
  let bare = '';
  for (let i = 0; i < text.length;) {
    if (text[i] === '"') { const j = stringEnd(text, i); bare += text.slice(i, j); i = j; continue; }
    if (text.startsWith('//', i)) { const j = text.indexOf('\n', i); i = j < 0 ? text.length : j; continue; } // the newline stays
    if (text.startsWith('/*', i)) { const j = text.indexOf('*/', i + 2); bare += ' '; i = j < 0 ? text.length : j + 2; continue; }
    bare += text[i++];
  }
  let out = '';
  for (let i = 0; i < bare.length;) {
    if (bare[i] === '"') { const j = stringEnd(bare, i); out += bare.slice(i, j); i = j; continue; }
    // a comma whose next non-blank character closes an object or array is a trailing comma
    if (bare[i] === ',') {
      let j = i + 1;
      while (j < bare.length && /\s/.test(bare[j] as string)) j++;
      if (bare[j] === '}' || bare[j] === ']') { i++; continue; }
    }
    out += bare[i++];
  }
  return out;
}
// The document a JSON text holds - strict first, then, for a `.json` / `.jsonc` file only, the lenient read - or
// undefined when neither parses (`null` is a document: the text `null`).
export function jsonDoc(text: string, file: unknown): unknown {
  try { return JSON.parse(text); } catch { /* not strict JSON */ }
  if (!JSONISH_FILE.test(String(file))) return undefined;
  try { return JSON.parse(stripJsonc(text)); } catch { return undefined; }
}
// `window`: a Read's { offset, limit } - judged on its own lines when the file is past MAX_BYTES.
export function secretIn(file: string, window: ReadWindow | null = null): string | null {
  let text;
  let cut = false;
  if (TEMPLATE_FILE.test(pathMod.basename(String(file)))) return null;
  try {
    const size = fs.statSync(file).size;
    if (size > 0 && isKeyStore(file)) return KEY_STORE;
    cut = size > MAX_BYTES;
    const raw = cut ? headBytes(file, MAX_BYTES) : fs.readFileSync(file);
    text = cut && window && !wideOf(raw) ? windowText(file, window) : decodeText(raw);
    if (text == null) return null;
  } catch { return null; }
  const labels = TRANSLATION_PATH.test(String(file));
  const doc = jsonDoc(text, file);
  if (doc !== undefined) return secretKeyIn(doc, '', 0, labels);
  // not JSON, cut at MAX_BYTES, or a `.json` / `.jsonc` no lenient read parses (SG1-F2: a truncated file): its pairs
  if (cut || JSONISH_FILE.test(String(file))) { const hit = jsonPairIn(text, labels); if (hit) return hit; }
  const other = otherPairs(text, file);
  if (other) for (const p of other.pairs) if (pairCounts(p)) return p[0];
  return dotenvShaped(text, file) ? secretLineIn(text) : null;
}
