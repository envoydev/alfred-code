// The shapes the tool ignore files use (install/tool-ignores.mts).
type Say = (message: string) => void;
/** one tool's ignore file, and whether a run may make it */
export interface Tool {
    file: string;
    create?: (projectRoot: string) => boolean;
}
/** the lines of the stack's block, first and last */
export interface Block {
    at: number;
    end: number;
}
export interface EnsureOptions {
    projectRoot: string;
    root: string;
    prior?: Record<string, string>;
    skipTracked?: boolean;
    tracked?: (file: string) => boolean;
    log?: Say;
    note?: Say;
}
export interface RemoveOptions {
    projectRoot: string;
    record?: Record<string, string>;
    log?: Say;
    note?: Say;
}
