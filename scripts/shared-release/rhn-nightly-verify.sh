#!/usr/bin/env bash
# Full verification of one immutable main revision; runs outside the Gitea 1.22 scheduler.
set -Eeuo pipefail
umask 077
git_dir=${RHN_RELEASE_GIT_DIR:-/data/gitea/repositories/rhn/rhn.git}
root=${RHN_VERIFY_ROOT:-/var/lib/rhn-nightly-verify}
image=${RHN_VERIFY_IMAGE:-rhn-ci:local}
mkdir -p "$root" "$root/cache/m2" "$root/cache/npm"
exec 9>"$root/.lock"
flock -n 9 || { echo 'Nightly verification already running' >&2; exit 1; }
sha=$(git --git-dir="$git_dir" rev-parse --verify 'refs/heads/main^{commit}')
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || exit 1
work=$(mktemp -d "$root/work.XXXXXXXX")
cleanup() {
  rc=$?
  if [[ -f "$root/status" ]] && grep -qx 'status=running' "$root/status"; then
    printf 'commit=%s\nfinished_at=%s\nstatus=failed\nexit_code=%s\n' "$sha" "$(date -u +%FT%TZ)" "$rc" > "$root/status.tmp"
    mv "$root/status.tmp" "$root/status"
  fi
  rm -rf "$work"
}
trap cleanup EXIT
log="$root/$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:12}.log"
printf 'commit=%s\nstarted_at=%s\nstatus=running\n' "$sha" "$(date -u +%FT%TZ)" > "$root/status.tmp"
mv "$root/status.tmp" "$root/status"
# Clone locally so the verify scripts have git history, without modifying the live repository.
git clone -q --no-hardlinks --no-checkout "$git_dir" "$work/source"
(cd "$work/source" && git checkout -q --detach "$sha")
set +e
docker run --rm --cpus="${RHN_VERIFY_CPUS:-4}" --memory="${RHN_VERIFY_MEMORY:-12g}" --memory-swap="${RHN_VERIFY_MEMORY:-12g}" -v "$work/source:/workspace/rhn" -v "$root/cache/m2:/root/.m2/repository" -v "$root/cache/npm:/root/.npm" -w /workspace/rhn "$image" bash scripts/shared-release/gitea-ci.sh full > "$log" 2>&1
rc=$?
set -e
status=success; [[ $rc -eq 0 ]] || status=failed
printf 'commit=%s\nfinished_at=%s\nstatus=%s\nlog=%s\nexit_code=%s\n' "$sha" "$(date -u +%FT%TZ)" "$status" "$log" "$rc" > "$root/status.tmp"
mv "$root/status.tmp" "$root/status"
exit "$rc"
