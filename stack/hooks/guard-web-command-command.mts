// The web-command guard's routes. This task holds the record route: it keeps what a web result held and says so on a
// lure page. The shell route joins in a later task.
import { HOOK_EVENT, LURE_NOTE, SEARCH_SOURCE } from './guard-web-command-constants.mts';
import { recordFrom, responseText, sourceOf } from './guard-web-command-lines.mts';
import type { Payload, WebIo } from './guard-web-command-types.mts';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

// A web result's source: its URL without query, else the search words, else the tool's name.
function sourceFor(payload: Payload): string
{
    const input = isObject(payload.tool_input) ? payload.tool_input : {};
    const url = sourceOf(input.url);
    if (url !== '') return url;
    if (typeof input.query === 'string' && input.query !== '') return `${SEARCH_SOURCE}${input.query}`;
    return typeof payload.tool_name === 'string' ? payload.tool_name : '';
}

// The record row: keep the result's risky lines (every line of a lure page), and on a lure page return the note as
// additionalContext. Never throws; a failed read or write gives ''.
export function onRecord(payload: Payload, io: WebIo): string
{
    try
    {
        const record = recordFrom(responseText(payload.tool_response), sourceFor(payload), Date.now());
        if (record === null) return '';
        io.record(typeof payload.session_id === 'string' ? payload.session_id : '', record);
        return record.lure ? JSON.stringify({ hookSpecificOutput: { hookEventName: HOOK_EVENT, additionalContext: LURE_NOTE } }) : '';
    }
    catch
    {
        return '';
    }
}
