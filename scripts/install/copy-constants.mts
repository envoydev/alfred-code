// The named values of the copy layer (install/copy.mts).

/** The one rule stampDocsRoot rewrites in place, after copyLibrary already hashed it: its bare name, as a stamp key spells it. */
export const DOCS_ROOT_RULE = 'alfred-docs-root';
/** The name a 2.1.5 install holds that rule under. */
export const OLD_DOCS_ROOT_RULE = 'baseline-docs-root';
/** What a shipped rule holds where the project's docs root goes. */
export const DOCS_ROOT_MARK = '__DOCS_ROOT__';
/** The text files a copy-time `render` applies to: the ones a shipped tool name or preload can sit in. */
export const RENDER_EXT: readonly string[] = ['.md', '.mdc', '.js', '.mts', '.json', '.txt'];
/** The file or folder an item of each category has in its own folder. */
export const DROP_PATH: Record<string, (name: string) => string> = { skill: (n) => n, agent: (n) => n, rule: (n) => `${n}.md`, hook: (n) => `${n}.js` };
/** The whole text of the package.json that keeps the copied hooks CommonJS (copy.mts commonJsScope). */
export const COMMONJS_MARKER = '{ "type": "commonjs" }\n';
