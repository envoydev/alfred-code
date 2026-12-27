import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Compiled, Dict, ForgeResult, McpOptions, ToolAdapters } from './forge-types.mts';
import { BRANCH, DOWNLOAD_WORDS, MERGE, METHODS, NUMBER_RE, PIPELINE, RELEASE, WATCH } from './forge-constants.mts';
import { baseLexicon } from './forge-lexicon.mts';
import { armedBy, bestVerb, conceptOf, nounsIn, result, tokens, unknownOf } from './forge-vocab.mts';
import { classifyApi } from './forge-api.mts';
const require = createRequire(import.meta.url);


// ---- the MCP route -------------------------------------------------------------------------------------------------
// A tool of a known LOCAL type - a navigation, documentation or memory server's, the adapter table's types (built by
// scripts/tool-adapters.mts, read from the capture skill beside the hooks) - can move no remote ref, under any registration
// (no-MCP spec N6, 2026-10-24: the stack ships no server, so this replaces the old exemption of the stack's own names). A
// browser, desktop or mobile tool can act outward and is judged. No table beside the hooks: no tool is exempt.
const LOCAL_JOBS = new Set(['navigation', 'documentation', 'memory']);
let localTools: Set<string> | null = null;
export function localTool(toolName: unknown): boolean {
  const m = /^mcp__.+__(.+)$/.exec(String(toolName || ''));
  if (!m) return false;
  if (!localTools) {
    localTools = new Set();
    try {
      const table: ToolAdapters = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'skills', 'capture-preferences', 'scripts', 'tool-adapters.json'), 'utf8'));
      for (const type of Object.values(table.types || {})) {
        const jobs = Object.keys((type && type.jobs) || {});
        if (jobs.length && jobs.every((j) => LOCAL_JOBS.has(j))) for (const t of type.tools || []) localTools.add(String(t));
      }
    } catch { /* no table: nothing is exempt */ }
  }
  return localTools.has(m[1] as string);
}
const keyValue = (input: Dict, keys: string[]): string | null => { for (const k of keys) { const v = input[k]; if (typeof v === 'string' || typeof v === 'number') return String(v); } return null; };
// FORGE-SHAPED: a branch, tag, file or release word means a git ref only on a forge server - Supabase and Neon branch a
// database, Sentry releases a build, AWS tags a resource, a local git server commits to disk. Shaped: the input names a
// remote repository (owner + repo, a `group/project` path, a repository id); or the server's key carries a forge word and
// the input is not a local checkout's (a `repo_path`, an absolute path); or the MCP configs launch it as a forge server
// (forgeServersOf, read only when the first two say no). A change-request word and a push are every server's.
const LOCAL_KEY = /^(?:repo_?path|repository_?path|local_?path|cwd|dir|directory|working_?dir|workdir|worktree)$/i;
const ABS_PATH = /^(?:\/|~[\\/]|[A-Za-z]:[\\/]|\\\\)/;
function coordinates(inp: Dict): boolean {
  const s = (k: string): string | null => (typeof inp[k] === 'string' && inp[k] ? inp[k] as string : null);
  if ((s('owner') || s('org') || s('organization') || s('namespace') || s('workspace')) && (s('repo') || s('repository') || s('repo_slug') || s('repoSlug'))) return true;
  for (const k of ['repo', 'repository', 'project', 'project_id', 'projectId', 'project_path', 'projectPath', 'full_name', 'fullName']) if (/^[\w.-]+(?:\/[\w.-]+)+$/.test(s(k) || '')) return true;
  return ['repositoryId', 'repository_id', 'repoId', 'repo_id'].some((k) => (typeof inp[k] === 'string' && inp[k]) || typeof inp[k] === 'number');
}
const localOnly = (inp: Dict): boolean => Object.entries(inp).some(([k, v]) => typeof v === 'string' && (LOCAL_KEY.test(k) || (/path|repo|dir/i.test(k) && ABS_PATH.test(v))));
// Whether any input value, however deep (`{ ids: [3] }`, `{ target: { id: 3 } }`), is a number.
const numbered = (v: unknown): boolean => typeof v === 'number' || (typeof v === 'string' && NUMBER_RE.test(v)) || (v !== null && typeof v === 'object' && Object.values(v).some(numbered));
const serverKey = (s: unknown): string => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
function forgeShaped(c: Compiled, serverName: string, inp: Dict, opts: McpOptions): boolean {
  if (coordinates(inp)) return true;
  if (localOnly(inp)) return false;
  if (c.forgeServer.test(serverName)) return true;
  let listed = opts.forgeServers;
  if (!Array.isArray(listed)) { try { listed = forgeServersOf(process.env.CLAUDE_PROJECT_DIR || opts.cwd || process.cwd(), process.env, (c.lex.hints || {}).mcpLaunch); } catch { listed = []; } }
  return listed.some((n) => serverKey(n) === serverKey(serverName));
}
export function classifyMcp(c: Compiled, toolName: string, input: unknown, server: { name?: string } | null | undefined, opts: McpOptions = {}): ForgeResult | null {
  const name = String(toolName);
  const at = name.lastIndexOf('__');
  const tool = name.slice(at + 2);
  const serverName = (server && server.name) || name.slice(5, at);
  const inp: Dict = input && typeof input === 'object' && !Array.isArray(input) ? input as Dict : {};
  const extra: Partial<ForgeResult> = { change: keyValue(inp, c.lex.changeKeys || []), ref: keyValue(inp, c.lex.refKeys || []), head: keyValue(inp, c.lex.headKeys || []) };
  const toolWords = tokens(tool);
  // `run` beside `code` runs code (`browser_run_code_unsafe`, `code_run`), no pipeline (E-batch fn-1).
  const runsCode = toolWords.some((w, i) => w === 'run' && (toolWords[i + 1] === 'code' || toolWords[i - 1] === 'code'));
  const selectorWords: string[] = [];
  const flagWords: string[] = [];
  for (const k of Object.keys(inp)) {
    if (c.selectors.has(k) && typeof inp[k] === 'string') { for (const word of tokens(inp[k])) selectorWords.push(word); }
    else if (inp[k] === true) { for (const word of tokens(k)) flagWords.push(word); flagWords.push(k.toLowerCase()); }
  }
  // Every result leaves through here: a ref or release act needs a forge-shaped server; a release is read by its tag, a
  // merge that lands later is armed.
  const done = (r: ForgeResult | null): ForgeResult | null => {
    if (!r) return null;
    if (runsCode && (r.concept === PIPELINE || r.concept === WATCH)) return null;
    if ((r.concept === BRANCH || r.concept === RELEASE) && !forgeShaped(c, serverName, inp, opts)) return null;
    const out = { ...r };
    if (r.concept === RELEASE) out.ref = keyValue(inp, c.lex.tagKeys || []) || r.ref;
    if (r.concept === MERGE && armedBy(c, [...toolWords, ...selectorWords, ...flagWords])) out.armed = true;
    return out;
  };
  // A passthrough to the forge's own API: read as that HTTP call.
  const urlKey = ['path', 'url', 'endpoint', 'uri'].find((k) => typeof inp[k] === 'string');
  if (urlKey && typeof inp.method === 'string' && METHODS.has(inp.method.toUpperCase())) {
    const r = classifyApi(c, { method: inp.method, url: inp[urlKey], body: JSON.stringify(inp.body || inp.data || ''), bodyHidden: false }, 'mcp');
    return done(r && { ...r, ...extra, why: `${tool}: ${r.why}` });
  }
  if (typeof inp.query === 'string' && /\b(?:query|mutation)\b|\{/.test(inp.query) && toolWords.includes('graphql')) {
    const r = classifyApi(c, { method: 'POST', url: '/graphql', body: inp.query }, 'mcp');
    return done(r && { ...r, ...extra, why: `${tool}: ${r.why}` });
  }
  const nouns = nounsIn(c, [...toolWords, ...selectorWords]);
  if (!(nouns.change || nouns.review || nouns.release || nouns.ref || nouns.file || nouns.pipeline) && !toolWords.includes('push')) return null;
  const toolVerb = bestVerb(c, toolWords);
  const label = `${tool}${selectorWords.length ? ` (${selectorWords.join('_')})` : ''}`;
  // A tool whose own name only reads (`list_pull_requests`, `get_job_logs`) reads, whatever filter values it carries -
  // `{state: 'completed'}` on a list is a filter, not a completion.
  if (toolVerb && (toolVerb.cls === 'read' || toolVerb.cls === 'watch') && !toolWords.some((w) => { const v = c.verbOf.get(w); return v && v !== 'read' && v !== 'watch'; })) {
    const concept = conceptOf(toolVerb.cls, nouns, true);
    return concept ? done(result(concept, 'known', 'mcp', label, extra)) : null;
  }
  const flagVerb = bestVerb(c, flagWords);
  const selVerb = bestVerb(c, selectorWords);
  const verb = flagVerb && flagVerb.cls === 'merge' ? flagVerb : selVerb || toolVerb;
  if (toolWords.includes('push') && (!verb || verb.cls !== 'merge')) {
    // `push` publishes by itself (`git_push`, `push_files`) - unless it pushes something no forge noun names (`push_notification`).
    const other = toolWords.filter((w) => w !== 'push' && w !== 'git' && w !== 'to');
    if (!other.length || other.some((w) => c.nounOf.get(w) === 'ref' || c.nounOf.get(w) === 'file' || c.nounOf.get(w) === 'change')) return result(BRANCH, 'known', 'mcp', label, extra);
    return null;
  }
  // A bare 'pull' downloads ('git_pull', 'pull_image') where nothing else names a change request.
  // A selector, a number in any input or a tool word of its own may name a change: it is judged.
  const downloads = nouns.change === 'pull' && extra.change === null && !selectorWords.length && toolWords.every((w) => DOWNLOAD_WORDS.has(w))
    && !numbered(inp);
  if (!verb) return done(unknownOf(downloads ? { ...nouns, change: undefined } : nouns, 'mcp', `${label}: names a forge object but no known verb`, extra));
  const concept = conceptOf(verb.cls, nouns, true);
  return concept ? done(result(concept, 'known', 'mcp', label, extra)) : null;
}

// ---- the forge MCP servers the configs launch -----------------------------------------------------------------------
// Every MCP server outside the stack whose launch command, arguments or URL carries a forge server's mark (the lexicon's
// hints.mcpLaunch), never its name: the project's .mcp.json, the account's user-scope servers and its entry for this
// project (keyed by the path as the CLI spelled it), and the .mcp.json of each linked workspace member above the project,
// so a child sees its root's (W4.7), and the .mcp.json of every ancestor folder of the project up to the filesystem root,
// as Claude Code lists the servers of every folder above its cwd (a plain parent walk, each folder once; a file that cannot
// be read or parsed is skipped). Only the server names and the `command`, `args` and `url` the marks match are read - never an
// `env` or `headers` value. Read once per process: a Stop classifies every MCP call of its turn, and ~/.claude.json runs to
// megabytes.
const serversRead = new Map<string, string[]>();
const readJsonObject = (file: string): Dict | null => { try { const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v as Dict : null; } catch { return null; } };
// Every folder above `dir`, nearest first, up to the filesystem root.
function ancestorsOf(dir: string): string[] {
  const out: string[] = [];
  for (let at = path.resolve(dir), up = path.dirname(at); up !== at; at = up, up = path.dirname(at)) out.push(up);
  return out;
}
export function forgeServersOf(root: string, env: NodeJS.ProcessEnv = process.env, marks: string[] | null = null): string[] {
  const home = env.HOME || env.USERPROFILE || (() => { try { return os.homedir(); } catch { return ''; } })();
  const accountFile = path.join(env.CLAUDE_CONFIG_DIR || home, '.claude.json');
  const memo = `${root}\0${accountFile}\0${(marks || []).join('\0')}`;
  const memoized = serversRead.get(memo);
  if (memoized) return memoized;
  const account = readJsonObject(accountFile) || {};
  const projects = (account.projects && typeof account.projects === 'object' ? account.projects : {}) as Dict;
  const own = (projects[root] || projects[String(root).split(path.sep).join('/')] || {}) as Dict;
  // The chain is the layout engine's: the linked members above this project, nearest first. A chain that cannot be read adds none.
  let members: string[] = [];
  try { members = (require('./layout.mts') as typeof import('./layout.mts')).workspaceChain(root, { env }).members.map((m) => m.root); } catch { /* no layout, no chain */ }
  const dirs = [...new Set([root, ...members, ...ancestorsOf(root)])];
  const sources = [...dirs.map((dir) => (readJsonObject(path.join(dir, '.mcp.json')) || {}).mcpServers), account.mcpServers, own.mcpServers];
  const wanted = (marks || (baseLexicon().hints || {}).mcpLaunch || []).map((m) => String(m).toLowerCase());
  const found = new Set<string>();
  for (const servers of sources) {
    if (!servers || typeof servers !== 'object') continue;
    for (const [name, entry] of Object.entries(servers as Dict)) {
      if (!entry || typeof entry !== 'object') continue;
      const spec = entry as Dict;
      const args = Array.isArray(spec.args) ? spec.args : [];
      const launch = [spec.command, ...args, spec.url].filter((v) => typeof v === 'string').join(' ').toLowerCase();
      if (wanted.some((m) => launch.includes(m))) found.add(name);
    }
  }
  serversRead.set(memo, [...found]);
  return [...found];
}
