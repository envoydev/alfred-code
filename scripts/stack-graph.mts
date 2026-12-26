#!/usr/bin/env node
// Build the stack dependency graph (meta/stack-graph.json) from the same
// sources the lint reads. Edges are directional and skills never pull skills:
//   agent  -> skill (declared skills: frontmatter only - a body mention is no edge)
//   rule   -> skill / agent (body backtick mentions) + paths from frontmatter
//   skill/agent/rule -> mcp / plugin (body backtick mentions)
// Mentions are BACKTICKED tokens only (the same reliable signal the lint uses),
// so prose words like the English 'memory' never create a false edge.
// Imported first: it makes every utf8 fs.readFileSync of the process take CRLF as LF, so the patterns below stay written for
// `\n` on a Windows checkout.
import './core/crlf-reads.mts';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { ROOT } from './lint-skills/constants.mts';
import { GRAPH_FILE } from './stack-graph/constants.mts';
import { readCommitted, writeCommitted } from './stack-graph/effects.mts';
import { buildStackGraph, serialize } from './stack-graph/graph.mts';

export { readCommitted } from './stack-graph/effects.mts';
export { buildStackGraph, serialize } from './stack-graph/graph.mts';
export { pluginFromToken } from './stack-graph/mentions.mts';

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    const out = serialize(buildStackGraph());
    if (process.argv.includes('--write'))
    {
        writeCommitted(out);
        console.log(`stack-graph: wrote ${path.relative(ROOT, GRAPH_FILE)}`);
    }
    else if (readCommitted() !== out)
    {
        console.error('stack-graph: committed meta/stack-graph.json is stale - run `node scripts/stack-graph.mts --write`');
        process.exit(1);
    }
    else
    {
        console.log('stack-graph: committed graph is in sync.');
    }
}
