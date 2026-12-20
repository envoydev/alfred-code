#!/bin/bash
# Sourced by the 'off' arms of the task-solve D7 scenarios, inside the freshly installed project (not a fixture: no
# expect.json). `drop_skill_sentence '<sentence>'` deletes one sentence, and the space or line break before it, from
# every installed copy of task-solve/SKILL.md, so the arm runs the skill without it. It exits 1 when no copy is there,
# when a copy lacks the sentence, or when a copy still holds it after the edit - an arm never runs unedited.
drop_skill_sentence()
{
    local sentence="$1" file n=0
    while IFS= read -r file
    do
        n=$((n + 1))
        grep -qF -- "$sentence" "$file" || { echo "drop_skill_sentence: sentence not found in $file" >&2; exit 1; }
        SENTENCE="$sentence" perl -0pi -e 'my $s = $ENV{SENTENCE}; s/\s*\Q$s\E//' "$file"
        if grep -qF -- "$sentence" "$file"; then echo "drop_skill_sentence: sentence still in $file" >&2; exit 1; fi
    done < <(find . -path '*/task-solve/SKILL.md' -not -path './.git/*' -not -path './node_modules/*')
    [ "$n" -gt 0 ] || { echo 'drop_skill_sentence: no installed task-solve/SKILL.md' >&2; exit 1; }
}
