// Removes what stands at a path the installer replaces or retires: a link goes and what it points at stays.
import fs from 'node:fs';

// Never rmSync on a link: on Node 23.6.0 to 24.0.0 it refuses one to a folder unless recursive (ERR_FS_EISDIR), and
// leaves a dangling one in every form, with no error.
export function removePath(target: string): void
{
    let st;
    try { st = fs.lstatSync(target); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return; throw err; }
    if (st.isSymbolicLink()) fs.unlinkSync(target);
    else fs.rmSync(target, { recursive: true, force: true });
}
