export type RecsWithConditions = {
    always?: Record<string, string[] | undefined> | undefined;
    unless_enabled?: unknown;
};

export type LeftOut = { name: string; by: string; why: string; line: string };
