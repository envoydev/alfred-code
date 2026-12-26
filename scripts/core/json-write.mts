// Writes a JSON file of the stack's own whole: a temp file beside it, named by the process, then a rename over it, so no reader sees half a file.
import fs from 'node:fs';
import path from 'node:path';

/** Makes the folder where it is absent. A write that fails leaves the old file, takes its temp file away and throws. */
export function writeJson(file: string, value: unknown): void
{
    const temp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try
    {
        fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
        fs.renameSync(temp, file);
    }
    catch (err)
    {
        fs.rmSync(temp, { force: true });
        throw err;
    }
}
