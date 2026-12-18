// A small reader for the plan page's HTML: tokens, the open and close tags as elements, and the checks that need
// no plan - tags, ids, svg and offline. It reads the page as text, never runs it.
import { ATTRIBUTE_PATTERN, CSS_URL, ENTITY_PATTERN, EVENT_ATTRIBUTE, MESSAGE, NAMED_ENTITIES, RAW_TEXT_ELEMENTS, REFERENCE_ATTRIBUTES, REFERENCE_ELEMENTS, SCRIPT_URL, SRCSET_URL, TAG_PATTERN, URL_ATTRIBUTES, URL_INNER_JUNK, URL_LEADING_JUNK, VOID_ELEMENTS, WEB_URL } from './check-plan-page-constants.mts';
import type { PageElement, PageParts, Token } from './check-plan-page-types.mts';

function parseAttributes(raw: string): Map<string, string>
{
    const attrs = new Map<string, string>();
    for (const match of raw.matchAll(ATTRIBUTE_PATTERN))
    {
        const name = match[1]?.toLowerCase();
        if (name && !attrs.has(name)) attrs.set(name, match[2] ?? match[3] ?? match[4] ?? '');
    }
    return attrs;
}

// Entities decode in one pass, so '&amp;lt;' reads '&lt;'.
export function decodeEntities(text: string): string
{
    return text.replace(ENTITY_PATTERN, (whole, body: string) =>
    {
        const lower = body.toLowerCase();
        const named = NAMED_ENTITIES[lower];
        if (named !== undefined) return named;
        const code = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : Number(lower.slice(1));
        return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });
}

// Comments and the doctype are skipped; the body of a <script> or <style> is one raw token.
export function tokenize(html: string): Token[]
{
    const tokens: Token[] = [];
    const lower = html.toLowerCase();
    const pattern = new RegExp(TAG_PATTERN.source, 'g');
    let cursor = 0;
    let counted = 0;
    let line = 1;
    const lineAt = (index: number): number => { for (; counted < index; counted++) if (html[counted] === '\n') line++; return line; };
    const piece = (kind: Token['kind'], name: string, attrs: Map<string, string>, selfClose: boolean, text: string, at: number): void =>
    {
        tokens.push({ kind, name, attrs, selfClose, text, line: lineAt(at) });
    };
    for (let match = pattern.exec(html); match; match = pattern.exec(html))
    {
        if (match.index > cursor) piece('text', '', new Map(), false, html.slice(cursor, match.index), cursor);
        cursor = pattern.lastIndex;
        const [, slash, rawName, rawAttrs = ''] = match;
        if (rawName === undefined) continue;
        const name = rawName.toLowerCase();
        if (slash) { piece('close', name, new Map(), false, '', match.index); continue; }
        const selfClose = /\/\s*$/.test(rawAttrs);
        piece('open', name, parseAttributes(rawAttrs), selfClose, '', match.index);
        if (!RAW_TEXT_ELEMENTS.has(name) || selfClose) continue;
        const found = lower.indexOf(`</${name}`, cursor);
        const end = found < 0 ? html.length : found;
        piece('raw', name, new Map(), false, html.slice(cursor, end), cursor);
        cursor = end;
        pattern.lastIndex = end;
    }
    if (html.length > cursor) piece('text', '', new Map(), false, html.slice(cursor), cursor);
    return tokens;
}

