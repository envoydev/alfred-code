// Looks at the disk that never throw: a path that cannot be read answers like one that is not there. A caller that must tell the two
// apart reads the file itself.
import fs from 'node:fs';
import path from 'node:path';

/** The text of a file, or null where it cannot be read. */
export const readTextOrNull = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

/** The text of a file, or an empty text where it cannot be read. */
export const readTextOrEmpty = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

/** Tells whether a path is a folder, a link to one included. */
export const isDirectory = (place: string): boolean => { try { return fs.statSync(place).isDirectory(); } catch { return false; } };

/** Tells whether a path is a file, a link to one included. */
export const isFile = (place: string): boolean => { try { return fs.statSync(place).isFile(); } catch { return false; } };

/** What stands at a path itself, a link not followed; null where nothing can be looked at. */
export const lstatOrNull = (place: string): fs.Stats | null => { try { return fs.lstatSync(place); } catch { return null; } };

/** Tells whether a path itself is a link; one that cannot be looked at is none. */
export const isLink = (place: string): boolean => lstatOrNull(place)?.isSymbolicLink() ?? false;

/** The names in a folder, in the order the disk gives them; none where it cannot be listed. */
export const namesIn = (folder: string): string[] => { try { return fs.readdirSync(folder); } catch { return []; } };

/** The entries of a folder with their kinds; none where it cannot be listed. */
export const entriesOf = (folder: string): fs.Dirent[] => { try { return fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; } };

/** The real path as the system spells it, or the full path where it cannot be resolved. */
export const nativeRealPath = (place: string): string => { try { return fs.realpathSync.native(place); } catch { return path.resolve(place); } };

/** The real path with the letters as given, links followed, or the full path where it cannot be resolved. */
export const realPathOrResolved = (place: string): string => { try { return fs.realpathSync(place); } catch { return path.resolve(place); } };

/** The names in a folder, sorted; none where it cannot be listed. */
export const sortedNamesIn = (folder: string): string[] => namesIn(folder).sort();

/** A JSON file's value, or null where it is absent or no JSON. A file that opens on a byte order mark is no JSON here. */
export const readJsonOrNull = (file: string): unknown => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
