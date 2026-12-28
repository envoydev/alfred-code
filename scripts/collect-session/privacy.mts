// THE PRIVACY RULES of scripts/collect-session.js: the names never copied, and the content a doc or temp file is denied for. Each rule returns the
// reason a receipt row names, never the value it found. Pure.
import environment from '../../meta/environment.json' with { type: 'json' };
import { PEM_PRIVATE, SECRET_SHAPE } from '../credential-shapes.mts';
import { BINDING, ENV_FILE_PREFIX, NEVER_COPIED, NEVER_COPIED_SUFFIXES, STRONG_BINDING } from './constants.mts';

// meta/environment.json's pattern for credential-named variables, the one copy the secret guard and layout.mts pin to.
const SECRET_KEY = new RegExp(environment.secret_key_pattern, 'i');

export function neverCopied(name: string): string | null
{
    const lower = name.toLowerCase();
    if (NEVER_COPIED.includes(lower)) return lower;
    if (lower.startsWith(ENV_FILE_PREFIX)) return `${ENV_FILE_PREFIX}*`;
    const suffix = NEVER_COPIED_SUFFIXES.find((ending) => lower.endsWith(ending) && lower.length > ending.length);
    return suffix === undefined ? null : `*${suffix}`;
}

export function contentDenial(text: string): string | null
{
    if (SECRET_SHAPE.test(text)) return 'credential shape';
    if (PEM_PRIVATE.test(text)) return 'private key';
    for (const [, key = ''] of text.matchAll(BINDING)) if (SECRET_KEY.test(key)) return `secret key ${key}`;
    const strong = STRONG_BINDING.exec(text)?.[1];
    return strong === undefined ? null : `secret key ${strong}`;
}
