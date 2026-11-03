#!/usr/bin/env bash
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/repo" "$tmp/root" "$tmp/verify"
# The minimal CI image has git itself but not the usual git-upload-pack hard link.
ln -s "$(command -v git)" "$tmp/bin/git-upload-pack"
export PATH="$tmp/bin:$PATH"
(cd "$tmp/repo" && git init -q && git symbolic-ref HEAD refs/heads/main)
git --git-dir="$tmp/repo/.git" config user.email test@example.invalid
git --git-dir="$tmp/repo/.git" config user.name test
printf test > "$tmp/repo/source"
(cd "$tmp/repo" && git add source)
(cd "$tmp/repo" && git commit -qm fixture)
sha=$(git --git-dir="$tmp/repo/.git" rev-parse HEAD)
git clone -q --bare "$tmp/repo" "$tmp/repo.git"
cat > "$tmp/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -e
if [ -f "$TEST_ROOT/docker-fail" ]; then exit 42; fi
for arg in "$@"; do
  case "$arg" in *:/output) output=${arg%:/output} ;; esac
done
if [ -n "${output:-}" ]; then printf jar > "$output/rhn.jar"; printf web > "$output/web.tar.gz"; fi
MOCK
chmod +x "$tmp/bin/docker"
export PATH="$tmp/bin:$PATH" TEST_ROOT="$tmp" RHN_RELEASE_GIT_DIR="$tmp/repo.git" RHN_RELEASE_ROOT="$tmp/root" RHN_VERIFY_ROOT="$tmp/verify"
"$scripts/rhn-build-release.sh" "$sha"
(cd "$tmp/root/builds/$sha" && sha256sum -c SHA256SUMS)
"$scripts/rhn-build-release.sh" "$sha"
printf corrupt >> "$tmp/root/builds/$sha/rhn.jar"
if "$scripts/rhn-build-release.sh" "$sha"; then echo 'Corrupt build accepted' >&2; exit 1; fi
if "$scripts/rhn-build-release.sh" 0000000000000000000000000000000000000000; then echo 'Unknown commit accepted' >&2; exit 1; fi
"$scripts/rhn-nightly-verify.sh"
grep -qx 'status=success' "$tmp/verify/status"
touch "$tmp/docker-fail"
if "$scripts/rhn-nightly-verify.sh"; then echo 'Failed verification accepted' >&2; exit 1; fi
grep -qx 'status=failed' "$tmp/verify/status"
grep -qx 'exit_code=42' "$tmp/verify/status"
echo 'Independent build and nightly verification scenarios passed'
