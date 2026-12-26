// The stub tools of the sandbox's bin folder.
import fs from 'node:fs';
import path from 'node:path';
import { REFUSED_TOOLS } from './constants.mts';
import { ACCOUNT_STUB, CLAUDE_STUB } from './stub-sources.mts';

// Lays the sandbox's stubs into `bin`: the recording `claude`, and `uvx`, `npx`, `npm` and `curl` answering 'no', each
// replaced by a `tools` body (sh) or, mapped to null, left out. On Windows the stubs are `claude.cmd` over `claude-stub.js`
// and one-line `.cmd` files; a `tools` body is sh and is not laid there.
export function layStubs(bin: string, account: boolean, tools: Record<string, string | null> = {}, win = process.platform === 'win32'): void
{
    if (account) fs.writeFileSync(path.join(bin, 'account-stub.js'), ACCOUNT_STUB);
    if (win)
    {
        fs.writeFileSync(path.join(bin, 'claude-stub.js'), CLAUDE_STUB);
        fs.writeFileSync(path.join(bin, 'claude.cmd'), `@echo off\r\n"${process.execPath}" "${path.join(bin, 'claude-stub.js')}" %*\r\n`);
        for (const tool of REFUSED_TOOLS) fs.writeFileSync(path.join(bin, `${tool}.cmd`), '@exit /b 1\r\n');
        for (const [tool, body] of Object.entries(tools)) if (body === null) fs.rmSync(path.join(bin, `${tool}.cmd`), { force: true });
        return;
    }
    fs.writeFileSync(path.join(bin, 'claude'), ['#!/bin/sh', 'printf \'%s\\n\' "$*" >> "$CLAUDE_STUB_LOG"',
        'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then cat "$CLAUDE_STUB_PLUGINS"; exit 0; fi',
        ...(account ? [`if [ "$1" = "mcp" ]; then exec "${process.execPath}" "${path.join(bin, 'account-stub.js')}" "$@"; fi`] : []), 'exit 0', ''].join('\n'), { mode: 0o755 });
    for (const tool of REFUSED_TOOLS) fs.writeFileSync(path.join(bin, tool), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    for (const [tool, body] of Object.entries(tools))
    {
        if (body === null) fs.rmSync(path.join(bin, tool), { force: true });
        else fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
}
