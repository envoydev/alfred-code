// instrument-tool-usage-detail.mts - what one tool call is logged as. Pure: a tool name and its input in, a short hint out.
import path from 'node:path';
import { HINT_MAX, SECRET_SHAPE, SHELL_TOOLS } from './instrument-tool-usage-constants.mts';

// A dispatch description, a search pattern and a Bash description are the model's own text, and a token rode in them
// verbatim (replayed: `ghp_...`, `sk-ant-...`). Masked on the whole text, then cut, so a cut never splits a token out
// of its shape.
export const hint = (s: unknown, cap = HINT_MAX): string => String(s).replace(new RegExp(SECRET_SHAPE.source, 'g'), '[redacted]').slice(0, cap);
// The verb of a command, for a call with no description (measured: 10 of 11 rows of one session had none): the first token, plus a second
// one only when it is a bare subcommand (`git commit`, `npm test`): no path, no flag, no argument, so nothing sensitive rides along.
function verbOf(command: unknown): string | null {
  const [first, second] = String(command || '').trim().split(/\s+/);
  if (!first || !/^[A-Za-z][\w.-]*$/.test(first)) return null;
  const cmdlet = /^[A-Z][A-Za-z]*-[A-Z]/.test(first); // `Get-Content notes`: a cmdlet has no subcommand, so the word is an argument
  return !cmdlet && second && /^[a-z][a-z0-9:._-]*$/.test(second) ? `${first} ${second}` : first;
}
// The server of an `mcp__<server>__<tool>` name. A plugin's server reads `plugin_<plugin>_<server>`; no plugin or server name carries an
// underscore, so the part after `plugin_<plugin>_` is the server. A bare `mcp__<server>__` row of an older registration reads the same.
function serverOf(tool: string): string | null {
  const segment = tool.split('__')[1] || null;
  return segment?.startsWith('plugin_') ? segment.slice('plugin_'.length).split('_').slice(1).join('_') || segment : segment;
}
// A lightweight, non-sensitive hint per tool family - NEVER a command body, file contents or a full payload: the skill slug, the MCP server,
// the seat a dispatch ran (65 of 65 Agent rows of an audited corpus had none, so no report could name the seat), a file's base name, a search
// pattern, or a shell step's description, else its verb. null where the call has none.
export function detailOf(tool: string, input: Record<string, unknown>): unknown {
  if (tool === 'Skill') return input.skill || input.name || null;
  if (tool.startsWith('mcp__')) return serverOf(tool);
  if (tool === 'Task' || tool === 'Agent') return input.subagent_type || input.subagentType || (input.description ? hint(input.description) : null);
  if (input.file_path) return path.basename(String(input.file_path));
  if (input.pattern) return hint(input.pattern);
  if (SHELL_TOOLS.has(tool)) return input.description ? hint(input.description) : verbOf(input.command);
  return null;
}
