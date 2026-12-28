// The secret-file read denies, in a file that imports nothing: a module loading the workspace part must not load the
// installer's lists with it (they reach plugins-command.mts, which lays the project's variables over process.env).

// permissions.deny, the Read-tool half of the credential gate. A bare name matches at any depth (code.claude.com/docs/en/permissions)
// and never reaches a command that reads a file without naming it, so guard-secret-value.js stays the shell's gate. `.secrets` is the project's own store
// under the data root (stack/mcp/data-root.mts), `.sensitive-data` its name before the rename - both denied, since an
// install keeps the old name until its second update.
export const SECRET_DENY = ['Read(.env)', 'Read(.env.*)', 'Read(*.pem)', 'Read(*.pfx)', 'Read(*.p12)', 'Read(*.key)', 'Read(.secrets)', 'Read(.sensitive-data)'];
