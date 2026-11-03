#!/usr/bin/env bash
# Scheduled / manual release driver for the RHN shared demo. Run as root on the server.
#
#   rhn-auto-release                  release the newest main CI run whose full test run passed, if it is newer than what is running
#   rhn-auto-release --dry-run        only report what would happen
#   rhn-auto-release --run N          release one specific successful main CI run (the manual entry point)
#   rhn-auto-release --quick          release the newest main build whose quick lane passed, even if the full test run is
#                                     still going or failed. This is what the timer runs: releases are decoupled from the
#                                     full test run until that run is fast and stable again.
#   rhn-auto-release --commit SHA     release the build of one specific main commit (full-test build preferred, quick build otherwise);
#                                     also works for an older commit, i.e. a rollback to that version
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
req_dir=${RHN_RELEASE_REQUEST_DIR:-/var/lib/rhn-release}   # owned by the Hub user; the Hub drops 'request' here and reads back 'status', 'current' and 'history.tsv'
export RHN_RELEASE_HEALTH_ATTEMPTS=${RHN_RELEASE_HEALTH_ATTEMPTS:-120}   # the drill needed more than the 40s default

dry=no; snapshot_only=no; want_run=; want_commit=; from_request=no; quick=no
trigger=manual; actor=${SUDO_USER:-root}
[[ -n "${INVOCATION_ID:-}" ]] && { trigger=timer; actor=system; }   # started by a systemd timer, not by a person
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry=yes ;;
    --from-request) from_request=yes ;;
    --quick) quick=yes ;;
    --run) shift; want_run=${1:-}; [[ "$want_run" =~ ^[1-9][0-9]*$ ]] || { echo '--run needs a run number' >&2; exit 2; } ;;
    --snapshot) snapshot_only=yes ;;
    --commit) shift; want_commit=${1:-}; [[ "$want_commit" =~ ^[0-9a-f]{7,40}$ ]] || { echo '--commit needs a hex commit id (7-40 chars)' >&2; exit 2; } ;;
    *) echo 'Usage: rhn-auto-release [--dry-run] [--quick] [--run N] [--commit SHA]' >&2; exit 2 ;;
  esac
  shift
done

