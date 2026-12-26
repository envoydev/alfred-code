// Where the adapter table's sources and its built copy stand.
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..', '..');
export const META = path.join(ROOT, 'meta', 'tool-adapters.json');
export const TOOLS = path.join(ROOT, 'meta', 'mcp-tools.json');
export const SHIPPED_REL = 'stack/skills/capture-preferences/scripts/tool-adapters.json';
export const SHIPPED = path.join(ROOT, ...SHIPPED_REL.split('/'));
