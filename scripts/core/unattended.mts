// Nobody answers the asks of a guided walk: the switch init, the update preflight and the workspace include read.

/** Whether the run is unattended. The switch is exactly '1', like every other stack switch. */
export const isUnattended = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.ALFRED_CODE_UNATTENDED || '').trim() === '1';
