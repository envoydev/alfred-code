// The one bounded read of a file: a span of its bytes, never the whole of a long transcript or log.
// A part of hook-prelude.mts.

import fs from 'node:fs';

// The `length` bytes of `file` from `start`. A failed open or read throws; bytes the file no longer holds stay zero.
export function readSpan(file: string, start: number, length: number): Buffer
{
    const buf = Buffer.alloc(length);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, length, start); }
    finally { fs.closeSync(fd); }
    return buf;
}
