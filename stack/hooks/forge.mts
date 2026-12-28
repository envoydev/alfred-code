// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// THE FORGE CLASSIFIER - a library, not a hook (like shell-writes.mts). Any tool call is read as a forge CONCEPT by its
// WORDS: a CLI's argv (noun then verb, as `gh pr merge`, `glab mr merge`, `az repos pr update` and a CLI nobody listed all
// spell it), an API call's method and path (`curl`, `<cli> api`, `az devops invoke`, Invoke-RestMethod, inline
// interpreter code), and an MCP tool's name plus its operation selectors (`method`, `action`, a `true` flag such as
// `autoComplete`). The vocabulary is data (forge-lexicon.json, overlaid by <data root>/forge-lexicon.json); no list of
// CLIs or MCP servers is the boundary. Three outcomes: a forge noun with a known verb is that concept; a forge noun with
// no known verb is `unknown` (the gates ask); no forge noun is null - not a forge call, left alone.
// The verified routes it is tested against: scripts/fixtures/forge-corpus.js (docs/forge-routes-evidence.md).
import type { ClassifyOptions, ClassifyPayload, ForgeResult, ShellResults } from './forge-types.mts';
import { loadLexicon } from './forge-lexicon.mts';
import { classifyMcp, localTool } from './forge-mcp.mts';
import { classifyShell } from './forge-shell.mts';
import { compile, rankOf } from './forge-vocab.mts';
export { CONCEPTS, PUBLISH, PREF_HOLD } from './forge-constants.mts';
export { loadLexicon } from './forge-lexicon.mts';
export { tokens } from './forge-vocab.mts';
export { branchSelector, readCurlConfig } from './forge-api.mts';
export { localTool, forgeServersOf } from './forge-mcp.mts';
export { gitOut, remoteOf, pushDryRun, pushPlain, pushWouldMove, unseenHead } from './forge-remote.mts';

// ---- the one entry -------------------------------------------------------------------------------------------------
// classify(payload, { lexicon?, forgeServers? }) - a PreToolUse payload (`tool_name`, `tool_input`, `mcp_server`, `cwd`) read as one
// ForgeResult: { concept, strength: 'known'|'unknown', transport: 'shell'|'api'|'mcp', change, ref, head, branch, why }, `armed`
// on a merge that lands later, and on the shell route `at` / `end` - where the act sits in the (alias-expanded) command.
// Several acts in one command: the strongest. Not a forge call: null.
export function classify(payload: ClassifyPayload | null | undefined, opts: ClassifyOptions = {}): ForgeResult | null {
  if (!payload || typeof payload !== 'object') return null;
  const toolName = String(payload.tool_name || '');
  const input = payload.tool_input || {};
  const lex = opts.lexicon || loadLexicon(payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const c = compile(lex);
  if (/^mcp__/.test(toolName)) return localTool(toolName) ? null : classifyMcp(c, toolName, input, payload.mcp_server, { forgeServers: opts.forgeServers, cwd: payload.cwd });
  if (/^(?:Bash|PowerShell|Monitor)$/.test(toolName)) {
    const all = classifyShell(c, input.command, payload.cwd);
    return all.reduce<ForgeResult | null>((best, r) => (rankOf(r) > rankOf(best) ? r : best), null);
  }
  return null;
}
// Every act a shell command carries, in order - for a gate that judges each one (the commit guard). `parsed` reuses a
// shell-writes parse of the alias-expanded `command`, so the spans index the text that gate already holds.
export function classifyCommand(command: string, cwd?: string, opts: ClassifyOptions = {}): ShellResults {
  const c = compile(opts.lexicon || loadLexicon(cwd || process.cwd()));
  return classifyShell(c, command, cwd, opts.parsed ? { command, parsed: opts.parsed } : null);
}
