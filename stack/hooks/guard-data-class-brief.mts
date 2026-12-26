// guard-data-class-brief.mts - the pure judges of an outside query, and the git and file reads they lean on - the texts a call carries, the tokens that name project code, the rewritten brief.
// Moved out of guard-data-class-command.mts unchanged (file-splits plan, task A8); its functions include rewriteBrief, judgedTexts, runGit and relativizeTokens.
import fs from 'fs';
import { spawnSync } from 'child_process';
import path from 'path';
import { createRequire } from 'node:module';
import { CODE_MARKER, CODE_TEXT_MIN_LENGTH, DEADLINE_ENV, DOC_SERVERS, EGRESS_DEADLINE_MS, GIT_FATAL_STATUS, GIT_MAX_BUFFER, GIT_READ_TIMEOUT_MS, HEAD_BYTES, LIST_FILE, MARKER, NAMES_EXCLUDE_GLOBS, NAMES_EXCLUDE_MAGIC, NAME_CANDIDATES_MAX, NAME_MIN_LENGTH, PUBLIC_SET, QUERY_FIELDS, SPLIT, TOKENS_MAX, WINDOWS_ABSOLUTE } from './guard-data-class-pii.mts';
import type { Alias, EgressFindings, GitResult } from './guard-data-class-types.mts';
const require = createRequire(import.meta.url);
export function serverOf(toolName: unknown): string | null {
  const m = /^mcp__(.+?)__.+$/.exec(String(toolName || ''));
  if (!m) return null;
  const server = (m[1] as string);
  if (server.startsWith('plugin_')) {
    const rest = server.slice('plugin_'.length);
    return rest.slice(rest.lastIndexOf('_') + 1) || null;
  }
  return bareServer(server);
}
// A claude.ai connector's server is `claude_ai_<Name>`: the name is what follows the prefix.
const bareServer = (server: string): string => server.replace(/^claude_ai_(?=.)/, '');

export function judgedTexts(toolName: unknown, input: unknown, extraServers?: string[] | null): string[] | null {
  const inp = ((input && typeof input === 'object' ? input : {}) as Record<string, unknown>);
  if (toolName === 'WebSearch') return typeof inp.query === 'string' && inp.query ? [inp.query] : [];
  if (toolName === 'WebFetch') {
    if (typeof inp.url !== 'string') return [];
    let url;
    try {
      url = new URL(inp.url);
    } catch {
      return [];
    }
    const values: string[] = [];
    for (const v of url.searchParams.values()) if (v) values.push(v);
    return values;
  }
  const server = serverOf(toolName);
  if (!server) return null;
  const known = DOC_SERVERS.concat(extraServers || []).map((s) => bareServer(String(s)).toLowerCase());
  if (!known.includes(server.toLowerCase())) return null;
  return QUERY_FIELDS.filter((f) => typeof inp[f] === 'string' && inp[f]).map((f) => (inp[f] as string));
}

export function tokensOf(text: unknown): string[] {
  const out: string[] = [];
  for (const raw of String(text).split(SPLIT)) {
    if (!raw) continue;
    // the sentence's own punctuation goes first: 'in src/a.js:42:', 'why applyDiscount?'
    const token = raw.replace(/(?<![.:!?])[.:!?]+$/, '').replace(/:\d+(?::\d+)?$/, '');
    if (token) out.push(token);
    if (out.length >= TOKENS_MAX) break;
  }
  return out;
}

