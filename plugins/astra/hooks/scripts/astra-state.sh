# Sourced by validate-on-save.sh, astra-session-start.sh and
# astra-session-end.sh; not run alone.
#
# Checksum of the files `astra validate` reads (each file's name and content,
# so moving bytes between universe files still counts as a change), and the
# private per-user folder that keeps the last one for this session. Sets
# state_now (the checksum) and state_file (empty when the folder cannot be
# used safely, or the payload has no usable session id). The SessionStart hook
# writes this checksum as the baseline, so a shell READ of astra.yaml before
# any edit stays silent; validate-on-save compares against it on Bash events.
#
# The state file is keyed by the harness's session id, read from the hook
# payload in $input (Claude Code and Codex both send `session_id` to every
# hook), so two agents on one project never share state: one agent's
# validation cannot silence another's. The id must be one plain token
# ([A-Za-z0-9_-]) and the payload must name only one session_id key; anything
# else leaves state_file empty, so Bash events simply always validate.
#
# The folder lives in the system temp dir ($TMPDIR, else /tmp), one per user
# ($UID), so leftovers from sessions that never end cleanly (crashes) are
# cleared by the OS. SessionEnd (astra-session-end.sh) removes this
# session's file first. If the OS clears it mid-session, the next Bash event
# just validates once and saves it again.
state_now=$(for f in astra.yaml universes/*.yaml universes/*.yml; do
    [ -f "$f" ] && { printf '%s\n' "$f"; cksum < "$f"; }
done | cksum)
session_id=
if [[ $input =~ \"session_id\"[[:space:]]*:[[:space:]]*\"([A-Za-z0-9_-]+)\" ]]; then
    case "${input#*\"session_id\"}" in
        *'"session_id"'*) ;;
        *) session_id=${BASH_REMATCH[1]} ;;
    esac
fi
state_dir="${TMPDIR:-/tmp}"
state_dir="${state_dir%/}/astra-hooks-${UID}"
state_file=
mkdir -p "$state_dir" 2>/dev/null
if [ -n "$session_id" ] && [ -d "$state_dir" ] && [ ! -L "$state_dir" ] && [ -O "$state_dir" ] && chmod 700 "$state_dir" 2>/dev/null; then
    state_file="$state_dir/validated-${session_id}"
    [ -L "$state_file" ] && state_file=
fi