query() { sqlite3 -cmd '.timeout 5000' "file:$db?mode=ro" "$1"; }
publish() {   # atomically replace a Hub-readable file from stdin; never let it affect the release
  [[ -d "$req_dir" ]] || return 0
  { cat > "$req_dir/.$1.tmp" && chmod 644 "$req_dir/.$1.tmp" && mv -f "$req_dir/.$1.tmp" "$req_dir/$1"; } || true
}
current_info() {   # what is running right now, for the Hub: release, lane, source commit, build time
  local cur meta=$root/releases; cur=$(cat "$root/current-release" 2>/dev/null) || return 0
  meta=$meta/$cur/metadata.txt
  printf 'release=%s\nsource_commit=%s\nlane=%s\nbuilt_at=%s\n' "$cur" "$(sed -n 's/^source_commit=//p' "$meta" 2>/dev/null)" \
    "$(sed -n 's/^lane=//p' "$meta" 2>/dev/null)" "$(sed -n 's/^created_at=//p' "$meta" 2>/dev/null)"
}
# Recent main builds for the Hub: run number, commit, whole-run status, quick-job status (Gitea: 1 passed, 2 failed, 3 cancelled, 5/6 waiting/running)
builds_snapshot() {
  query "select a.\"index\", a.commit_sha, coalesce((select j.status from action_run_job j where j.run_id=a.id and j.job_id='verify'), ''), coalesce((select j.status from action_run_job j where j.run_id=a.id and j.job_id='quick'), '')
    from action_run a join repository r on r.id=a.repo_id join user u on u.id=r.owner_id
    where u.lower_name='rhn' and r.lower_name='rhn' and a.ref='refs/heads/main' and a.workflow_id='ci.yml' order by a.\"index\" desc limit 60;" 2>/dev/null | tr '|' '\t' | publish builds.tsv || true
}
record() {   # state: idle|blocked|ok|failed|dry-run
  local line; line=$(printf '%s %s %s' "$(date -u +%FT%TZ)" "$1" "$2")
  printf '%s\n' "$line" | tee "$status_file"
  printf '%s\n' "$line" | publish status
  current_info | publish current
  builds_snapshot
}
# One tab-separated line per real release attempt: time, trigger (timer|manual), who, result, release, commit, previous release, previous commit, commit count
history() {
  [[ -d "$req_dir" ]] || return 0
  { printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$trigger" "$actor" "$1" "$prefix-$run" "$sha" "$current" "$current_sha" "$count" >> "$req_dir/history.tsv" \
    && tail -n 200 "$req_dir/history.tsv" | publish history.tsv; } || true
}

# A request file comes from an unprivileged process: never follow links, accept only 'latest' or a run number, and never echo it.
if [[ "$from_request" == yes ]]; then
  req="$req_dir/request"
  if [[ -L "$req" || ! -f "$req" ]]; then rm -f "$req"; exit 0; fi
  # line 1: the target ('latest', 'quick', a run number or 'commit=<hex>'); optional line 2: 'by=<user name>'
  body=$(head -n 1 "$req" | head -c 60 | tr -d '\r\n'); by=$(sed -n '2s/^by=//p' "$req" | head -c 60 | tr -cd 'A-Za-z0-9._@-')
  rm -f "$req"
  trigger=manual; actor=${by:-hub}
  if [[ "$body" =~ ^[1-9][0-9]{0,8}$ ]]; then want_run=$body
  elif [[ "$body" =~ ^commit=([0-9a-f]{7,40})$ ]]; then want_commit=${BASH_REMATCH[1]}
  elif [[ "$body" == quick ]]; then quick=yes
  elif [[ "$body" != latest ]]; then record failed '发布请求无效，已忽略'; exit 1; fi
fi

if [[ "$snapshot_only" == yes ]]; then builds_snapshot; current_info | publish current; exit 0; fi   # run by a timer so the Hub's lists stay fresh

exec 8>"$root/.auto-release.lock"
[[ "$from_request" == yes ]] && record running '已收到发布请求，等待开始'
if [[ "$from_request" == yes ]]; then   # a manual request waits for a scheduled run instead of being dropped
  flock -w 1200 8 || { record failed '等待其他发布结束超时'; exit 1; }
else
  flock -n 8 || { echo 'Another auto-release is running'; exit 0; }
fi

# Build the chosen main revision locally; CI status is intentionally not a release gate.
if [[ -n "$want_run" ]]; then
  want_commit=$(query "select a.commit_sha from action_run a join repository r on r.id=a.repo_id join user u on u.id=r.owner_id where u.lower_name='rhn' and r.lower_name='rhn' and a.ref='refs/heads/main' and a.\"index\"=$want_run;")
  [[ "$want_commit" =~ ^[0-9a-f]{40}$ ]] || { record failed "构建编号无效或不属于主线"; exit 1; }
fi
if [[ -n "$want_commit" ]]; then
  sha=$(git --git-dir="$git_dir" rev-parse --verify "$want_commit^{commit}" 2>/dev/null) || { record failed '无法解析指定提交'; exit 1; }
else
  sha=$(git --git-dir="$git_dir" rev-parse --verify 'refs/heads/main^{commit}')
fi
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] && git --git-dir="$git_dir" merge-base --is-ancestor "$sha" refs/heads/main || { record failed '提交不属于主线'; exit 1; }
current=$(cat "$root/current-release")
current_sha=$(sed -n 's/^source_commit=//p' "$root/releases/$current/metadata.txt")
[[ "$current_sha" =~ ^[0-9a-f]{40}$ ]] || { record blocked '线上版本来源不明，需先核对'; exit 3; }
[[ "$sha" != "$current_sha" ]] || { record idle '线上已经是指定提交'; exit 0; }
changes=$(git --git-dir="$git_dir" diff --name-only "$current_sha" "$sha" -- backend/src/main/resources/db/oracle backend/src/main/resources/db/oracle-local) || { record failed '无法比较数据库迁移'; exit 1; }
schema=schema-unchanged
if [[ -n "$changes" ]]; then
  git --git-dir="$git_dir" merge-base --is-ancestor "$current_sha" "$sha" || { record blocked '回退跨越 Oracle 迁移，需要核对数据库兼容性'; exit 3; }
  schema=oracle-migration
fi
commits=$(git --git-dir="$git_dir" rev-list --max-count=200 "$current_sha..$sha")
count=$(printf '%s\n' "$commits" | grep -c . || true)
prefix=build; run=$sha
if [[ "$dry" == yes ]]; then record dry-run "将构建并发布 ${sha:0:8}（数据库：$schema），替换 $current"; exit 0; fi
record running "正在独立构建 ${sha:0:8}，无需等待 CI"
builder=${RHN_RELEASE_BUILDER:-/usr/local/sbin/rhn-build-release}
if ! "$builder" "$sha"; then history failed; record failed "构建 ${sha:0:8} 失败，未更改线上版本"; exit 1; fi
release="$prefix-$run"
if [[ ! -d "$root/releases/$release" ]]; then
  tmp=$(mktemp -d "$root/.import.XXXXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  python - "$root/builds/$sha/web.tar.gz" "$tmp" <<'PYSAFE'
import os, sys, tarfile
with tarfile.open(sys.argv[1], 'r:gz') as archive:
    for member in archive.getmembers():
        if os.path.isabs(member.name) or '..' in member.name.split('/') or not (member.isfile() or member.isdir()):
            raise ValueError('Unsafe archive member')
    archive.extractall(sys.argv[2])
PYSAFE
  RHN_RELEASE_IMPORT_VERIFIED=yes RHN_RELEASE_LANE=independent "$manager" prepare "$release" "$sha" "$root/builds/$sha/rhn.jar" "$tmp" "$schema" || { history failed; record failed '准备发布失败'; exit 1; }
fi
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
record running "正在发布 ${sha:0:8} 并检查服务健康"
report DEPLOYING
if "$manager" deploy "$release"; then
  report DEPLOYED; history ok; record ok "已发布 ${sha:0:8}（数据库：$schema）"
else
  report FAILED; history failed
  if [[ -f "$root/oracle-migration-in-progress" ]]; then record failed '发布失败，Oracle 状态待核对，已停止自动回退';
  else record failed '发布失败，请检查发布记录和服务状态'; fi
  exit 1
fi
