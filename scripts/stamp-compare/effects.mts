// What stamp-compare.js reads: the install's stamp, the snapshot's revision and the compare API.
import fs from 'node:fs';
import path from 'node:path';
import { BRAND, stampFile } from '../install/brand.mts';
import { versionTag } from '../install/source.mts';
import { RELEASE_SOURCE_FILE } from '../install/source-constants.mts';
import { COMPARE_TIMEOUT_MS } from './constants.mts';
import type { Compare, Stamp } from './types.mts';

// A 1.x project's stamp keeps its old name until the next update rewrites it: a missing
// alfred-code.stamp - named, or the default - is read as the 1.x one beside it.
export function stampPath(named: string | undefined): string
{
    if (named && (path.basename(named) !== BRAND.stamp || fs.existsSync(named))) return named;
    return stampFile(named ? path.dirname(named) : '.claude').read || named || path.join('.claude', BRAND.stamp);
}

export function readStampFile(file: string): Stamp
{
    try
    {
        const text = fs.readFileSync(file, 'utf8');
        const pick = (key: string): string | undefined => (text.match(new RegExp(`^${key}: (.+)$`, 'm')) || [])[1];
        return { sha: pick('sha'), version: pick('version') };
    }
    catch { return { sha: undefined, version: undefined }; }
}

export async function snapshotHead(dir: string): Promise<Stamp>
{
    const rs = readStampFile(path.join(dir, RELEASE_SOURCE_FILE));
    if (rs.sha) return rs;
    // A clone fallback has no RELEASE-SOURCE - its git HEAD is the same truth.
    // The one Windows-safe spawn (R105), loaded only on this fallback: a snapshot that lacks it falls through to the
    // version tag. Its stderr is dropped: a plugin-cache snapshot is no repository, and git's 'fatal: not a git
    // repository' reached the update's preflight output.
    try
    {
        const { execCommand } = await import('../install/runtime.mts');
        return { sha: execCommand('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), version: undefined };
    }
    catch
    {
        // A plugin-cache snapshot has neither: its version tag, the revision the installer stamps from it.
        const tag = versionTag(dir);
        return { sha: tag || undefined, version: tag ? tag.slice(1) : undefined };
    }
}

/** What the compare API answers, or the saved answer `fixture` names (a test's). Throws where it does not answer. */
export async function compareFiles(repo: string, base: string, head: string, fixture: string | undefined): Promise<Compare>
{
    if (fixture) return JSON.parse(fs.readFileSync(fixture, 'utf8'));
    const res = await fetch(`https://api.github.com/repos/${repo}/compare/${base}...${head}`,
        { headers: { accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) }, signal: AbortSignal.timeout(COMPARE_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`compare API ${res.status}`);
    return res.json();
}
