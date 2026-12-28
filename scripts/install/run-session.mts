// The refusal of a `--source` snapshot another session resolved, or null: the same session, or either id unknown.
export function snapshotSessionError(sourceDir: string, fileText: unknown, envSessionId: unknown): string | null
{
    const recorded = typeof fileText === 'string' ? fileText.trim() : '';
    const current = typeof envSessionId === 'string' ? envSessionId.trim() : '';
    if (!recorded || !current || recorded === current) return null;
    return `error: --source ${sourceDir} is another session's snapshot - run the resolve block again`;
}
