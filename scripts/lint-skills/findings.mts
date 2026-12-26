// The findings one run of the lint collects, and the two functions that add to them. Loaded once per process, so the list lives as long as the run.

export const findings: string[] = [];

export function flag(message: string): void
{
    findings.push(message);
}

export function flagAll(messages: Iterable<string>): void
{
    for (const message of messages) flag(message);
}
