# Sourced by verify.sh. Test logins and other values that Maestro flows read as ${MAESTRO_…} come from a local,
# gitignored .maestro/.env.local (or .maestro/.env), as KEY=value lines. Only MAESTRO_ keys are read: the values
# are never evaluated or printed, and a value already set in the shell wins. Maestro passes MAESTRO_ variables to flows.
# In a git worktree (Claude Code's .claude/worktrees/), which has no copy of a gitignored file, the main checkout's
# files come after its own.
amk_main=$(amk_git=$(git rev-parse --git-common-dir 2> /dev/null) && cd "$amk_git/.." && pwd -P) || amk_main=
[ "$amk_main" != "$(pwd -P)" ] || amk_main=
amk_read= amk_from=
for amk_file in .maestro/.env.local .maestro/.env ${amk_main:+"$amk_main/.maestro/.env.local" "$amk_main/.maestro/.env"}; do
  [ -f "$amk_file" ] || continue
  amk_read=1
  [ -n "$amk_from" ] || case $amk_file in /*) amk_from="the main checkout's ${amk_file#"$amk_main"/}" ;; *) amk_from=$amk_file ;; esac
  while IFS= read -r amk_line || [ -n "$amk_line" ]; do
    amk_line=$(printf %s "$amk_line" | tr -d '\r')
    case $amk_line in MAESTRO_*=*) ;; *) continue ;; esac
    amk_key=${amk_line%%=*}
    amk_value=${amk_line#*=}
    case $amk_key in *[!A-Za-z0-9_]*) continue ;; esac
    [ -z "$(printenv "$amk_key")" ] || continue
    case $amk_value in
      \"*\") amk_value=${amk_value#\"}; amk_value=${amk_value%\"} ;;
      \'*\') amk_value=${amk_value#\'}; amk_value=${amk_value%\'} ;;
    esac
    export "$amk_key=$amk_value"
  done < "$amk_file"
done
# a git worktree that has none reads the main checkout's test logins: said, in a run with flows, so nobody copies them
case ${mode:-all} in ios | android | all) case $amk_from in "the main checkout's"*) echo "verify: test logins: $amk_from" ;; esac ;; esac
# flows that use ${MAESTRO_…} values (a test login) that neither a file nor the shell (CI's secrets) sets fail at that
# step, typing "undefined": say why first, in a run that has flows (not quick, build, plan or approve). Also when a file
# was read that lacks one (a flow copied from another that uses a second account). Not a key only in a comment, nor one
# a flow sets itself (env: in its header, or in a runFlow's)
case ${mode:-all} in ios | android | all)
  amk_unset=$(grep -rhE --include='*.yaml' --include='*.yml' '\$\{MAESTRO_[A-Za-z0-9_]+' .maestro 2> /dev/null | grep -v '^[[:space:]]*#' |
    grep -oE '\$\{MAESTRO_[A-Za-z0-9_]+' | sed 's/^..//' | sort -u | while read -r amk_key; do
      [ -n "$(printenv "$amk_key")" ] || grep -rqsE --include='*.yaml' --include='*.yml' "^[[:space:]]*$amk_key[[:space:]]*:" .maestro || printf '%s ' "$amk_key"
    done)
  if [ -n "$amk_unset" ] && [ -z "$amk_read" ]; then
    echo "verify.sh: the flows use ${amk_unset% }, which nothing sets: no .maestro/.env.local here${amk_main:+ or in the main checkout ($amk_main)}, and not in the shell. Steps that need them will fail" >&2
  elif [ -n "$amk_unset" ]; then
    echo "verify.sh: the flows use ${amk_unset% }, which $amk_from doesn't set, nor the shell: add each there as a KEY=value line (the file stays out of git). Steps that need them will fail, typing \"undefined\"" >&2
  fi ;;
esac
unset amk_file amk_line amk_key amk_value amk_main amk_read amk_unset amk_from
