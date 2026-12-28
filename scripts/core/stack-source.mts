// What a folder is, told by the files of this stack.
import fs from 'node:fs';
import path from 'node:path';

/** Tells whether a folder holds the stack's own source: the installer is the file no other tree has. */
export const isStackSource = (dir: string): boolean => fs.existsSync(path.join(dir, 'scripts', 'install', 'alfred-code.js'));
