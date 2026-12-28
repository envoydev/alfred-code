// The shapes of the nvm path warning (install/node-path.mts).
export type Realpath = (value: string) => unknown;
export type ReadFile = (file: string) => unknown;
export type ListDir = (dir: string) => unknown;
export interface NvmRoot { dir: string; base: string }
// The inputs a caller may hand in: each is checked at run time, so a value of the wrong kind gives no line.
export interface NvmPathInput
{
    execPath?: string | undefined; pathEnv?: string | undefined; home?: string | undefined; platform?: string | undefined;
    exists?: ((file: string) => unknown) | undefined; nvmDir?: string | undefined; realpath?: Realpath | undefined;
    read?: ReadFile | undefined; list?: ListDir | undefined;
}
