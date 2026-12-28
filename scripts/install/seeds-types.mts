// The shapes of the small seeds (install/seeds.mts).

export type Log = (line: string) => void;
/** moves a tracked file with `git mv` */
export type GitMove = (from: string, to: string) => void;
