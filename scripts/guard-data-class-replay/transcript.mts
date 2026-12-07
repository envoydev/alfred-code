import { TOOL_USE, TOOL_USE_MARK } from './constants.mts';
import type { ToolUses, TranscriptRow } from './types.mts';

export function toolUses(line: string): ToolUses | null {
  if (!line.includes(TOOL_USE_MARK)) return null;
  let row: TranscriptRow | null;
  try {
    row = JSON.parse(line);
  } catch {
    return null;
  }
  const content = row && row.message && row.message.content;
  if (!Array.isArray(content)) return null;
  return { cwd: typeof row?.cwd === 'string' ? row.cwd : '', items: content.filter((c) => c && c.type === TOOL_USE) };
}
