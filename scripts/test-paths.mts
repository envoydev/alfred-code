// One path equality for tests (O1, burn-down 2026-11-04). Windows spells one folder several ways - a forward slash, a
// drive letter's case, CI's 8.3 temp (RUNNER~1) - and the JS resolver (fs.realpathSync) keeps whichever spelling it was
// handed, so a test comparing two spellings went red on Windows only, again and again. realLong is the real path by its
// long name (the native resolver), samePath compares two of them. A path a test hands to production code keeps the
// spelling production uses; only a COMPARE goes through here. Lint check 71 pins the older non-native calls.
import fs from 'node:fs';
import path from 'node:path';

// The real path by its long name, spelled with path.sep and its case kept. A path that does not exist yet resolves
// through its nearest existing ancestor, the rest appended as given.
export function realLong(p: string): string
{
    const tail: string[] = [];
    let at = path.resolve(p);
    for (;;)
    {
        try { return path.join(fs.realpathSync.native(at), ...tail.reverse()); }
        catch (err)
        {
            const up = path.dirname(at);
            const code = (err as NodeJS.ErrnoException).code;
            if (up === at || (code !== 'ENOENT' && code !== 'ENOTDIR')) return path.join(at, ...tail.reverse());
            tail.push(path.basename(at));
            at = up;
        }
    }
}

// Two spellings of one place; case folded on win32 only, where the file system ignores it.
export function samePath(a: string, b: string): boolean
{
    const [x, y] = [realLong(a), realLong(b)];
    return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

// A split test's shared helpers live in `<name>-fixture.mts`: test code, unless it runs as a script of its own
// (a main guard, as `profile-fixture.mts` has). The sweeps that skip `*.test.*` files skip these too.
export function isTestFixture(file: string, text: string): boolean
{
    return file.endsWith('-fixture.mts') && !/\bIS_MAIN\b|process\.argv\[1\]/.test(text);
}
