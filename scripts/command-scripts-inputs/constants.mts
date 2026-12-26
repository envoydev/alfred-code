// The named values of the fixture inputs' writer (scripts/command-scripts-inputs.mts).

/** The child processes the three bodies run, keyed by the command as the body writes it with the plugin root dropped. */
export const CHILDREN: [string, string[]][] = [
    ['scripts/install/stamp.js state .', ['scripts/install/stamp.js', 'state', '.']],
    ['scripts/workspace.js status --root .', ['scripts/workspace.js', 'status', '--root', '.']],
    ['scripts/workspace.js children --root .', ['scripts/workspace.js', 'children', '--root', '.']],
    ['.claude/hooks/plan-status.js list', ['.claude/hooks/plan-status.js', 'list']],
    ['.claude/hooks/plan-status.js check --all', ['.claude/hooks/plan-status.js', 'check', '--all']],
    ['scripts/selection-plugins.js --items alfred-code', ['scripts/selection-plugins.js', '--items', 'alfred-code']],
    ['scripts/library-check.js --project . --source <plugin> --json', ['scripts/library-check.js', '--project', '.', '--source', '<plugin>', '--json']],
    ['scripts/derive-state.js --floor', ['scripts/derive-state.js', '--floor', '--plugins', 'alfred-code@envoydev', '--skills-dir', '.claude/skills', '--agents-dir', '.claude/agents',
        '--settings', '.claude/settings.json', '--settings', '.claude/settings.local.json']],
    ['scripts/install/plugins.js unreached .', ['scripts/install/plugins.js', 'unreached', '.']],
    ['scripts/install/plugins.js floor .', ['scripts/install/plugins.js', 'floor', '.']],
    ['scripts/variables.js show --root .', ['scripts/variables.js', 'show', '--root', '.']],
    ['scripts/session-surface.js .', ['scripts/session-surface.js', '.']],
    ['scripts/analyze-usage.js --scope', ['scripts/analyze-usage.js', '--scope']],
    ['scripts/analyze-usage.js --inventory .claude', ['scripts/analyze-usage.js', '--inventory', '.claude']],
    ['scripts/analyze-usage.js --turn-check-advice .', ['scripts/analyze-usage.js', '--turn-check-advice', '.']],
    ['stack/skills/capture-preferences/scripts/tools.js order --project .', ['stack/skills/capture-preferences/scripts/tools.js', 'order', '--project', '.']],
    ['stack/skills/capture-preferences/scripts/tools.js modes --project .', ['stack/skills/capture-preferences/scripts/tools.js', 'modes', '--project', '.']],
    ['.claude/hooks/handoff.js left', ['.claude/hooks/handoff.js', 'left']],
    ['.claude/hooks/docs.js status', ['.claude/hooks/docs.js', 'status']],
];
/** The fields of the installer's read-back that name this machine, left out of the inventory step 1 reads. */
export const VOLATILE = ['root', 'before', 'blind', 'failures', 'unreadable'];
/** The one fixture whose installer log has the line ends Windows writes. */
export const CRLF_FIXTURE = 'copy-route';
