// The shapes the plan-page check passes between its files.

export interface PlanTask
{
    id: string;
    acceptance: string | null;
    estimateMin: number | null;
}

// One piece of the page: a tag, the text between tags, or the raw body of a <script> or <style>.
export interface Token
{
    kind: 'open' | 'close' | 'text' | 'raw';
    name: string;
    attrs: Map<string, string>;
    selfClose: boolean;
    text: string;
    line: number;
}

// An opened tag with the token range it spans: openAt is its open token, closeAt the token that ends it.
export interface PageElement
{
    name: string;
    attrs: Map<string, string>;
    line: number;
    openAt: number;
    closeAt: number;
}

export interface PageParts
{
    tokens: Token[];
    elements: PageElement[];
    tagProblems: string[];
}
