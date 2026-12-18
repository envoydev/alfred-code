// findings.mts - the findings the lint collects and the one function that adds to them (moved out of lint-skills.mts with task H9, since every lifted run of main flags through it).
// Loaded once per process, so the list lives as long as the run.

export const findings: string[] = [];

export function flag(message: string): void
{
    findings.push(message);
}
