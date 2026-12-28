// The shapes of the release notes reader (install/release-notes-command.mts).

/** one `## ` section of the history: its kind (`in`, `after` or `table`), the release it belongs to, its heading's line in the file (from 1) and its text */
export interface Section {
    kind: string;
    version: string | null;
    line: number;
    text: string;
}
