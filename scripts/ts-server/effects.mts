import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as rt from '../install/runtime.mts';
import { tsServerState } from './find.mts';
import { SERVER_PACKAGE } from './constants.mts';

const fileSeams = {
    realpath: (p: string): string => { try { return fs.realpathSync(p); } catch { return ''; } },
    readName: (p: string): string => { try { return JSON.parse(fs.readFileSync(p, 'utf8')).name || ''; } catch { return ''; } },
    exists: (p: string): boolean => fs.existsSync(p),
    resolveFrom: (name: string, dir: string): string => { try { return createRequire(import.meta.url).resolve(name, { paths: [dir] }); } catch { return ''; } },
};

// The state of the typescript-language-server on this PATH: 'ok', 'missing' (no tsserver.js beside it) or 'unknown'.
export function probeTsServer(env: NodeJS.ProcessEnv = process.env): string
{
    return tsServerState(rt.locate(SERVER_PACKAGE, { env }), fileSeams);
}
