// The result of one tool call, read from the transcript.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import { DECLINED_OPENING_RE, WALK_TAIL_BYTES } from './hook-prelude-constants.mts';
import { linesWith, rowOf } from './hook-prelude-transcript.mts';
import type { ToolResult } from './hook-prelude-types.mts';

// THE TOOL RESULT OF ONE CALL, read from the transcript's tail (the walk's byte budget, the raw-needle reader of the
// typed-row judges). `{ found: true, isError, text }` for the newest row whose `tool_result` block carries the id; `{ found:
// false }` for no id, no file, an unreadable or torn one, or a result older than the tail (`tailBytes`, the walk's budget by default) - it never throws. `declinedByUser`
// is Claude Code's own rejection of a permission prompt: an error result that opens 'The user doesn't want to proceed with
// this tool use. The tool use was rejected' (read from real transcripts, 2026-11-26; the prompt of a hook `ask` ends the same
// way). The words are the host's, so a deny a hook wrote - 'hook error', 'Blocked: ' - is none.
const TOOL_RESULT_NOT_FOUND: ToolResult = Object.freeze({ found: false });
export function toolResultOf(transcriptPath: unknown, toolUseId: unknown, { tailBytes = WALK_TAIL_BYTES }: { tailBytes?: number } = {}): ToolResult
{
    try
    {
        if (!transcriptPath || typeof transcriptPath !== 'string' || !toolUseId || typeof toolUseId !== 'string') return TOOL_RESULT_NOT_FOUND;
        const size = fs.statSync(transcriptPath).size;
        let found: ToolResult | null = null;
        linesWith(transcriptPath, [`"tool_use_id":${JSON.stringify(toolUseId)}`], (line) =>
        {
            const row = rowOf(line);
            const content = row && row.type === 'user' && row.message && row.message.content;
            const block = Array.isArray(content) ? content.find((b) => b && b.type === 'tool_result' && b.tool_use_id === toolUseId) : null;
            if (!block) return;
            const text = typeof block.content === 'string' ? block.content : Array.isArray(block.content) ? block.content.map((x: { text?: unknown } | null) => (x && typeof x.text === 'string' ? x.text : '')).join('') : '';
            found = { found: true, isError: block.is_error === true, text };
        }, Math.max(0, size - tailBytes));
        return found || TOOL_RESULT_NOT_FOUND;
    }
    catch { return TOOL_RESULT_NOT_FOUND; }
}
export const declinedByUser = (result: ToolResult | null | undefined): boolean => Boolean(result && result.found && result.isError === true && typeof result.text === 'string' && DECLINED_OPENING_RE.test(result.text));
