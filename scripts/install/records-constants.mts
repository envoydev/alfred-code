// The named values of the record reader (install/records.mts): its kinds, each kind's key in a view and its spelling in a ledger row.

export const RECORD_KIND = Object.freeze({ skill: 'skill', agent: 'agent' });

export const VIEW_MAP = Object.freeze({ skill: 'skills', agent: 'agents' });

export const LEDGER_ROW = Object.freeze({
    skill: Object.freeze({ prefix: 'skills/', suffix: '' }),
    agent: Object.freeze({ prefix: 'agents/', suffix: '.md' }),
});
