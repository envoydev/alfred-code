#!/bin/bash
# The 'off' arm of task-solve-d7-closecheck-on: the same workspace, with one sentence deleted from the INSTALLED copy of
# task-solve/SKILL.md first (the install is git-ignored, so the project's git state is the same in both arms), so the two arms differ in that sentence alone.
# The edit exits 1 when the sentence is not found, so an arm never runs unedited.
set -e
. "$(dirname "$0")/../_shared/drop-skill-sentence.sh"
drop_skill_sentence "A close that states a result checks it against the table or output it shows; a claim the table contradicts is not written."
. "$(dirname "$0")/../task-solve-d7-closecheck-on/scaffold.sh"
