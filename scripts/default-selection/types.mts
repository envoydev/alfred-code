import type { RecsWithConditions } from '../recs-conditions/types.mts';

/** One project file the detection reads the text of: its path from the project root, in posix form. */
export type TextFile = { rel: string; text: string };

/**
 * What the detection reads of a project - plain data, so the rules in `detect.mts` touch no file.
 * `files` is every path the walk found; the three lists hold the text of the files whose content decides a stack.
 */
export type ProjectFacts = {
    files: readonly string[];
    csprojs: readonly TextFile[];
    manifests: readonly TextFile[];
    packageJsons: readonly TextFile[];
};

/** `meta/recommendations.json`, the members the default selection reads. */
export type Recs = RecsWithConditions & {
    stacks?: Record<string, Record<string, string[] | undefined> | undefined> | undefined;
};

/** The picks of each layer, by name. */
export type Picks = Record<string, string[]>;

/** The default selection of a project: the selection-file text, the stacks it follows, the plugins the data left out. */
export type DefaultSelection = { text: string; stacks: string[]; leftOut: string[] };
