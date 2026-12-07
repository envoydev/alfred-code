// typescript-lsp's server, and the file it loads from the TypeScript it resolves from its own package. TypeScript 7
// ships no tsserver.js, so a global TypeScript 7 beside the server leaves it unable to start.
export const SERVER_PACKAGE = 'typescript-language-server';
export const TYPESCRIPT_PACKAGE = 'typescript';
export const TSSERVER_FILE = 'tsserver.js';
export const PACKAGE_FILE = 'package.json';
// Where npm's Windows shim keeps the package it starts: below the shim's own folder.
export const SHIM_PACKAGES = 'node_modules';
export const STATE = Object.freeze({ ok: 'ok', missing: 'missing', unknown: 'unknown' });
