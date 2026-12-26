// The shapes of the release notes reader (install/release-notes-command.mts).

/** one `## ` section of the history: its kind (`in`, `after` or `table`), the release it belongs to, and its text */
export interface Section {
    kind: string;
    version: string | null;
    text: string;
}
