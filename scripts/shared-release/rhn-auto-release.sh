#!/usr/bin/env bash
# Scheduled / manual release driver for the RHN shared demo. Run as root on the server.
#
#   rhn-auto-release                  release the newest main CI run whose full test run passed, if it is newer than what is running
#   rhn-auto-release --dry-run        only report what would happen
#   rhn-auto-release --run N          release one specific successful main CI run (the manual entry point)
#   rhn-auto-release --quick          release the newest main build whose quick lane passed, even if the full test run is
#                                     still going or failed. This is what the timer runs: releases are decoupled from the
#                                     full test run until that run is fast and stable again.
#   rhn-auto-release --from-request   used by rhn-release-request.path: handle one request file written by the Hub (admin button)
#
# It adds no safety logic of its own beyond deciding *whether* to release: the artifact import
# (checksums, run identity, migration check) and the deploy (health check, automatic restore, rollback)
# stay in rhn-import-ci-artifact and rhn-release. Anything that needs a human is reported and left alone.
set -Eeuo pipefail
umask 077
root=${RHN_RELEASE_ROOT:-/opt/rhn-demo}
db=${RHN_CI_DB:-/data/gitea/data/gitea.db}
git_dir=${RHN_RELEASE_GIT_DIR:-/data/gitea/repositories/rhn/rhn.git}
manager=${RHN_CI_RELEASE_MANAGER:-/usr/local/sbin/rhn-release}
importer=${RHN_CI_IMPORTER:-/usr/local/sbin/rhn-import-ci-artifact}
hub_url=${RHN_HUB_URL:-http://10.19.16.34:18580}
hub_env=${RHN_HUB_ENV:-/etc/rhn-hub/hub.env}
env_name=${RHN_HUB_ENV_NAME:-共享演示环境}
status_file="$root/auto-release.status"
req_dir=${RHN_RELEASE_REQUEST_DIR:-/var/lib/rhn-release}   # owned by the Hub user; the Hub drops 'request' here and reads back 'status'
export RHN_RELEASE_HEALTH_ATTEMPTS=${RHN_RELEASE_HEALTH_ATTEMPTS:-120}   # the drill needed more than the 40s default

dry=no; want_run=; from_request=no; quick=no
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry=yes ;;
    --from-request) from_request=yes ;;
    --quick) quick=yes ;;
    --run) shift; want_run=${1:-}; [[ "$want_run" =~ ^[1-9][0-9]*$ ]] || { echo '--run needs a run number' >&2; exit 2; } ;;
    *) echo 'Usage: rhn-auto-release [--dry-run] [--quick] [--run N]' >&2; exit 2 ;;
  esac
  shift
done

query() { sqlite3 -cmd '.timeout 5000' "file:$db?mode=ro" "$1"; }
record() {   # state: idle|blocked|ok|failed|dry-run
  local line; line=$(printf '%s %s %s' "$(date -u +%FT%TZ)" "$1" "$2")
  printf '%s\n' "$line" | tee "$status_file"
  if [[ -d "$req_dir" ]]; then   # a readable copy for the Hub; never let it affect the release
    { printf '%s\n' "$line" > "$req_dir/.status.tmp" && chmod 644 "$req_dir/.status.tmp" && mv -f "$req_dir/.status.tmp" "$req_dir/status"; } || true
  fi
}

# A request file comes from an unprivileged process: never follow links, accept only 'latest' or a run number, and never echo it.
if [[ "$from_request" == yes ]]; then
  req="$req_dir/request"
  if [[ -L "$req" || ! -f "$req" ]]; then rm -f "$req"; exit 0; fi
  body=$(head -c 20 "$req" | tr -d '\n')
  rm -f "$req"
  if [[ "$body" =~ ^[1-9][0-9]{0,8}$ ]]; then want_run=$body
  elif [[ "$body" == quick ]]; then quick=yes
  elif [[ "$body" != latest ]]; then record failed 'ignored an invalid release request'; exit 1; fi
fi

exec 8>"$root/.auto-release.lock"
if [[ "$from_request" == yes ]]; then   # a manual request waits for a scheduled run instead of being dropped
  flock -w 1200 8 || { record failed 'timed out waiting for another release to finish'; exit 1; }
else
  flock -n 8 || { echo 'Another auto-release is running'; exit 0; }
fi

