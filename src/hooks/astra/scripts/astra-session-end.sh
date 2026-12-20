#!/bin/bash
# SessionEnd hook (astra plugin): remove this session's validation state.
#
# validate-on-save keeps one small state file per session (the last validated
# checksum, see astra-state.sh). When the session ends it is no longer needed,
# so this removes it. A session that never ends cleanly (a crash, a killed
# terminal) leaves its file in the system temp dir for the OS to clear.
#
# Self-contained apart from astra-state.sh, which it sources for the state
# file name; no jq/sed/awk. Prints nothing and never runs astra: Codex gives
# SessionEnd hooks 1 second by default (3 at most), and no one reads output
# from a session that is closing. Removes exactly one file, named by this
# session's id; with no usable id astra-state.sh leaves state_file empty and
# nothing is removed.
#
#   SessionEnd ──▶ ./astra.yaml present? ──no──▶ exit silent
#                        │yes
#                        ▼
#                  rm -f <temp>/astra-hooks-$UID/validated-<session_id>

input=$(cat) # astra-state.sh reads the session id from it
[ -f astra.yaml ] || exit 0

. "$(dirname "$0")/astra-state.sh"
[ -n "$state_file" ] && rm -f "$state_file" 2>/dev/null
exit 0
