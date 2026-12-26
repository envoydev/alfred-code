// The text helpers the area renderers share. Pure.
const CUT_OVER = 10;
const CUT_SIDE = 5;

export const lines = (text: string): string[] => text.split(/\r?\n/);
export const firstLine = (text: string): string => lines(text.trim())[0] ?? '';
/** Why a child that ended badly gave nothing: the first line it wrote to stderr, else its exit status. */
export const failure = (got: { err: string; status: number | null }): string => firstLine(got.err) || `exit ${got.status}`;
export const dash = (s: string | undefined): string => (s === undefined || s === '' ? '-' : s);

// A markdown table: the head, the rule line and one line a row.
export const table = (head: string[], rows: string[][]): string[] => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)];
export const total = (n: number): string[] => ['', `total: ${n}`];
export const dateOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** A long name list as its first and last five. */
export const cut = (list: string[]): string => (list.length > CUT_OVER ? `${list.slice(0, CUT_SIDE).join(', ')}, ..., ${list.slice(-CUT_SIDE).join(', ')}` : list.join(', '));
