// profile-types.mts - the shapes the parts of profile.js share.
export type Env = Record<string, string | undefined>;
interface Ignore { category: string; name: string }
interface Chain { members: { root: string; dataRoot: string; ignores: Ignore[] }[]; ignores: Ignore[] }
/** The part of the hook engine (stack/hooks/layout.mts) this script calls. */
export interface Loader
{
    projectRootOf(start: string): { checkout: string };
    mainCounterpart(checkout: string): string | null;
    workspaceOn(at: { env: Env; projectRoot: string }): boolean;
    workspaceChain(projectRoot: string, options: { env: Env }): Chain;
    dataRootOf(projectRoot: string, options: { env: Env }): string;
    variablesFileOf(dataFolder: string): string;
    readVariables(file: string): { values: Record<string, unknown>; bad: (string | number)[]; malformed: object | null } | null;
}
/** Where the script stands. `base` holds the person's own values: the main checkout's folder in a linked worktree. */
export interface Place { checkout: string; base: string; env: Env; loader: Loader | null }
export type Settings = Record<string, unknown> & { env?: Record<string, unknown> };
/** A settings file as read: its text and its object, or why it cannot be read. An absent file reads as an empty object with no text. */
export type Read = { ok: true; text: string | null; data: Settings } | { ok: false; why: string };
/** A file that holds a key, or one that does not read (`why`). `layer` is one of LAYER. */
export interface Holder { file: string; layer: string; value?: unknown; why?: string }
/** A key as `show` finds it. `where` names the file or the shared source. */
export type Found = { state: 'set' | 'unknown'; value: string; where: string } | { state: 'missing' };
export interface Args { cmd: 'show' | 'save' | 'remove'; root: string; from: string }
export interface Report { lines: string[]; exitCode: number }
