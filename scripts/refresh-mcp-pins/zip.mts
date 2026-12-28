// A wheel's files, read straight from its bytes (no pip, no unzip). Pure.
import zlib from 'node:zlib';
import type { FileTexts, WantsFile } from './types.mts';

// The zip format's own marks and field offsets.
const DIRECTORY_END = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const END_SIZE = 22;
const LONGEST_COMMENT = 65_535;
const ENTRY_SIZE = 46;
const HEADER_SIZE = 30;
const DEFLATED = 8;

// Where the end-of-directory record starts, read from the end back over the longest comment it may carry; -1 for no zip.
function directoryEnd(buf: Buffer): number
{
    for (let at = buf.length - END_SIZE; at >= Math.max(0, buf.length - END_SIZE - LONGEST_COMMENT); at -= 1)
        if (buf.readUInt32LE(at) === DIRECTORY_END) return at;
    return -1;
}

/**
 * The texts of a zip's wanted entries by name; none where the bytes are no zip. The central directory at the end names each
 * entry, its method (0 stored, 8 deflated), sizes and local header. Enough for a py3 wheel; zip64 archives are not read (a
 * wheel past 4GB is not one of ours).
 */
export function zipEntries(buf: Buffer, want: WantsFile): FileTexts
{
    const end = directoryEnd(buf);
    if (end < 0) return {};
    const count = buf.readUInt16LE(end + 10);
    let at = buf.readUInt32LE(end + 16);
    const texts: FileTexts = {};
    for (let index = 0; index < count && buf.readUInt32LE(at) === DIRECTORY_ENTRY; index += 1)
    {
        const method = buf.readUInt16LE(at + 10);
        const size = buf.readUInt32LE(at + 20);
        const nameSize = buf.readUInt16LE(at + 28);
        const extraSize = buf.readUInt16LE(at + 30);
        const commentSize = buf.readUInt16LE(at + 32);
        const header = buf.readUInt32LE(at + 42);
        const name = buf.toString('utf8', at + ENTRY_SIZE, at + ENTRY_SIZE + nameSize);
        at += ENTRY_SIZE + nameSize + extraSize + commentSize;
        if (!want(name)) continue;
        const start = header + HEADER_SIZE + buf.readUInt16LE(header + 26) + buf.readUInt16LE(header + 28);
        const raw = buf.subarray(start, start + size);
        texts[name] = (method === DEFLATED ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    }
    return texts;
}