# 1. Pick the run.
if [[ "$quick" == yes ]]; then   # the quick job passed; the run itself may still be running its full tests
  base_query="from action_run a join action_run_job j on j.run_id=a.id join repository r on r.id=a.repo_id join user u on u.id=r.owner_id
    where u.lower_name='rhn' and r.lower_name='rhn' and a.ref='refs/heads/main' and a.workflow_id='ci.yml' and j.job_id='quick' and j.status=1"
  prefix=quick; import_args=(schema-unchanged quick); kind='quick-lane '
else
  base_query="from action_run a join repository r on r.id=a.repo_id join user u on u.id=r.owner_id
    where u.lower_name='rhn' and r.lower_name='rhn' and a.ref='refs/heads/main' and a.workflow_id='ci.yml' and a.status=1"
  prefix=ci; import_args=(schema-unchanged); kind=''
fi
if [[ -n "$want_run" ]]; then
  run=$(query "select a.\"index\" $base_query and a.\"index\"=$want_run;")
  [[ -n "$run" ]] || { record failed "run $want_run has no passing ${kind}build"; exit 1; }
else
  run=$(query "select max(a.\"index\") $base_query;")
  [[ -n "$run" ]] || { record idle "no ${kind}successful main CI run yet"; exit 0; }
fi
sha=$(query "select a.commit_sha $base_query and a.\"index\"=$run;")
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { record failed "run $run has no valid commit"; exit 1; }

# 2. Is it newer than what is running?
current=$(cat "$root/current-release")
# A quick build of run N is upgraded by the fully verified build of the same run N, so only strictly older runs are skipped then.
if [[ -z "$want_run" && "$current" =~ ^(ci|quick)-([0-9]+)$ ]]; then
  have=${BASH_REMATCH[2]}
  if [[ "${BASH_REMATCH[1]}" == quick && "$quick" == no ]]; then newer=$(( run >= have )); else newer=$(( run > have )); fi
  [[ "$newer" == 1 ]] || { record idle "already running $current (latest eligible run is $run)"; exit 0; }
fi

# 3. Decide whether it may go unattended. These are the same conditions the importer enforces; checking
#    here lets us say *why* we stopped, and lets --dry-run work without touching anything.
current_sha=$(sed -n 's/^source_commit=//p' "$root/releases/$current/metadata.txt")
if [[ ! "$current_sha" =~ ^[0-9a-f]{40}$ ]]; then
  record blocked "run $run is ready but the running version ($current) has no verified source commit; do the first release by hand"; exit 3
fi
if git --git-dir="$git_dir" diff --name-only "$current_sha" "$sha" -- backend | grep -Eq '/db/(migration|migration-oracle|oracle|oracle-local)/'; then
  record blocked "run $run contains database migrations; release it by hand after a backup"; exit 3
fi
commits=$(git --git-dir="$git_dir" rev-list --max-count=200 "$current_sha..$sha")
count=$(printf '%s\n' "$commits" | grep -c . || true)
if [[ "$dry" == yes ]]; then record dry-run "would release $prefix-$run (${sha:0:8}), $count commit(s), replacing $current"; exit 0; fi

# 4. Tell the Hub, release, tell the Hub again. Hub reporting never blocks or fails a release.
token=$(sed -n 's/^COPILOT_DELIVERY_CALLBACK_TOKEN=//p' "$hub_env" 2>/dev/null | tr -d "\"'" | head -1 || true)
report() {
  [[ -n "$token" ]] || return 0
  local c
  for c in $commits; do
    curl -sS -m 10 -o /dev/null -X POST "$hub_url/api/integrations/deploy-callback" \
      -H 'Content-Type: application/json' -H "X-Hub-Callback-Token: $token" \
      -d "{\"commit\":\"$c\",\"status\":\"$1\",\"env\":\"$env_name\"}" || true
  done
}
report DEPLOYING
if [[ ! -d "$root/releases/$prefix-$run" ]]; then
  "$importer" "$run" "${import_args[@]}" || { report FAILED; record failed "importing run $run failed"; exit 1; }
fi
if "$manager" deploy "$prefix-$run"; then
  report DEPLOYED; record ok "released $prefix-$run (${sha:0:8}), $count commit(s)"
else
  report FAILED; record failed "deploying $prefix-$run failed; the previous version was restored (see release-history.log)"; exit 1
fi
