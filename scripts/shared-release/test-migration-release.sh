#!/usr/bin/env bash
set -euo pipefail
script=$(cd "$(dirname "$0")" && pwd)/rhn-release.sh
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/repo/backend/src/main/resources/db/oracle" "$tmp/root/app" "$tmp/root/web-login-default" "$tmp/web"
printf old > "$tmp/root/app/rhn.jar"; printf old > "$tmp/root/web-login-default/index.html"; printf new > "$tmp/new.jar"; printf new > "$tmp/web/index.html"
(cd "$tmp/repo"; git init -q; git symbolic-ref HEAD refs/heads/main; git config user.email test@example.invalid; git config user.name test; printf old > backend/src/main/resources/db/oracle/V1.sql; git add .; git commit -qm old)
old=$(git --git-dir="$tmp/repo/.git" rev-parse HEAD)
(cd "$tmp/repo"; printf new > backend/src/main/resources/db/oracle/V2.sql; git add .; git commit -qm new)
new=$(git --git-dir="$tmp/repo/.git" rev-parse HEAD)
cat > "$tmp/bin/systemctl" <<'MOCK'
#!/bin/sh
exit 0
MOCK
cat > "$tmp/bin/curl" <<'MOCK'
#!/bin/sh
[ ! -f "$RHN_RELEASE_ROOT/fail-health" ] || exit 1
printf '{"status":"UP"}'
MOCK
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH" RHN_RELEASE_ROOT="$tmp/root" RHN_RELEASE_GIT_DIR="$tmp/repo/.git" RHN_RELEASE_HEALTH_ATTEMPTS=1 RHN_RELEASE_IMPORT_VERIFIED=yes RHN_RELEASE_LANE=independent
"$script" prepare old "$old" "$tmp/root/app/rhn.jar" "$tmp/root/web-login-default" schema-unchanged
printf old > "$tmp/root/current-release"
"$script" prepare bad "$new" "$tmp/new.jar" "$tmp/web" schema-unchanged
if "$script" deploy bad; then echo 'Migration accepted without migration mode' >&2; exit 1; fi
"$script" prepare new "$new" "$tmp/new.jar" "$tmp/web" oracle-migration
touch "$tmp/root/fail-health"
if "$script" deploy new; then echo 'Unhealthy migration accepted' >&2; exit 1; fi
[ -f "$tmp/root/oracle-migration-in-progress" ] && [ "$(cat "$tmp/root/app/rhn.jar")" = new ]
if "$script" rollback; then echo 'Unresolved migration allowed rollback' >&2; exit 1; fi
rm "$tmp/root/fail-health" "$tmp/root/oracle-migration-in-progress"
printf old > "$tmp/root/app/rhn.jar"; printf old > "$tmp/root/web-login-default/index.html"
"$script" deploy new
[ -f "$tmp/root/oracle-rollback-blocked" ]
if "$script" deploy old; then echo 'Rollback across migration accepted' >&2; exit 1; fi
echo 'Migration release scenarios passed'
