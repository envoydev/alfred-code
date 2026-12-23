// The language check: the visible words of the page, one sentence at a time. The plan's own quotes, code, diagrams
// and the head are not the page's words, so they are left out.
import { BLOCK_ELEMENTS, CLASS, EXAMPLE_LABEL, FIRST_WORDS, HIDDEN_TEXT_ELEMENTS, LIMIT_WORDS, SENTENCE_BREAK, WORD_MARK } from './check-plan-page-constants.mts';
import { classesOf, decodeEntities } from './check-plan-page-html.mts';
import type { PageElement, Token } from './check-plan-page-types.mts';

export function languageProblems(tokens: Token[], elements: PageElement[]): string[]
{
    const hidden = new Array<boolean>(tokens.length).fill(false);
    const inStep = new Array<boolean>(tokens.length).fill(false);
    for (const el of elements)
    {
        const classes = classesOf(el);
        const isHidden = HIDDEN_TEXT_ELEMENTS.has(el.name) || classes.includes(CLASS.plan);
        const isStep = el.name === 'li' && classes.includes(CLASS.step);
        for (let at = el.openAt; (isHidden || isStep) && at <= el.closeAt && at < tokens.length; at++)
        {
            if (isHidden) hidden[at] = true;
            if (isStep) inStep[at] = true;
        }
    }
    const out: string[] = [];
    let buffer = '';
    let bufferInStep = false;
    const flush = (): void =>
    {
        for (const sentence of buffer.trim().split(SENTENCE_BREAK))
        {
            // White space first: a label over two source lines is one label.
            const parts = sentence.replace(/\s+/g, ' ').replace(EXAMPLE_LABEL, '').split(' ').filter(Boolean);
            const words = parts.filter((part) => WORD_MARK.test(part)).length;
            const limit = bufferInStep ? LIMIT_WORDS.step : LIMIT_WORDS.page;
            if (words > limit) out.push(`language: ${words} words in one sentence (at most ${limit}): '${parts.slice(0, FIRST_WORDS).join(' ')} ...'`);
        }
        buffer = '';
    };
    tokens.forEach((token, at) =>
    {
        if (token.kind === 'text' && !hidden[at])
        {
            if (buffer.trim() === '') bufferInStep = inStep[at] === true;
            buffer += decodeEntities(token.text);
        }
        else if ((token.kind === 'open' || token.kind === 'close') && BLOCK_ELEMENTS.has(token.name)) flush();
    });
    flush();
    return out;
}
