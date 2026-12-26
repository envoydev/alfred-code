import path from 'node:path';

export const posix = (p: string): string => p.split(path.sep).join('/');
// A name as a file name can hold it.
export const safe = (s: unknown): string => String(s || 'nosession').replace(/[^\w.-]/g, '_').slice(-80);
export const squash = (t: unknown): string => String(t || '').replace(/\s+/g, ' ').trim();
// The docs engine's glob, the same spelling (docs-base.mts globRe): a bare `*` stops at one segment, `**` crosses them.
export const globRe = (g: string) => new RegExp(`^${g.replace(/\*{3,}/g, '**').replace(/(?:\*\*\/)+(?=\*\*)/g, '').split('**').map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('.*')}$`);
