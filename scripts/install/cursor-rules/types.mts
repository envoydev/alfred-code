// The Cursor rule files' shapes: one file's facts in, one verdict out.
import type { ACTION, FILE_KIND, MODE } from './constants.mts';

export type Mode = (typeof MODE)[keyof typeof MODE];

// `other`: a folder or special file at the name.
export type FileState =
    | { kind: typeof FILE_KIND.absent }
    | { kind: typeof FILE_KIND.link }
    | { kind: typeof FILE_KIND.other }
    | { kind: typeof FILE_KIND.unreadable }
    | { kind: typeof FILE_KIND.file; text: string };

// `want`: the `.mdc` text of a held rule, null when a pattern holds a comma, undefined for a name no rule holds.
// `tracked`: true only at local scope, when git tracks the file.
export interface Facts
{
    mode: Mode;
    state: FileState;
    recorded: string | undefined;
    held: boolean;
    want: string | null | undefined;
    tracked: boolean;
}

export type Verdict =
    | { action: typeof ACTION.none }
    | { action: typeof ACTION.write; text: string; fresh: boolean }
    | { action: typeof ACTION.keep }
    | { action: typeof ACTION.claim }
    | { action: typeof ACTION.remove; why: string }
    | { action: typeof ACTION.drop }
    | { action: typeof ACTION.tell; dropRecord: boolean }
    | { action: typeof ACTION.unread };
