#!/usr/bin/env bash
# Import exactly one successful Gitea 1.22 run from local artifact storage.
set -Eeuo pipefail
umask 077
usage() { echo 'Usage: import-ci-artifact RUN_NUMBER schema-unchanged [quick]' >&2; exit 2; }
[[ $# -ge 2 && $# -le 3 && "$1" =~ ^[1-9][0-9]*$ && "$2" == schema-unchanged ]] || usage
# full: the run and its verify job must have succeeded. quick: only the fast lane (compile, lint, package) must have
# succeeded, so a build can go to acceptance while the full test suite is still running; it is never used by scheduled releases.
lane=full job=verify artifact=rhn-verified-build prefix=ci
if [[ $# == 3 ]]; then [[ "$3" == quick ]] || usage; lane=quick job=quick artifact=rhn-quick-build prefix=quick; fi
run_number="$1"
db=${RHN_CI_DB:-/data/gitea/data/gitea.db}
store=${RHN_CI_ARTIFACT_STORE:-/data/gitea/data/actions_artifacts}
root=${RHN_RELEASE_ROOT:-/opt/rhn-demo}
git_dir=${RHN_RELEASE_GIT_DIR:-/data/gitea/repositories/rhn/rhn.git}
manager=${RHN_CI_RELEASE_MANAGER:-/usr/local/sbin/rhn-release}
test -f "$db" && test -d "$store" || { echo 'Gitea database or artifact storage unavailable' >&2; exit 1; }
query() { sqlite3 -cmd '.timeout 5000' "file:$db?mode=ro" "$1"; }
row=$(query "select a.id||'|'||a.commit_sha||'|'||a.ref||'|'||a.status||'|'||a.repo_id||'|'||a.workflow_id from action_run a join repository r on r.id=a.repo_id join user u on u.id=r.owner_id where a.\"index\"=$run_number and r.lower_name='rhn' and u.lower_name='rhn';")
IFS='|' read -r run_id sha ref status repo workflow <<< "$row"
[[ "$run_id" =~ ^[1-9][0-9]*$ && "$sha" =~ ^[0-9a-f]{40}$ && "$ref" == refs/heads/main && "$workflow" == ci.yml ]] || { echo 'Run is not an RHN main CI run' >&2; exit 1; }
[[ "$lane" == quick || "$status" == 1 ]] || { echo 'Run is not a successful RHN main CI run' >&2; exit 1; }
current=$(cat "$root/current-release")
[[ "$current" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$ && "$current" != *..* ]] || { echo 'Invalid current release' >&2; exit 1; }
if ! (cd "$root/releases/$current" && sha256sum -c SHA256SUMS >/dev/null); then
  echo 'Current release integrity check failed' >&2; exit 1
fi
current_sha=$(sed -n 's/^source_commit=//p' "$root/releases/$current/metadata.txt")
[[ "$current_sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Current deployment source is not fully verified; database compatibility needs manual reconciliation' >&2; exit 1; }
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rhn-ci-import.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
if ! git --git-dir="$git_dir" diff --name-only "$current_sha" "$sha" -- backend > "$tmp/changed-files"; then
  echo 'Cannot compare migration histories' >&2; exit 1
fi
if grep -Eq '/db/(migration|migration-oracle|oracle|oracle-local)/' "$tmp/changed-files"; then echo 'Database migrations differ; automated import is blocked' >&2; exit 1; fi
[[ $(query "select count(*) from action_run_job where run_id=$run_id and job_id='$job' and status=1;") == 1 ]] || { echo "Job $job not successful" >&2; exit 1; }
for name in rhn.jar web.tar.gz build.txt SHA256SUMS; do
  rows=$(query "select id||'|'||storage_path||'|'||coalesce(content_encoding,'') from action_artifact where run_id=$run_id and repo_id=$repo and commit_sha='$sha' and artifact_name='$artifact' and artifact_path='$name' and status=2;")
  [[ $(printf '%s\n' "$rows" | wc -l) == 1 && -n "$rows" ]] || { echo "Missing or ambiguous artifact: $name" >&2; exit 1; }
  IFS='|' read -r artifact_id relative encoding <<< "$rows"
  [[ "$artifact_id" =~ ^[1-9][0-9]*$ && "$relative" =~ ^[0-9]+/[0-9]+/[0-9]+[.]chunk([.]gz)?$ && "$relative" == "$((run_id % 255))/$((artifact_id % 255))/"* ]] || { echo 'Unexpected storage path' >&2; exit 1; }
  source=$(readlink -f "$store/$relative")
  [[ "$source" == "$(readlink -f "$store")/"* && -f "$source" ]] || { echo 'Invalid storage file' >&2; exit 1; }
  case "$encoding" in '') cp "$source" "$tmp/$name" ;; gzip) gzip -dc "$source" > "$tmp/$name" ;; *) echo 'Unsupported artifact encoding' >&2; exit 1;; esac
done
[[ $(grep -c '^' "$tmp/SHA256SUMS") == 3 ]] || { echo 'Invalid checksum manifest' >&2; exit 1; }
for name in rhn.jar web.tar.gz build.txt; do grep -Eq "^[a-f0-9]{64}  $name$" "$tmp/SHA256SUMS" || { echo "Missing checksum: $name" >&2; exit 1; }; done
(cd "$tmp" && sha256sum -c SHA256SUMS >/dev/null)
grep -qx "commit=$sha" "$tmp/build.txt" && grep -qx "run_id=$run_id" "$tmp/build.txt" || { echo 'Artifact identity mismatch' >&2; exit 1; }
mkdir "$tmp/web"
python - "$tmp/web.tar.gz" "$tmp/web" <<'PY'
import os, sys, tarfile
with tarfile.open(sys.argv[1], 'r:gz') as archive:
    for member in archive.getmembers():
        path = member.name
        if os.path.isabs(path) or '..' in path.split('/') or not (member.isfile() or member.isdir()):
            raise ValueError('Unsafe web artifact entry')
    archive.extractall(sys.argv[2])
PY
RHN_RELEASE_IMPORT_VERIFIED=yes RHN_RELEASE_LANE="$lane" "$manager" prepare "$prefix-$run_number" "$sha" "$tmp/rhn.jar" "$tmp/web" schema-unchanged
