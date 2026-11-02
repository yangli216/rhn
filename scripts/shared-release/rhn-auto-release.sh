#!/usr/bin/env bash
# Scheduled / manual release driver for the RHN shared demo. Run as root on the server.
#
#   rhn-auto-release                  release the newest successful main CI run if it is newer than what is running
#   rhn-auto-release --dry-run        only report what would happen
#   rhn-auto-release --run N          release one specific successful main CI run (the manual entry point)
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
export RHN_RELEASE_HEALTH_ATTEMPTS=${RHN_RELEASE_HEALTH_ATTEMPTS:-120}   # the drill needed more than the 40s default

dry=no; want_run=
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry=yes ;;
    --run) shift; want_run=${1:-}; [[ "$want_run" =~ ^[1-9][0-9]*$ ]] || { echo '--run needs a run number' >&2; exit 2; } ;;
    *) echo 'Usage: rhn-auto-release [--dry-run] [--run N]' >&2; exit 2 ;;
  esac
  shift
done

query() { sqlite3 -cmd '.timeout 5000' "file:$db?mode=ro" "$1"; }
record() { printf '%s %s %s\n' "$(date -u +%FT%TZ)" "$1" "$2" | tee "$status_file"; }   # state: idle|blocked|ok|failed|dry-run

exec 8>"$root/.auto-release.lock"
flock -n 8 || { echo 'Another auto-release is running'; exit 0; }

# 1. Pick the run.
base_query="from action_run a join repository r on r.id=a.repo_id join user u on u.id=r.owner_id
  where u.lower_name='rhn' and r.lower_name='rhn' and a.ref='refs/heads/main' and a.workflow_id='ci.yml' and a.status=1"
if [[ -n "$want_run" ]]; then
  run=$(query "select a.\"index\" $base_query and a.\"index\"=$want_run;")
  [[ -n "$run" ]] || { record failed "run $want_run is not a successful main CI run"; exit 1; }
else
  run=$(query "select max(a.\"index\") $base_query;")
  [[ -n "$run" ]] || { record idle 'no successful main CI run yet'; exit 0; }
fi
sha=$(query "select a.commit_sha $base_query and a.\"index\"=$run;")
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { record failed "run $run has no valid commit"; exit 1; }

# 2. Is it newer than what is running?
current=$(cat "$root/current-release")
if [[ "$current" =~ ^ci-([0-9]+)$ && -z "$want_run" && "$run" -le "${BASH_REMATCH[1]}" ]]; then
  record idle "already running $current (latest successful run is $run)"; exit 0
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
if [[ "$dry" == yes ]]; then record dry-run "would release run $run (${sha:0:8}), $count commit(s), replacing $current"; exit 0; fi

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
if [[ ! -d "$root/releases/ci-$run" ]]; then
  "$importer" "$run" schema-unchanged || { report FAILED; record failed "importing run $run failed"; exit 1; }
fi
if "$manager" deploy "ci-$run"; then
  report DEPLOYED; record ok "released ci-$run (${sha:0:8}), $count commit(s)"
else
  report FAILED; record failed "deploying ci-$run failed; the previous version was restored (see release-history.log)"; exit 1
fi
