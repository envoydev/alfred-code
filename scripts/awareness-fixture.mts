// TEST HELPER (not shipped): what the suites over the capture-awareness script read off its agents reference and its
// printed report, written once for both.

const POLICY_STAMP = /<!--\s*policy-rev:/;
const BLOCK_END = [/^#{1,6} /, /^```/];
const ROUTING_ROW = /^\s+- `/;

// The usage-policy block as the skill stamps it: the policy-rev stamp line, then each line under it up to the next
// heading or fence.
export function policyLines(templateText: string): string[]
{
    const lines = templateText.split('\n');
    const at = lines.findIndex((l) => POLICY_STAMP.test(l));
    const body: string[] = [];
    for (let i = at + 1; i < lines.length; i++)
    {
        const line = lines[i] ?? '';
        if (BLOCK_END.some((end) => end.test(line))) break;
        body.push(line);
    }
    return [lines[at] ?? '', ...body];
}

// The MCP routing rows the script prints, each trimmed.
export const routingRows = (out: string): string[] => out.split('\n').filter((l) => ROUTING_ROW.test(l)).map((l) => l.trim());
