#!/bin/bash
# The 'off' arm of task-solve-d7-verbatim-on: the same workspace, with one sentence deleted from the INSTALLED copy of
# task-solve/SKILL.md first (the install is git-ignored, so the project's git state is the same in both arms), so the two arms differ in that sentence alone.
# The edit exits 1 when the sentence is not found, so an arm never runs unedited.
set -e
. "$(dirname "$0")/../_shared/drop-skill-sentence.sh"
drop_skill_sentence "Copy each number, period, count or list in the request verbatim into the plan's task line; an open point in the request is asked, or under auto-run settled from the request's own words and named in the next reply - never guessed."
. "$(dirname "$0")/../task-solve-d7-verbatim-on/scaffold.sh"