// The elements with their token ranges, and the lines for a tag left open or a close with no open.
export function parsePage(html: string): PageParts
{
    const tokens = tokenize(html);
    const elements: PageElement[] = [];
    const stack: PageElement[] = [];
    const tagProblems: string[] = [];
    const notClosed = (el: PageElement): string => `tags: <${el.name}> opened on line ${el.line} is not closed`;
    tokens.forEach((token, at) =>
    {
        if (token.kind === 'open')
        {
            const el: PageElement = { name: token.name, attrs: token.attrs, line: token.line, openAt: at, closeAt: tokens.length };
            elements.push(el);
            const inSvg = token.name === 'svg' || stack.some((open) => open.name === 'svg');
            if (VOID_ELEMENTS.has(token.name) || (token.selfClose && inSvg)) el.closeAt = at;
            else stack.push(el);
        }
        else if (token.kind === 'close')
        {
            const target = stack.map((open) => open.name).lastIndexOf(token.name);
            if (target < 0) { tagProblems.push(`tags: </${token.name}> on line ${token.line} closes no open tag`); return; }
            for (const open of stack.splice(target).reverse())
            {
                open.closeAt = at;
                if (open.name !== token.name) tagProblems.push(notClosed(open));
            }
        }
    });
    for (const open of stack) tagProblems.push(notClosed(open));
    return { tokens, elements, tagProblems };
}

export function classesOf(el: PageElement): string[]
{
    return (el.attrs.get('class') ?? '').split(/\s+/).filter(Boolean);
}

export function idProblems(elements: PageElement[]): string[]
{
    const counts = new Map<string, number>();
    for (const el of elements)
    {
        const id = el.attrs.get('id');
        if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts].filter(([, count]) => count > 1).map(([id, count]) => `ids: '${id}' is used ${count} times`);
}

// The mechanical part of the saving-it check 1: each <svg> open tag has a viewBox and names ids that exist.
export function svgProblems(elements: PageElement[]): string[]
{
    const ids = new Set(elements.map((el) => el.attrs.get('id')).filter(Boolean));
    const out: string[] = [];
    for (const el of elements.filter((e) => e.name === 'svg'))
    {
        if (!el.attrs.get('viewbox')) out.push(`svg: the <svg> on line ${el.line} has no viewBox`);
        const names = (el.attrs.get('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
        if (names.length === 0) out.push(`svg: the <svg> on line ${el.line} has no aria-labelledby`);
        for (const name of names)
        {
            if (!ids.has(name)) out.push(`svg: aria-labelledby on line ${el.line} names '${name}', which no element carries`);
        }
    }
    return out;
}

// The offline check: no <script>, no on<event> attribute, no javascript: URL in any attribute, and no web URL that loads.
export function offlineProblems(tokens: Token[]): string[]
{
    const urls = new Set<string>();
    const scripts = new Set<string>();
    let hasScript = false;
    const fromCss = (css: string): void => { for (const match of css.matchAll(CSS_URL)) { const url = match[1] ?? match[2]; if (url) urls.add(url); } };
    for (const token of tokens)
    {
        if (token.kind === 'raw' && token.name === 'style') fromCss(token.text);
        if (token.kind !== 'open') continue;
        if (token.name === 'script') hasScript = true;
        fromCss(token.attrs.get('style') ?? '');
        for (const [attr, raw] of token.attrs)
        {
            if (EVENT_ATTRIBUTE.test(attr)) scripts.add(`offline: the page holds a script in the ${attr} attribute of <${token.name}>`);
            const value = decodeEntities(raw).replace(URL_INNER_JUNK, '').replace(URL_LEADING_JUNK, '');
            if (SCRIPT_URL.test(value)) scripts.add(`offline: the page holds a javascript: URL in the ${attr} attribute of <${token.name}>`);
        }
        const attrs = REFERENCE_ELEMENTS.has(token.name) ? [...URL_ATTRIBUTES, ...REFERENCE_ATTRIBUTES] : URL_ATTRIBUTES;
        for (const attr of attrs)
        {
            const value = (token.attrs.get(attr) ?? '').trim();
            if (attr === 'srcset') { for (const match of value.matchAll(SRCSET_URL)) if (match[1]) urls.add(match[1]); }
            else if (WEB_URL.test(value)) urls.add(value);
        }
    }
    return [...(hasScript ? [MESSAGE.script] : []), ...scripts, ...[...urls].map((url) => `offline: the page loads ${url}`)];
}
