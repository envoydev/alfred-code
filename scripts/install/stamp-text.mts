// The stamp file as text, or null.
import fs from 'node:fs';

// The stamp's text, or null when there is no stamp file or it cannot be read: each reader below then gives its 'none'.
export function stampText(file: string | null): string | null
{
    if (!file) return null;
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
}
