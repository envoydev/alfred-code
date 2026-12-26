/** One kind of item: where git history holds it, the name its path gives, and the file each shipped name has today. */
export interface Kind { specs: string[]; pattern: RegExp; current: (root: string) => [string, string][] }
/** The headings of every name of a kind history or the tree holds, and the names the tree ships now. */
export interface Collected { found: Map<string, Set<string>>; shipped: Set<string> }
/** The hashes the file holds: per skill name, and the list of the names no longer shipped. */
export interface Held { skills: [string, string[]][]; gone: string[] }
