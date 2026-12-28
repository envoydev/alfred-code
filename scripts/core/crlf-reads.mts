// Makes every utf8 `fs.readFileSync` of this process take CRLF as LF, once, as this module loads. A script whose patterns are
// written for `\n` imports it first.
//
// A Windows checkout has CRLF line ends (git's autocrlf converts on the way out), and JS treats `\r` as a LINE TERMINATOR: `.`
// does not match it. So a pattern that ends `(#.*)?$` fails on every commented line - measured: eight false findings of the
// lint on a repo in perfect sync.
import fs from 'node:fs';

const readAsStored = fs.readFileSync;
const withLf = (text: string | Buffer): string => String(text).replace(/\r\n/g, '\n');

fs.readFileSync = ((file: fs.PathOrFileDescriptor, options?: fs.ReadFileSyncOptions | BufferEncoding | null) =>
{
    const asked = typeof options === 'string' ? { encoding: options } : options ?? {};
    const text = readAsStored(file, asked);
    return asked.encoding === 'utf8' ? withLf(text) : text;
}) as typeof fs.readFileSync;
