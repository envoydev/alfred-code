// What the graph's mentions leave out, and where the committed graph stands.
import path from 'node:path';
import { ROOT } from '../lint-skills/constants.mts';

export const GRAPH_FILE = path.join(ROOT, 'meta', 'stack-graph.json');

// Catalog MCP names that are also ordinary words a body backticks for its own reasons: the browser
// server (2.0.0's role names) against the WebExtension `browser` namespace or Angular's `browser`
// builder. A mention of one is no edge - read as one, it pulled the droppable browser server into
// every install carrying that item. The browser is proven by a stack seed or evidence instead.
export const MCP_COMMON_WORDS = new Set(['browser']);

// Skills whose backticked MCP/plugin mentions are SUBJECT MATTER, not dependencies.
// capture-awareness documents the house routing map for every server so the
// generated agents doc can be stamped from it - selecting it must never lock the whole MCP
// baseline into an install (the skill inventories what IS installed; it calls nothing).
// desktop-automation teaches BOTH desktop servers, one per OS: its mentions of them are the subject, and
// the edge runs the other way (each server brings the skill - the graph's `mcps` block).
export const DOC_MENTION_SKILLS = new Set(['capture-awareness', 'desktop-automation']);

// Rule body mentions that are NOT dependencies: conditional loads ('in an Ionic
// workspace also load `ionic`') and routing-away prose ('EF logic routes through
// `csharp` instead'). A rule's hard skill edges are the skills it exists to attach;
// these mentions describe when to reach elsewhere, so promoting them blocks valid
// selections (a plain Angular install must not require the ionic skill).
export const RULE_MENTION_EXCLUDES: Record<string, Set<string>> = {
    'angular-conventions': new Set(['ionic']),
    'sql-conventions': new Set(['csharp', 'dotnet-data-access']),
    // the dependency is one-way by design: typescript stacks on javascript, never the
    // reverse - a plain-JS install must not be forced to carry the type layer
    'javascript-conventions': new Set(['typescript']),
};
