#!/usr/bin/env bash
set -euo pipefail
script=$(cd "$(dirname "$0")" && pwd)/rhn-release.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/root/app" "$tmp/root/web-login-default" "$tmp/input/web"
printf old > "$tmp/root/app/rhn.jar"
printf old-web > "$tmp/root/web-login-default/index.html"
printf new > "$tmp/input/new.jar"
printf new-web > "$tmp/input/web/index.html"
cat > "$tmp/bin/systemctl" <<'MOCK'
#!/bin/sh
exit 0
MOCK
cat > "$tmp/bin/curl" <<'MOCK'
#!/bin/sh
case "$*" in
  *commits/*/status*) if [ -f "$RHN_RELEASE_ROOT/fail-ci" ]; then printf '{"statuses":[{"context":"RHN Gitea CI / verify (push)","status":"failure"}]}'; else printf '{"statuses":[{"context":"RHN Gitea CI / verify (push)","status":"success"}]}'; fi ;;
  *https://10.19.16.34/*) [ ! -f "$RHN_RELEASE_ROOT/fail-web" ] ;;
  *) if [ -f "$RHN_RELEASE_ROOT/fail-health" ]; then exit 1; fi; printf '{"status":"UP"}' ;;
esac
MOCK
cat > "$tmp/bin/git" <<'MOCK'
#!/bin/sh
[ ! -f "$RHN_RELEASE_ROOT/not-main" ]
MOCK
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH" RHN_RELEASE_ROOT="$tmp/root" RHN_RELEASE_HEALTH_ATTEMPTS=1 RHN_RELEASE_IMPORT_VERIFIED=yes
"$script" baseline
if env -u RHN_RELEASE_IMPORT_VERIFIED "$script" prepare rejected 0123456789012345678901234567890123456789 "$tmp/input/new.jar" "$tmp/input/web" schema-unchanged; then echo 'unverified preparation accepted' >&2; exit 1; fi
touch "$tmp/root/not-main"
if "$script" prepare rejected 0123456789012345678901234567890123456789 "$tmp/input/new.jar" "$tmp/input/web" schema-unchanged; then exit 1; fi
rm "$tmp/root/not-main"
touch "$tmp/root/fail-ci"
if "$script" prepare rejected 0123456789012345678901234567890123456789 "$tmp/input/new.jar" "$tmp/input/web" schema-unchanged; then exit 1; fi
rm "$tmp/root/fail-ci"
"$script" prepare release-1 0123456789012345678901234567890123456789 "$tmp/input/new.jar" "$tmp/input/web" schema-unchanged
touch "$tmp/root/fail-ci"
if "$script" deploy release-1; then echo 'failed CI should block deployment' >&2; exit 1; fi
[[ $(cat "$tmp/root/app/rhn.jar") == old ]]
rm "$tmp/root/fail-ci"
touch "$tmp/root/fail-web"
if "$script" deploy release-1; then echo 'failed frontend should block deployment' >&2; exit 1; fi
[[ $(cat "$tmp/root/app/rhn.jar") == old && $(cat "$tmp/root/web-login-default/index.html") == old-web ]]
rm "$tmp/root/fail-web"
"$script" deploy release-1
[[ $(cat "$tmp/root/app/rhn.jar") == new && $(cat "$tmp/root/web-login-default/index.html") == new-web ]]
"$script" rollback
[[ $(cat "$tmp/root/app/rhn.jar") == old && $(cat "$tmp/root/web-login-default/index.html") == old-web ]]
touch "$tmp/root/fail-health"
if "$script" deploy release-1; then echo 'failed health should fail deployment' >&2; exit 1; fi
[[ $(cat "$tmp/root/app/rhn.jar") == old && $(cat "$tmp/root/web-login-default/index.html") == old-web ]]
rm "$tmp/root/fail-health"
printf corrupt >> "$tmp/root/releases/release-1/rhn.jar"
if "$script" deploy release-1; then echo 'corrupt release should be rejected' >&2; exit 1; fi
[[ $(cat "$tmp/root/app/rhn.jar") == old ]]
echo 'Release manager scenarios passed'
