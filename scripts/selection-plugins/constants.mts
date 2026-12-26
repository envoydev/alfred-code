// The named values of the selection's plugin set.

export const FLAG = { selection: '--selection', copy: '--copy', items: '--items', marketplace: '--marketplace' } as const;
export const USAGE = 'usage: selection-plugins.js --selection <file> [--copy] [--marketplace <name>] | --items <plugin>[,<plugin>]';
export const DEFAULT_MARKETPLACE = 'envoydev';
export const PICK_LINE = /^(skill|agent|mcp)\s+(\S+)$/;
