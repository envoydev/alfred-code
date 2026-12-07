// The first line of what a failed command said: its stderr where it printed one, else the error's message.
export function failureLine(caught: unknown): string
{
    const stderr = typeof caught === 'object' && caught !== null && 'stderr' in caught ? caught.stderr : undefined;
    const message = caught instanceof Error ? caught.message : String(caught);
    return String(stderr || message).trim().split('\n')[0] ?? '';
}
