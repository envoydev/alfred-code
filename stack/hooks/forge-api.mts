import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ApiCall, Compiled, CurlConfig, ForgeResult, Transport } from './forge-types.mts';
import { ANNOTATE, BRANCH, BUILT_WORD, MERGE, METHODS, READ, RELEASE } from './forge-constants.mts';
import { armedBy, bestVerb, conceptOf, nounsIn, result, tokens, unknownOf } from './forge-vocab.mts';


// ---- the API route -------------------------------------------------------------------------------------------------
// One HTTP call: its method, its path (lower-cased, no host or query), the body when it is visible on the call, and
// whether a body comes from a file or stdin the hook cannot read.
export function classifyApi(c: Compiled, call: ApiCall, transport: Transport): ForgeResult | null {
  const r = readApi(c, call, transport);
  // every URL the call names has to be on this machine, not only the first
  return r && [String(call.url || ''), ...call.others || []].every(onThisMachine) && (r.strength === 'unknown' || r.concept === BRANCH || r.concept === RELEASE) ? null : r;
}
// A server on this machine is a program under work unless its path is a forge's: its tags, branches and releases are its own
// data, and only a change-request act that reads as known still counts there.
const LOOPBACK = /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)/i;
const FORGE_PATH = /\/(?:repos|repositories|projects|_apis)\//i;
const onThisMachine = (url: string): boolean => LOOPBACK.test(url) && !FORGE_PATH.test(url);
// The other words of a call that may be a URL: with a scheme, a dotted host, or text the shell builds.
const URL_LIKE = /^(?:--url=)?(?:[a-z][a-z0-9+.-]*:\/\/|[$`]|[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:\/|$))/i;
function otherUrls(argv: string[], url: string): string[] {
  return argv.filter((a, i) => a !== url && URL_LIKE.test(a) && !CURL_BODY.test(argv[i - 1] ?? ''));
}
function readApi(c: Compiled, { method, url, body, bodyHidden }: ApiCall, transport: Transport): ForgeResult | null {
  const m = String(method || 'GET').toUpperCase();
  let p = String(url || '').replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/[?#].*$/, '').toLowerCase();
  if (p && !p.startsWith('/')) p = `/${p}`;
  p = p.replace(/\/+$/, '');
  if (/(?:^|\/)graphql$/.test(p)) {
    const text = String(body || '');
    const mut = /\bmutation\b[^{]*\{\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(text);
    if (!mut) return bodyHidden && m !== 'GET' ? result(MERGE, 'unknown', transport, 'a GraphQL call whose body the hook cannot read') : result(READ, 'known', transport, 'a GraphQL query');
    const words = tokens(mut[1]);
    const verb = bestVerb(c, words);
    const concept = verb && conceptOf(verb.cls, nounsIn(c, words), true);
    if (concept) return result(concept, 'known', transport, `GraphQL mutation ${mut[1]}`, concept === MERGE && armedBy(c, words) ? { armed: true } : {});
    return unknownOf(nounsIn(c, words), transport, `GraphQL mutation ${mut[1]} has no known verb`) || null;
  }
  const segs = tokens(p);
  const nouns = nounsIn(c, segs);
  const forgeish = nouns.change || nouns.release || nouns.ref || nouns.file || nouns.pipeline;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return forgeish ? result(READ, 'known', transport, `${m} ${p}`) : null;
  for (const rule of c.paths) {
    if (!rule.re.test(p)) continue;
    if (rule.concept === 'change.item') {
      const said = tokens(body);
      if (bestVerb(c, said) && bestVerb(c, said)?.cls === 'merge') return result(MERGE, 'known', transport, `${m} ${p} with a completing body`);
      if (bodyHidden) return result(MERGE, 'unknown', transport, `${m} ${p} with a body the hook cannot read`);
      return result(ANNOTATE, 'known', transport, `${m} ${p}`);
    }
    return result(rule.concept, 'known', transport, `${m} ${p}`);
  }
  return unknownOf(nouns, transport, `${m} ${p} matches no known forge path`);
}

// ---- the shell route -----------------------------------------------------------------------------------------------
export const baseName = (name: unknown): string => String(name || '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
export const isFlag = (w: string): boolean => /^-/.test(w);
export function flagValue(argv: string[], names: string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    for (const n of names) {
      if (a === n && i + 1 < argv.length) return argv[i + 1] as string;
      if (a.startsWith(`${n}=`)) return a.slice(n.length + 1);
      if (/^-[A-Za-z]$/.test(n) && a.startsWith(n) && a.length > 2 && !a.startsWith('--')) return a.slice(2);
    }
  }
  return null;
}
export const changeFromArgs = (argv: string[]): string | null => {
  const id = flagValue(argv, ['--id', '--iid', '--number']);
  if (id && /^\d+$/.test(id)) return id;
  for (const a of argv) {
    if (/^#?\d+$/.test(a)) return a.replace('#', '');
    const u = /\/(?:pull|pulls|merge_requests|pullrequest|pullrequests)\/(\d+)/.exec(a);
    if (u) return u[1] as string;
  }
  return null;
};
// R015: the branch a merge naming no number merges - '@' (the current branch) with no positional word, the one word it
// names, else null. A repo flag (`-R`, `--repo`) points at another repository, whose branches this checkout cannot read:
// null, today's rule. The word after a flag that takes a value is that value, never a branch.
const MERGE_VALUE_FLAGS: Record<string, Set<string>> = {
  gh: new Set(['-b', '--body', '-F', '--body-file', '-t', '--subject', '-A', '--author-email', '--match-head-commit', '-R', '--repo']),
  glab: new Set(['-m', '--message', '--squash-message', '--sha', '-R', '--repo']),
};
export function branchSelector(cli: unknown, rest: unknown[] | null | undefined): string | null {
  const words = (rest || []).map(String);
  if (words.some((w) => w === '-R' || w === '--repo' || w.startsWith('--repo=') || /^-R./.test(w))) return null;
  const takes = MERGE_VALUE_FLAGS[String(cli || '').toLowerCase()] || new Set();
  const positional: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (/^-/.test(w)) { if (!w.includes('=') && takes.has(w)) i++; continue; }
    positional.push(w);
  }
  if (!positional.length) return '@';
  return positional.length === 1 && !/^#?\d+$/.test(positional[0] as string) && !(positional[0] as string).includes('://') ? positional[0] as string : null;
}
// curl's -K / --config file (E-batch fn-10b): read up to CURL_CONFIG_MAX bytes from where the call runs, each line turned
// into argv words as curl reads it - `name = value`, `name: value`, `name value`, `--name value`, a bare switch, a quoted
// value - and parsed with the call's own. A file it cannot read (missing, stdin, past the cap, a config nested three deep)
// makes the call `unknown`, as a hidden body does: the gates ask, never pass it as a read.
const CURL_CONFIG_MAX = 64 * 1024;
function curlConfigWords(text: unknown): string[] {
  const out: string[] = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(-{0,2}[A-Za-z0-9][\w-]*)(?:\s*[=:]\s*|\s+|$)(.*)$/.exec(line);
    if (!m) continue;
    const name = (m[1] as string).startsWith('-') ? m[1] as string : (m[1] as string).length === 1 ? `-${m[1]}` : `--${m[1]}`;
    let value = (m[2] as string).trim();
    if (value.startsWith('"')) value = value.slice(1).replace(/"\s*$/, '').replace(/\\(.)/g, '$1');
    out.push(name);
    if (value !== '') out.push(value);
  }
  return out;
}
export function readCurlConfig(file: string | null | undefined, dir?: string): CurlConfig {
  if (!file || file === '-') return { why: 'stdin' };
  // E-batch final review M2: a descriptor names the CALL's stdin or a redirect, never a file the hook can read - its own stdin
  // is drained, so `-K /dev/stdin <<< ...` read as an empty config and the call passed. A non-file is refused by stat, before
  // an open a FIFO would block.
  if (/^\/dev\/(?:stdin|fd\/\d+)$|^\/proc\/self\/fd\/\d+$/.test(file)) return { why: `${file} is a descriptor` };
  const where = path.resolve(dir || process.cwd(), file.replace(/^~(?=\/|$)/, os.homedir()));
  let fd: number | undefined;
  try {
    if (!fs.statSync(where).isFile()) return { why: `${path.basename(where)} is not a regular file` };
    fd = fs.openSync(where, 'r');
    const buf = Buffer.alloc(CURL_CONFIG_MAX + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > CURL_CONFIG_MAX) return { why: `${path.basename(where)} is over 64KB` };
    return { words: curlConfigWords(buf.subarray(0, n).toString('utf8')) };
  } catch (err)
  {
    const code = (err as NodeJS.ErrnoException).code;
    return { why: `${path.basename(where)}: ${code || (err as Error).name}`, isUnmade: code === 'ENOENT' };
  }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}
// The short options of curl that take a value (curl --help all). One closes a cluster: its value is the rest of the word, else the next word.
const CURL_VALUED = 'AbCcDdEeFHKmoPQrTtUuwXxYyz';
const CURL_FORM = /^(?:-F|--form|--form-string)$/; // a form is a POST under -G too
const CURL_BODY = /^(?:-d|--data|--data-ascii|--data-raw|--data-binary|--data-urlencode|--json|-F|--form|--form-string)$/;
const CURL_LONG_VALUED = /^--(?:request|config|url|upload-file)$/;
const CURL_LONG_SKIPPED = /^--(?:url-query|proxy|preproxy|referer)$/; // the value may be a URL, and is not the call's
const CURL_CONFIG = /^(?:-K|--config(?:=.*)?)$/;
// What a command line says for itself that it sends, or where: a method, a body, an upload, a URL.
const CURL_SENDS = /^(?:-X|--request(?:=.*)?|-d|--data(?:-ascii|-raw|-binary|-urlencode)?|--json|-F|--form(?:-string)?|-T|--upload-file(?:=.*)?|--url(?:=.*)?|https?:\/\/.*)$/i;
// Whether curl's words hold one that no option takes as its value: a URL, spelled with its scheme or without.
function hasOperand(argv: string[]): boolean {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (!a.startsWith('-')) return true;
    if (CURL_BODY.test(a) || CURL_LONG_VALUED.test(a) || CURL_LONG_SKIPPED.test(a) || a === '--output' || (/^-[^-]$/.test(a) && CURL_VALUED.includes(a[1] as string))) i++;
  }
  return false;
}
// curl's argv with each short option, and a value joined to one, as a word of its own ('-sXPUT', '-d<body>').
function curlWords(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (CURL_BODY.test(a) || CURL_LONG_VALUED.test(a) || CURL_LONG_SKIPPED.test(a)) { out.push(a, ...argv.slice(++i, i + 1)); continue; }
    if (!/^-[^-]/.test(a)) { out.push(a); continue; }
    for (let k = 1; k < a.length; k++) {
      out.push(`-${a[k]}`);
      if (!CURL_VALUED.includes(a[k] as string)) continue;
      if (k + 1 < a.length) out.push(a.slice(k + 1)); else out.push(...argv.slice(++i, i + 1));
      break;
    }
  }
  return out;
}
// The flags of a forge CLI's api call that take a value, and its argv with a joined value ('--method=PUT', '-XPUT', '-X=PUT',
// '-iXPUT') as a word of its own.
const API_VALUED = new Set(['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template', '--hostname', '--cache', '--preview', '-p', '--form']);
function cliApiWords(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (API_VALUED.has(a)) { out.push(a, ...argv.slice(++i, i + 1)); continue; }
    const long = /^(--[\w-]+)=([\s\S]*)$/.exec(a);
    if (long && API_VALUED.has(long[1] as string)) { out.push(long[1] as string, long[2] as string); continue; }
    if (!/^-[^-]/.test(a)) { out.push(a); continue; }
    for (let k = 1; k < a.length; k++) {
      out.push(`-${a[k]}`);
      if (!API_VALUED.has(`-${a[k]}`)) continue;
      if (k + 1 < a.length) out.push(a.slice(k + 1).replace(/^=/, '')); else out.push(...argv.slice(++i, i + 1));
      break;
    }
  }
  return out;
}
// One HTTP call read off an API-capable command word, or null when the word is not one. A curl config the hook cannot read
// comes back as { unread: <why> }.
export function apiCallOf(c: Compiled, name: string, typed: string[], dir: string, depth = 0): ApiCall | null {
  const argv = name === 'curl' ? curlWords(typed) : typed;
  if (name === 'curl') {
    const own: string[] = [], extra: string[] = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i] as string;
      let file: string | null | undefined = null;
      if (a === '-K' || a === '--config') { file = argv[i + 1]; i++; }
      else if (a.startsWith('--config=')) file = a.slice(9);
      else { own.push(a); if (CURL_BODY.test(a) || CURL_LONG_SKIPPED.test(a) || (/^-[^-]$/.test(a) && CURL_VALUED.includes(a[1] as string))) own.push(...argv.slice(++i, i + 1)); continue; }
      if (depth >= 2) return { unread: 'a curl config nested past two levels' };
      const read = readCurlConfig(file, dir);
      if (!read.words)
      {
        const isAlone = !!read.isUnmade && !BUILT_WORD.test(file || '') && !extra.length && !hasOperand(argv)
          && !argv.some((w) => CURL_SENDS.test(w)) && argv.filter((w) => CURL_CONFIG.test(w)).length === 1;
        return { unread: `curl's config file (${read.why})`, ...(isAlone && file ? { unmadeFile: file } : {}) };
      }
      for (const word of read.words) extra.push(word);
    }
    if (extra.length) return apiCallOf(c, name, [...own, ...extra], dir, depth + 1);
    let method: string | null | undefined = null, url: string | null | undefined = null, body = '', bodyHidden = false, upload = false, get = false, form = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i] as string, next = argv[i + 1];
      if (a === '-X' || a === '--request') { method = next; i++; }
      else if (a.startsWith('--request=')) method = a.slice(10);
      else if (CURL_BODY.test(a)) {
        form ||= CURL_FORM.test(a);
        if (String(next || '').startsWith('@')) bodyHidden = true; else body += ` ${next || ''}`;
        i++;
      } else if (a === '-T' || a === '--upload-file') { upload = true; i++; }
      else if (a === '-G' || a === '--get') get = true;
      else if (a === '--url') { url = next; i++; }
      else if (CURL_LONG_SKIPPED.test(a) || (/^-[^-]$/.test(a) && CURL_VALUED.includes(a[1] as string))) i++;
      else if (/^https?:\/\//i.test(a)) url = url || a;
    }
    if (!url) return null;
    return { method: method || (upload ? 'PUT' : (body || bodyHidden) && (form || !get) ? 'POST' : 'GET'), url, body, bodyHidden, others: otherUrls(argv, url) };
  }
  if (name === 'wget') {
    const url = argv.find((a) => /^https?:\/\//i.test(a));
    if (!url) return null;
    const post = flagValue(argv, ['--post-data', '--body-data']);
    const file = flagValue(argv, ['--post-file', '--body-file']);
    return { method: flagValue(argv, ['--method']) || (post || file ? 'POST' : 'GET'), url, body: post || '', bodyHidden: !!file, others: otherUrls(argv, url) };
  }
  if (name === 'http' || name === 'https' || name === 'xh') {
    const pos = argv.filter((a) => !isFlag(a));
    let method: string | null = null;
    if (pos.length && METHODS.has((pos[0] as string).toUpperCase())) method = (pos.shift() as string).toUpperCase();
    const url = pos.shift();
    if (!url) return null;
    const items = pos.filter((a) => /[=:]/.test(a));
    return { method: method || (items.length ? 'POST' : 'GET'), url, body: items.join(' '), bodyHidden: false };
  }
  if (/^(?:invoke-restmethod|invoke-webrequest|irm|iwr)$/.test(name)) {
    // PowerShell takes a value behind a colon too: '-Method:Put'.
    const split = argv.flatMap((a) => { const m = /^(-[A-Za-z]+):(.+)$/.exec(a); return m ? [m[1] as string, m[2] as string] : [a]; });
    const lower = split.map((a) => (isFlag(a) ? a.toLowerCase() : a));
    const url = flagValue(lower, ['-uri']) || argv.find((a) => /^https?:\/\//i.test(a));
    if (!url) return null;
    return { method: flagValue(lower, ['-method']) || 'GET', url, body: flagValue(lower, ['-body']) || '', bodyHidden: !!flagValue(lower, ['-infile']) };
  }
  if ((name === 'gh' || name === 'glab' || name === 'tea') && argv[0] === 'api') {
    const words = cliApiWords(argv.slice(1));
    let method: string | null | undefined = null, url: string | null = null, body = '', bodyHidden = false, fields = false;
    for (let i = 0; i < words.length; i++) {
      const a = words[i] as string, next = words[i + 1];
      if (a === '-X' || a === '--method') { method = next; i++; continue; }
      // -F / --field reads a value opening with @ from a file (E-batch fn-10a); -f / --raw-field takes it as text.
      if (a === '-F' || a === '--field') { fields = true; if (/^[^=]*=@/.test(String(next || ''))) bodyHidden = true; else body += ` ${next || ''}`; i++; continue; }
      if (/^(?:-f|--raw-field|--form)$/.test(a)) { fields = true; body += ` ${next || ''}`; i++; continue; }
      if (a === '--input') { fields = true; bodyHidden = true; i++; continue; }
      if (API_VALUED.has(a)) { i++; continue; }
      if (!isFlag(a) && !url) url = a;
    }
    if (!url) return null;
    return { method: method || (fields ? 'POST' : 'GET'), url, body, bodyHidden };
  }
  if (name === 'az' && argv[0] === 'devops' && argv[1] === 'invoke') {
    const area = flagValue(argv, ['--area']) || '', resource = flagValue(argv, ['--resource']) || '';
    const route = flagValue(argv, ['--route-parameters']) || '';
    const id = (/(?:pullrequestid|id)=(\d+)/i.exec(route) || [])[1] || '0';
    return { method: flagValue(argv, ['--http-method']) || 'GET', url: `/${area}/${resource}/${id}`, body: '', bodyHidden: !!flagValue(argv, ['--in-file']) };
  }
  if (name === 'az' && argv[0] === 'rest') {
    const url = flagValue(argv, ['--url', '--uri', '-u']);
    if (!url) return null;
    const body = flagValue(argv, ['--body', '-b']) || '';
    return { method: flagValue(argv, ['--method', '-m']) || (body ? 'POST' : 'GET'), url, body: body.startsWith('@') ? '' : body, bodyHidden: body.startsWith('@') };
  }
  return null;
}
// Inline interpreter code (`node -e`, `python -c`, a heredoc into one) that makes a request - a `requestCalls` word in it:
// every URL in it is a call, its method sniffed from the code; a write path with no method the hook can see is `unknown`.
// Without a request call a URL is text the code prints or writes (replay 2026-10-23: four file edits asked, a deny in
// auto mode); a client no word names goes unasked.
export function interpreterCalls(c: Compiled, code: string): ForgeResult[] {
  const out: ForgeResult[] = [];
  if (!c.requestCall.test(code)) return out;
  const method = (/\bmethod\s*[:=]\s*['"]?(put|post|patch|delete|get)\b/i.exec(code) || /\brequests\.(put|post|patch|delete|get)\b/i.exec(code)
    || /['"](PUT|POST|PATCH|DELETE)['"]/.exec(code) || [])[1];
  const isGraphql = /\bmutation\b/.test(code);
  for (const m of code.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
    const url = m[0];
    const probe = classifyApi(c, { method: method || 'POST', url, body: isGraphql ? code : '', bodyHidden: false }, 'api');
    if (!probe) continue;
    if (method) out.push(probe);
    else if (probe.concept === READ) out.push(probe);
    else out.push({ ...probe, strength: 'unknown', why: `${probe.why} - inline code whose HTTP method the hook cannot see` });
  }
  return out;
}
