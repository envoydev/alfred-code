// transcript-view-effects.mts - what transcript-view-command.mts touches outside: the transcripts, the analyzer's report, the --out file and the streams.
import fs from 'node:fs';
import path from 'node:path';
import type { Row, Seat, UsageReport } from './transcript-view-types.mts';
import { EXIT_CODE, TRANSCRIPT_SUFFIX } from './transcript-view-constants.mts';
import { errorDetail, parseRows, UsageError } from './transcript-view-rows.mts';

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

export function transcriptRows(file: string): Row[]
{
    try { return parseRows(fs.readFileSync(file, 'utf8')); }
    catch (e) { throw new UsageError(`cannot read ${file} (${errorDetail(e)})`); }
}

export function usageReport(file: string): UsageReport | null
{
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { throw new UsageError(`cannot read ${file} as JSON (${errorDetail(e)})`); }
}

// The seats' transcripts, in `subagents/` beside the session's; none where that folder is absent.
export function seatsOf(file: string): Seat[]
{
    const dir = path.join(path.dirname(file), path.basename(file, TRANSCRIPT_SUFFIX), 'subagents');
    let names: string[];
    try { names = fs.readdirSync(dir).filter((name) => name.endsWith(TRANSCRIPT_SUFFIX)).sort(); } catch { return []; }
    return names.map((name) => ({ who: `${name.slice(0, -TRANSCRIPT_SUFFIX.length)} `, rows: transcriptRows(path.join(dir, name)) }));
}

export const writeOut = (file: string, text: string): void => { fs.writeFileSync(file, text); };

export function print(text: string): void
{
    blockingStdio();
    process.stdout.write(text);
}

export function refuse(text: string): never
{
    blockingStdio();
    process.stderr.write(text);
    process.exit(EXIT_CODE.usage);
}
