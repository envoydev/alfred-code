// guard-ungated-commit-reading-types.mts - the types of the commit gate's readers of words: a consent reading, an act, a call a forge lexicon names.
// A part of guard-ungated-commit-command.mts: types only, erased when the code runs.
// What one reading found beside its yes or no. `refused`: an act of this gate is refused. `prRefused`: a pull request is,
// which takes the PR words and a generic yes and leaves a plain 'push' standing. `voided`: a clear file's name stood under
// a negation, which leaves a generic yes no consent. `pr` / `generic`: the yes came from the PR words / a generic word only.
// `turn`: the caller reads a whole turn, so the made-PR shape is its own to judge over the whole of it.
// `only`: the act families a refusal counts for (actFamily), where a quote names its own: 'push it, don't merge' refuses no push.
// `other`: a commit word stood in a push reading, in any role, which leaves a generic yes no push.
export type Reading = { refused?: boolean, prRefused?: boolean, voided?: boolean, pr?: boolean, generic?: boolean, other?: boolean, turn?: boolean, only?: Set<string> | undefined };

// ---- Does the user's no name the call's own act? ----
// One closed reader for the push, the pull request and the commit (branch re-review, rules J1 to J7). Each act of a call
// is judged alone. A NAMED no is one of the shapes in guard-ungated-commit-refusal-constants.mts; a BARE one is a stop word that is the whole message or its
// whole last clause. A past tense, a question and a clause about someone else match no shape, so they refuse nothing.
export type Act = 'push' | 'merge' | 'release' | 'force' | 'pr' | 'commit';
// Does a no with a target of its own ('don't push to main') reach this call?
export type Goes = (branch: string) => boolean;

type Opened = { concept: string, at?: number, end?: number, strength?: string };
export type Opener = { CONCEPTS: { CREATE: string }, classify: (p: unknown) => Opened | null, classifyCommand: (c: string, cwd: string, o: object) => Opened[] };
