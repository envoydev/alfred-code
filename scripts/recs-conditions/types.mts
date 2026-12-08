export type RecsWithConditions = {
    always?: Record<string, string[] | undefined> | undefined;
    unless_enabled?: unknown;
    unless_enabled_why?: unknown;
};

// `cell` is the table's why column (the row already names the plugin); `line` names it, for the notes above `counts:`.
export type LeftOut = { name: string; by: string; why: string; cell: string; line: string };
