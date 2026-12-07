export const RECORD_KIND = Object.freeze({ skill: 'skill', agent: 'agent' });

export const VIEW_MAP = Object.freeze({ skill: 'skills', agent: 'agents' });

export const LEDGER_ROW = Object.freeze({
    skill: Object.freeze({ prefix: 'skills/', suffix: '' }),
    agent: Object.freeze({ prefix: 'agents/', suffix: '.md' }),
});