// A token as git spells a path: forward slashes, no leading ./ or ../ steps.
const asPath = (token: string): string => token.replace(/\\/g, '/').replace(/^(?:\.{1,2}\/)+/, '');
// The names in a token: `Book.total`, `Book::total` and `Book#total` hold two.
const nameParts = (token: string): string[] => token.split(/\.|::|#/);

export function pathCandidates(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    if (/[*?[\]{}]|:\(/.test(t)) continue;
    const c = asPath(t);
    if (!t.replace(/\\/g, '/').includes('/') || !/\.[A-Za-z0-9]+$/.test(c)) continue;
    if (!c || c.split('/').includes('..')) continue;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

export function isAbsoluteToken(token: string): boolean {
  return token.startsWith('/') || WINDOWS_ABSOLUTE.test(token);
}

function insideRoot(token: string, root: string): string | null {
  const flavour = WINDOWS_ABSOLUTE.test(token) ? path.win32 : path.posix;
  const rootIsWindows = WINDOWS_ABSOLUTE.test(root);
  if ((flavour === path.win32) !== rootIsWindows) return null;
  const rel = flavour.relative(root, token);
  if (!rel || rel === '..' || rel.startsWith('..' + flavour.sep) || flavour.isAbsolute(rel)) return null;
  return rel.split(flavour.sep).join('/');
}

export function relativizeTokens(tokens: string[], roots: string[]): { tokens: string[], aliases: Alias[] } {
  const kept: string[] = [];
  const aliases: Alias[] = [];
  for (const token of tokens) {
    if (!isAbsoluteToken(token)) {
      kept.push(token);
      continue;
    }
    const rel = roots.map((root) => insideRoot(token, root)).find((r): r is string => r !== null);
    if (rel === undefined) continue;
    kept.push(rel);
    aliases.push({ token, rel });
  }
  return { tokens: kept, aliases };
}

export function trackedArgv(file: unknown): string[] {
  const parts = String(file).split(/[\\/]/);
  return ['ls-files', '--error-unmatch', '--', (parts[parts.length - 1] as string)];
}

export function pathsArgv(candidates: string[]): string[] {
  return ['ls-files', '-z', '--'].concat(candidates.map((c) => ':(top,glob)**/' + c));
}

const namesPathspecs = (): string[] => ['--', ':/'].concat(NAMES_EXCLUDE_GLOBS.map((glob) => NAMES_EXCLUDE_MAGIC + glob));
// Every place a name stands at all: fixed strings, which git finds far faster than the declaration shapes below.
export function presentArgv(candidates: string[]): string[] {
  return ['grep', '-o', '-h', '-I', '-F'].concat(candidates.flatMap((c) => ['-e', c]), namesPathspecs());
}
// One alternation for all the names: git tries each pattern on each line, so a pattern per name multiplied the time.
export function namesArgv(candidates: string[]): string[] {
  const names = `(${candidates.map((c) => c.replace(/\$/g, '\\$')).join('|')})`;
  return ['grep', '-o', '-h', '-I', '-E',
    '-e', `(function|class|def|interface|type|enum|struct|record|func|fn|module|namespace)[[:space:]]+${names}([^[:alnum:]_$]|$)`,
    '-e', `(^|[^[:alnum:]_$.])${names}([[:space:]]*:[[:space:]]*((async[[:space:]]+)?function|async[[:space:]]*\\()|[[:space:]]*=[[:space:]]*(async[[:space:]]+)?(function|\\())`,
  ].concat(namesPathspecs());
}

export function pathsFound(lsOutput: unknown, candidates: string[]): string[] {
  const listed = String(lsOutput).split('\0').filter(Boolean);
  return candidates.filter((c) => listed.some((p) => p === c || p.endsWith('/' + c)));
}

function wholeWord(line: string, name: string): boolean {
  const escaped = name.replace(/\$/g, '\\$');
  return new RegExp('(?:^|[^A-Za-z0-9_$])' + escaped + '(?:[^A-Za-z0-9_$]|$)').test(line);
}

export function namesFound(grepOutput: unknown, candidates: string[]): string[] {
  const lines = String(grepOutput).split(/\r?\n/).filter(Boolean);
  return candidates.filter((c) => lines.some((l) => wholeWord(l, c)));
}

export function codeLines(text: unknown): number {
  const src = String(text);
  if (src.length < CODE_TEXT_MIN_LENGTH) return 0;
  let total = 0;
  let dense = false;
  let withMarker = 0;
  for (const line of src.split(/\r?\n/)) {
    const n = (line.match(MARKER) || []).length;
    if (n) withMarker++;
    if (n >= 2) dense = true;
    total += n;
  }
  return dense || total >= 3 ? withMarker : 0;
}

export function egressFindings(text: unknown, found: { paths?: string[] | undefined, names?: string[] | undefined } | null | undefined): EgressFindings {
  const paths = (found && found.paths) || [];
  const names = (found && found.names) || [];
  const lines = codeLines(text);
  return { paths: paths.slice(), names: names.slice(), codeLines: lines, any: paths.length > 0 || names.length > 0 || lines > 0 };
}

export function nameCandidates(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    for (const part of nameParts(t)) {
      if (out.length >= NAME_CANDIDATES_MAX) return out;
      if (part.length < NAME_MIN_LENGTH || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(part)) continue;
      if (!/.[A-Z]/.test(part) && !/[A-Za-z]_[A-Za-z]/.test(part)) continue;
      if (PUBLIC_SET.has(part) || out.includes(part)) continue;
      out.push(part);
    }
  }
  return out;
}

export function rewriteBrief({ tool, text, paths, names, codeLines: lines, aliases }: { tool: string, text: unknown, paths: string[], names: string[], codeLines: number, aliases?: Alias[] | undefined }): string {
  const removed = paths.concat(names);
  if (lines > 0) removed.push(lines === 1 ? '1 code line' : `${lines} code lines`);
  const pathSet = new Set(paths.concat((aliases || []).filter((a) => paths.includes(a.rel)).map((a) => a.token)));
  const nameSet = new Set(names);
  const kept = String(text)
    .split(/\r?\n/)
    .filter((l) => !(lines > 0 && CODE_MARKER.test(l)))
    .join(' ')
    .split(/\s+/)
    .filter((w) => {
      if (!w) return false;
      return !tokensOf(w).some((t) => pathSet.has(t) || pathSet.has(asPath(t)) || nameParts(t).some((p) => nameSet.has(p)));
    });
  const example = kept.length >= 2 ? ` e.g. "${kept.join(' ')}",` : '';
  return [
    `Blocked: this ${tool} query sends project code to a third-party service.`,
    `Remove: ${removed.join(', ')}.`,
    'Keep: the language and its version, public library and API names, the error type and its generic message, the behaviour.',
    `Search again in general terms,${example} then apply the answer to the local code.`,
    'The code itself never leaves this session.',
  ].join('\n');
}

export function askText(route: string, path: string, detail: string, listFile?: string | null): string {
  const clear = listFile === null ? '' : ` a '!${path}' line in ${listFile === undefined ? LIST_FILE : listFile} clears it for good.`;
  if (route === 'document') {
    return `Read of ${path}: it is a business document (${detail}) - price lists, HR files and contracts belong only in an AI cleared for them; allow only if this document is cleared for this AI;${clear}`.replace(/;$/, '.');
  }
  return `Read of ${path}: it looks like a data dump (${detail}); real personal or production records should not enter this transcript - use a synthetic or anonymized sample; allow only if this data is cleared for this AI;${clear}`.replace(/;$/, '.');
}

export function denyText(route: string, path: string, detail: unknown): string {
  const shown = String(detail).replace(/listed in \S*\.sensitive-paths/g, 'listed as sensitive').replace(/\S*\.sensitive-paths/g, 'listed as sensitive');
  const what = route === 'document' ? `it is a business document (${shown})` : `it looks like a data dump (${shown})`;
  return `Blocked: Read of ${path}: ${what}, and nobody is here to clear it. Work from a synthetic sample, or leave this read to the user.`;
}

export const elapsedMs = () => Math.round(process.uptime() * 1000);

export function deadlineMs(env: Record<string, string | undefined>): number {
  const raw = String(env[DEADLINE_ENV] || '').trim();
  return /^[1-9]\d*$/.test(raw) ? Number(raw) : EGRESS_DEADLINE_MS;
}

export function runGit(argv: string[], cwd: string, timeout: number): GitResult {
  let result;
  try {
    // gitSafe sets windowsHide: true on every call.
    const [command, args, options] = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(argv, { cwd, timeout, maxBuffer: GIT_MAX_BUFFER });
    const call: [string, string[], import('child_process').SpawnSyncOptionsWithStringEncoding] = [command, args, { ...options, encoding: 'utf8' }];
    result = spawnSync(...call);
  } catch {
    return { kind: 'fail', stdout: '' };
  }
  if (result.error) {
    const kinds: Record<string, string> = { ETIMEDOUT: 'timeout', ENOENT: 'absent' };
    const code = 'code' in result.error && typeof result.error.code === 'string' ? result.error.code : '';
    return { kind: kinds[code] || 'fail', stdout: '' };
  }
  if (result.status === GIT_FATAL_STATUS) return { kind: 'norepo', stdout: '' };
  return { kind: 'done', status: result.status, stdout: result.stdout || '' };
}

export function isTracked(file: string): boolean {
  const result = runGit(trackedArgv(file), path.dirname(file), GIT_READ_TIMEOUT_MS);
  return result.kind === 'done' && result.status === 0;
}

export function readHead(file: string, size: number): string | undefined {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(Math.min(size, HEAD_BYTES));
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    // a UTF-16 mark at the start: Excel's 'Unicode Text' export
    const utf16 = count > 1 && buffer[0] === 0xff && buffer[1] === 0xfe;
    return buffer.subarray(0, count).toString(utf16 ? 'utf16le' : 'utf8');
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export const realOf = (p: string): string => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

export function insideRel(base: string, target: string): string | null {
  const rel = path.relative(base, target);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

export function relativeTo(root: string, file: string): string | null {
  const direct = insideRel(root, file);
  if (direct !== null) return direct;
  const realRoot = realOf(root);
  const lexical = insideRel(realRoot, file);
  return lexical !== null ? lexical : insideRel(realRoot, realOf(file));
}
