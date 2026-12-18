# Sourced by validate-on-save.sh, astra-session-start.sh and
# astra-session-end.sh; not run alone.
#
# Checksum of the files `astra validate` reads (each file's name and content,
# so moving bytes from one astra.yaml to another still counts as a change),
# and the private per-user folder that keeps the last one for this session.
# Sourcing sets state_file (empty when the folder cannot be used safely, or
# the payload has no usable session id); astra_state_checksum sets state_now.
# The checksum is a function, not computed on source, because it walks the
# project and SessionEnd, which has about a second, needs only the file name.
# The SessionStart hook writes this checksum as the baseline, so a shell READ
# of astra.yaml before any edit stays silent; validate-on-save compares
# against it on Bash events.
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
#
# Which files: every astra.yaml that `astra validate` (no FILE) can read. It
# validates each analysis it finds under the session directory, and the
# analysis at the top of the git repository, which reads its sub-analyses by
# address anywhere in the repository. So the walk covers the session
# directory and, below the top of a repository, the top too. Like astra's own
# search, it does not enter hidden folders, folder symlinks, node_modules,
# venv, __pycache__ or results. An astra.yaml that nothing declares only costs
# one harmless validation when it changes. Paths stay relative
# (`git rev-parse --show-cdup`, the way up to the top), so the same tree gives
# the same checksum on every OS; outside a repository, or with no git, the
# session directory alone is walked. Pure bash, so no `find` (Git Bash can
# reach Windows' find.exe first on PATH).
astra_state_walk() {
    local entry
    [ -f "$1/astra.yaml" ] && { printf '%s\n' "$1/astra.yaml"; cksum < "$1/astra.yaml"; }
    for entry in "$1"/*/; do
        entry=${entry%/}
        [ -d "$entry" ] && [ ! -L "$entry" ] || continue
        case ${entry##*/} in node_modules|venv|__pycache__|results) continue ;; esac
        astra_state_walk "$entry"
    done
}
astra_state_checksum() {
    state_now=$(
        LC_ALL=C # one glob order everywhere
        astra_state_walk .
        up=$(git rev-parse --show-cdup 2>/dev/null) && [ -n "$up" ] && astra_state_walk "${up%/}"
        true
    )
    state_now=$(printf '%s\n' "$state_now" | cksum)
}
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
