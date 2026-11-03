#!/usr/bin/env bash
# Root-operated, serialized release manager for the RHN shared demo.
set -Eeuo pipefail
umask 077
base=${RHN_RELEASE_ROOT:-/opt/rhn-demo}
health=${RHN_RELEASE_HEALTH_URL:-http://127.0.0.1:18080/actuator/health}
web_health=${RHN_RELEASE_WEB_HEALTH_URL:-https://10.19.16.34/}
service=${RHN_RELEASE_SERVICE:-rhn-demo.service}
releases="$base/releases"
mkdir -p "$releases"
exec 9>"$base/.release.lock"
flock -n 9 || { echo 'Another release is running' >&2; exit 1; }
valid_id() { [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$ ]] && [[ $1 != *..* ]]; }
validate() {
  local dir="$1"
  [[ -f "$dir/rhn.jar" && -f "$dir/web/index.html" && -f "$dir/SHA256SUMS" && -f "$dir/metadata.txt" ]] || { echo 'Incomplete release' >&2; return 1; }
  [[ -z $(find "$dir" -type l -print -quit) ]] || { echo 'Symlinks are not allowed in releases' >&2; return 1; }
  (cd "$dir" && sha256sum -c SHA256SUMS >/dev/null)
}
verify_commit() {
  local sha="$1" lane="${2:-full}" git_dir="${RHN_RELEASE_GIT_DIR:-/data/gitea/repositories/rhn/rhn.git}"
  local scm="${RHN_RELEASE_GITEA_URL:-http://10.19.16.34:18300}"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid source commit' >&2; return 1; }
  git --git-dir="$git_dir" merge-base --is-ancestor "$sha" refs/heads/main || { echo 'Commit is not on the main branch history' >&2; return 1; }
  if [[ "$lane" == independent ]]; then return 0; fi
  # A quick-lane build is judged by the quick job (compile, lint, package); only full builds need the full test job.
  [[ "$lane" == quick || "$lane" == full ]] || { echo 'Invalid release lane' >&2; return 1; }
  curl -fs --max-time 10 "$scm/api/v1/repos/rhn/rhn/commits/$sha/status" | LANE="$lane" python -c 'import json,os,sys
x=json.load(sys.stdin)
expected="RHN Gitea CI / %s (push)" % ("quick" if os.environ["LANE"] == "quick" else "verify")
statuses=x.get("statuses", [])
match=next((i for i in statuses if i.get("context")==expected), None)
if not match or match.get("status") != "success":
    sys.stderr.write("Required Gitea CI status is missing or not successful\n")
    sys.exit(1)
' || return 1
}
prepare() {
  local id="$1" sha="$2" jar="$3" web="$4" schema="$5" tmp
  valid_id "$id" || { echo 'Invalid release ID' >&2; return 1; }
  [[ "$sha" =~ ^[0-9a-f]{40}$ || "$sha" == baseline-unknown ]] || { echo 'Invalid source commit' >&2; return 1; }
  [[ "$schema" == schema-unchanged || "$schema" == oracle-migration || "$schema" == baseline ]] || { echo 'Schema compatibility must be explicitly confirmed' >&2; return 1; }
  [[ ! -e "$releases/$id" && -f "$jar" && -f "$web/index.html" ]] || { echo 'Invalid inputs or release already exists' >&2; return 1; }
  [[ -z $(find "$web" -type l -print -quit) ]] || { echo 'Symlinks are not allowed in frontend' >&2; return 1; }
  tmp=$(mktemp -d "$releases/.prepare.XXXXXXXX")
  cp -a "$jar" "$tmp/rhn.jar"
  cp -a "$web" "$tmp/web"
  printf 'release=%s\nsource_commit=%s\nschema=%s\ncreated_at=%s\nlane=%s\n' "$id" "$sha" "$schema" "$(date -u +%FT%TZ)" "${RHN_RELEASE_LANE:-full}" > "$tmp/metadata.txt"
  (cd "$tmp" && find rhn.jar web metadata.txt -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > SHA256SUMS)
  validate "$tmp"
  chmod -R a+rX "$tmp"
  mv "$tmp" "$releases/$id"
  echo "Prepared $id"
}
wait_health() {
  local i
  for i in $(seq 1 "${RHN_RELEASE_HEALTH_ATTEMPTS:-180}"); do
    if curl -fs --max-time 3 "$health" | grep -q '"UP"' && curl -fk --max-time 3 "$web_health" -o /dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
deploy() {
  local id="$1" dir="$releases/$1" old tmp
  valid_id "$id" || return 1
  [[ ! -e "$base/oracle-migration-in-progress" ]] || { echo "Oracle migration requires reconciliation" >&2; return 1; }
  validate "$dir"
  if grep -Eq '^schema=(schema-unchanged|oracle-migration)$' "$dir/metadata.txt"; then
    local source_sha
    source_sha=$(sed -n 's/^source_commit=//p' "$dir/metadata.txt")
    verify_commit "$source_sha" "$(sed -n 's/^lane=//p' "$dir/metadata.txt" | head -n1)"
  fi
  [[ -f "$base/current-release" ]] || { echo 'Capture current baseline first' >&2; return 1; }
  old=$(cat "$base/current-release")
  valid_id "$old" && validate "$releases/$old" || { echo 'Previous release is not valid' >&2; return 1; }
  [[ "$id" != "$old" ]] || { echo "Already running $id"; return 0; }
  local migration=no current_sha target_sha git_dir
  current_sha=$(sed -n 's/^source_commit=//p' "$releases/$old/metadata.txt")
  target_sha=$(sed -n 's/^source_commit=//p' "$dir/metadata.txt")
  git_dir=${RHN_RELEASE_GIT_DIR:-/data/gitea/repositories/rhn/rhn.git}
  if [[ "$current_sha" =~ ^[0-9a-f]{40}$ && "$target_sha" =~ ^[0-9a-f]{40}$ ]]; then
    local changed
    changed=$(git --git-dir="$git_dir" diff --name-only "$current_sha" "$target_sha" -- backend/src/main/resources/db/oracle backend/src/main/resources/db/oracle-local) || { echo 'Cannot compare Oracle migrations' >&2; return 1; }
    if [[ -n "$changed" ]]; then
      grep -qx 'schema=oracle-migration' "$dir/metadata.txt" || { echo 'Oracle migration mode required' >&2; return 1; }
      git --git-dir="$git_dir" merge-base --is-ancestor "$current_sha" "$target_sha" || { echo 'Backward or divergent migration is not supported' >&2; return 1; }
      migration=yes
    fi
  elif grep -qx 'schema=oracle-migration' "$dir/metadata.txt"; then
    echo 'Migration requires known source commits' >&2; return 1
  fi
  if [[ -f "$base/oracle-rollback-blocked" ]]; then
    local boundary boundary_sha
    boundary=$(sed -n 's/^previous=//p' "$base/oracle-rollback-blocked")
    boundary_sha=$(sed -n 's/^source_commit=//p' "$releases/$boundary/metadata.txt")
    if [[ ! "$target_sha" =~ ^[0-9a-f]{40}$ || ! "$boundary_sha" =~ ^[0-9a-f]{40}$ ]] || git --git-dir="$git_dir" merge-base --is-ancestor "$target_sha" "$boundary_sha"; then
      echo 'Rollback crosses an Oracle migration; manual reconciliation required' >&2; return 1
    fi
  fi
  tmp=$(mktemp -d "$base/.release-stage.XXXXXXXX")
  cp -a "$dir/rhn.jar" "$tmp/rhn.jar"
  cp -a "$dir/web" "$tmp/web"
  chmod -R a+rX "$tmp/web"; chmod 644 "$tmp/rhn.jar"
  echo "Deploying $id (previous $old)"
  if ! systemctl stop "$service"; then rm -rf "$tmp"; echo 'Service stop failed; no files changed' >&2; return 1; fi
  if ! mv "$base/app/rhn.jar" "$tmp/old.jar"; then
    systemctl start "$service" || true
    echo 'Could not stage previous backend' >&2; return 1
  fi
  if ! mv "$base/web-login-default" "$tmp/old-web"; then
    mv "$tmp/old.jar" "$base/app/rhn.jar"
    systemctl start "$service" || true
    echo 'Could not stage previous frontend' >&2; return 1
  fi
  if [[ "$migration" == yes ]]; then
    printf 'target=%s\nprevious=%s\nstarted_at=%s\n' "$id" "$old" "$(date -u +%FT%TZ)" > "$base/oracle-migration-in-progress"
    sync
  fi
  if mv "$tmp/rhn.jar" "$base/app/rhn.jar" && mv "$tmp/web" "$base/web-login-default" && systemctl start "$service" && wait_health; then
    printf '%s\n' "$old" > "$base/previous-release"
    printf '%s\n' "$id" > "$base/current-release"
    if [[ "$migration" == yes ]]; then cp "$base/oracle-migration-in-progress" "$base/oracle-rollback-blocked"; rm "$base/oracle-migration-in-progress"; fi
    printf '%s deploy %s previous=%s success\n' "$(date -u +%FT%TZ)" "$id" "$old" >> "$base/release-history.log"
    rm -rf "$tmp"
    echo "Deployment healthy: $id"
    return 0
  fi
  if [[ "$migration" == yes ]]; then
    systemctl stop "$service" || true
    echo "Oracle may have migrated; automatic rollback disabled. Previous files retained at $tmp" >&2
    printf '%s deploy %s previous=%s oracle-state-unknown\n' "$(date -u +%FT%TZ)" "$id" "$old" >> "$base/release-history.log"
    return 1
  fi
  echo 'Health check failed; restoring previous files' >&2
  systemctl stop "$service" || true
  rm -rf "$base/web-login-default"
  mv "$tmp/old-web" "$base/web-login-default"
  mv -f "$tmp/old.jar" "$base/app/rhn.jar"
  systemctl start "$service" || true
  printf '%s deploy %s previous=%s failed-restored\n' "$(date -u +%FT%TZ)" "$id" "$old" >> "$base/release-history.log"
  rm -rf "$tmp"
  wait_health || echo 'Previous service health is not confirmed; investigate immediately' >&2
  return 1
}
case "${1:-}" in
  baseline)
    [[ ! -e "$base/current-release" ]] || { echo 'Baseline already recorded' >&2; exit 1; }
    id="baseline-$(date -u +%Y%m%dT%H%M%SZ)"
    prepare "$id" baseline-unknown "$base/app/rhn.jar" "$base/web-login-default" baseline
    cp -a "$base/app/RELEASE.txt" "$base/app/"*.patch "$releases/$id/" 2>/dev/null || true
    printf '%s\n' "$id" > "$base/current-release"
    echo 'Baseline captures current binaries and web content; source is not reproducible until patches are reconciled.'
    ;;
  prepare)
    [[ $# == 6 ]] || { echo 'Usage: prepare ID FULL_COMMIT JAR WEB_DIR schema-unchanged' >&2; exit 2; }
    [[ "${RHN_RELEASE_IMPORT_VERIFIED:-}" == yes ]] || { echo 'Use rhn-import-ci-artifact to prepare a verified release' >&2; exit 1; }
    [[ "$6" == schema-unchanged || "$6" == oracle-migration ]] || { echo 'Unknown schema mode' >&2; exit 1; }
    verify_commit "$3" "${RHN_RELEASE_LANE:-full}"
    prepare "$2" "$3" "$4" "$5" "$6"
    ;;
  deploy) [[ $# == 2 ]] || exit 2; deploy "$2" ;;
  rollback) [[ -f "$base/previous-release" ]] || { echo 'No previous release' >&2; exit 1; }; deploy "$(cat "$base/previous-release")" ;;
  status)
    echo "current=$(cat "$base/current-release" 2>/dev/null || echo unrecorded)"
    echo "previous=$(cat "$base/previous-release" 2>/dev/null || echo none)"
    [[ ! -f "$base/oracle-migration-in-progress" ]] || echo "oracle_migration=unresolved"
    [[ ! -f "$base/oracle-rollback-blocked" ]] || echo "oracle_rollback=requires_manual_reconciliation"
    true
    ;;
  *) echo 'Usage: rhn-release.sh baseline|prepare|deploy|rollback|status' >&2; exit 2 ;;
esac
