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
if [ -f "$RHN_RELEASE_ROOT/fail-health" ]; then exit 1; fi
printf '{"status":"UP"}'
MOCK
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH" RHN_RELEASE_ROOT="$tmp/root" RHN_RELEASE_HEALTH_ATTEMPTS=1
"$script" baseline
"$script" prepare release-1 0123456789012345678901234567890123456789 "$tmp/input/new.jar" "$tmp/input/web" schema-unchanged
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
