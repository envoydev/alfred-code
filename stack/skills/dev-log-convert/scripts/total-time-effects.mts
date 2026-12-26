// total-time-effects.mts - what total-time-command.mts touches outside: stdin, the two output streams and the exit.
import type { DayReport } from './total-time-types.mts';
import { EXIT_CODE } from './total-time-constants.mts';

// The stream handle blockingStdio reads, which Node has and its typings leave out.
declare global
{
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because a skill copy has no prelude beside it (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

export function readStdin(onEnd: (text: string) => void): void
{
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => { text += chunk; });
    process.stdin.on('end', () => { onEnd(text); });
}

export function print({ out, error, exitCode }: DayReport): void
{
    blockingStdio();
    for (const line of out) console.log(line);
    if (error !== null) console.error(error);
    if (exitCode !== EXIT_CODE.ok) process.exit(exitCode);
}
