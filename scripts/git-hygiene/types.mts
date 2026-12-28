// What the offers and the write report: the decision on the data root's line, the one on the `.prettierignore`, and the write's result.
export interface DataRootOffer { state: 'offer' | 'none'; root: string; why: string; top?: string }
export interface ToolIgnoreOffer { state: 'offer' | 'none'; file: string; why: string; top?: string }
// `refused`: the file is a link, a hard link, read-only or in a linked folder; nothing was written, and `why` says so.
export interface ApplyResult { state: 'none' | 'current' | 'applied' | 'refused'; why?: string; file?: string; line?: string; lines?: string[] }
export interface OfferOptions { projectRoot: string; localChild?: boolean }
export interface WantedLine { name: string; top: string | undefined; comment: string; shared?: boolean }
// The facts that say whether the docs keep the data root out of the ignore line. `child`: a local install in a workspace, asked for with --local-child.
export interface DocsFacts { root: string; docsPath: string; versioning: string | null; fromWorkspace: boolean; child: () => boolean }
export type Verdict = { offer: boolean; why: string };
// What an own line is brought to: `anchor` starts a path in this file, `old` keeps the old variables file's re-include.
export interface OwnShape { root: string; anchor: string; old: boolean; eol: string }
