// mcp-client-constants.mts - the named values of mcp-client.mts: what Windows can start, the greeting and the time limit.
export const STARTABLE = ['.com', '.exe', '.bat', '.cmd'];
// Windows' own PATHEXT, up to what STARTABLE holds, for an environment that names none.
export const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
export const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
export const INIT = { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'alfred-code-tools', version: '1' } };
// One server's listing; a capture runs them in parallel, so it takes about this long whatever it finds.
export const LIST_TIMEOUT_MS = 30000;
