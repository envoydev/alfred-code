// Loaded into every test file by the runner (`--import`). On macOS a child that `spawnSync` hands more than one pipe's worth
// of input now and then never gets the rest and stands still for ever: 28 of 38,000 runs of `/bin/cat` with 80 KB or 9 MB,
// none of 49,000 with 40 KB, and none of 32,000 with a file as its input (Node 26.13.1, 2026-12-28). One such run held a CI
// part for 25 minutes and named nothing. So a large input reaches the child as a file there.
import childProcess, { type SpawnSyncOptions } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PIPE_BYTES } from './constants.mts';

// Read once: a suite may point TMPDIR at a folder it removes.
const TEMP = os.tmpdir();
const piped = childProcess.spawnSync;
let made = 0;

const encodingOf = ({ encoding }: SpawnSyncOptions): BufferEncoding => (encoding && Buffer.isEncoding(encoding) ? encoding : 'utf8');

function spawnSync(command: string, ...rest: unknown[]): unknown
{
    const options = (Array.isArray(rest[0]) || rest[0] == null ? rest[1] : rest[0]) as SpawnSyncOptions | undefined;
    const args = Array.isArray(rest[0]) ? rest[0] as string[] : [];
    const { input, stdio = 'pipe' } = options ?? {};
    const streams = typeof stdio === 'string' ? [stdio, stdio, stdio] : [...stdio];
    if (input == null || (streams[0] ?? 'pipe') !== 'pipe') return Reflect.apply(piped, childProcess, [command, ...rest]);
    const bytes = typeof input === 'string' ? Buffer.from(input, encodingOf(options ?? {})) : input;
    if (bytes.byteLength <= PIPE_BYTES) return Reflect.apply(piped, childProcess, [command, ...rest]);

    const file = path.join(TEMP, `large-input-${process.pid}-${made++}`);
    fs.writeFileSync(file, bytes);
    const fd = fs.openSync(file, 'r');
    // the open file outlives its name
    fs.rmSync(file);
    const { input: _taken, ...others } = options ?? {};
    try { return piped(command, args, { ...others, stdio: [fd, ...streams.slice(1)] as SpawnSyncOptions['stdio'] }); }
    finally { fs.closeSync(fd); }
}

if (process.platform === 'darwin')
{
    childProcess.spawnSync = spawnSync as typeof childProcess.spawnSync;
    syncBuiltinESMExports();
}
