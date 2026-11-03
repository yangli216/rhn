#!/usr/bin/env bash
set -Eeuo pipefail
# full (default): the complete verification. quick: compile, lint and package only, so a build can be handed to acceptance
# in minutes; the heavy test suites run in the full lane (see ci.yml).
mode=${1:-full}
[[ "$mode" == full || "$mode" == quick ]] || { echo 'Usage: gitea-ci.sh [full|quick]' >&2; exit 2; }
cd "$(dirname "$0")/../.."
mkdir -p "$HOME/.m2" artifacts
cat > "$HOME/.m2/settings.xml" <<'XML'
<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"><mirrors><mirror><id>rhn-nexus</id><mirrorOf>*</mirrorOf><url>https://dmznexus.bsoft.com.cn/nexus/repository/public/</url></mirror></mirrors></settings>
XML
export npm_config_registry=https://dmznexus.bsoft.com.cn/nexus/repository/bnpm/
export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm_config_fetch_retries=1 npm_config_fetch_timeout=120000
# The committed lockfile resolves to npmmirror; rewrite only the temporary working copy.
# Package integrity hashes are preserved and the original lockfile is restored immediately.
python3 -B -m unittest discover -s scripts/tests -p 'test_development_workflow.py' -v
bash scripts/shared-release/test-release.sh
bash scripts/shared-release/test-import-ci.sh
bash scripts/shared-release/test-independent-build.sh
bash scripts/shared-release/test-migration-release.sh
# Frontend checks and backend tests are independent, so they run side by side; the backend tests dominate the
# time and the frontend finishes well inside it. Each test JVM holds ~3.6GB and the runner container is capped at
# 12GB, so the CI default is 2 test JVMs (3 plus the frontend was OOM-killed on 2026-11-02); override with RHN_TEST_FORKS.
if [[ "$mode" == quick ]]; then
  frontend_checks='npm run code:check && npm run ui:check && npm run build'
  backend_cmd=(mvn --batch-mode -DskipTests package)
else
  frontend_checks='npm run code:check && npm run ui:check && npm run test -- --maxWorkers=2 && npm run schema:test && npm run build'
  backend_cmd=(mvn --batch-mode -Drhn.test.forks="${RHN_TEST_FORKS:-2}" verify)
fi
(
  cd frontend
  lock_backup=$(mktemp)
  cp package-lock.json "$lock_backup"
  trap 'cp "$lock_backup" package-lock.json; rm -f "$lock_backup"' EXIT
  node -e 'const fs=require("fs"),p="package-lock.json",s=fs.readFileSync(p,"utf8"); fs.writeFileSync(p,s.replaceAll("https://registry.npmmirror.com/",process.env.npm_config_registry))'
  npm ci --no-audit --no-fund
  cp "$lock_backup" package-lock.json
  rm -f "$lock_backup"
  trap - EXIT
  eval "$frontend_checks"
) 2>&1 | sed -u 's/^/[前端] /' &
frontend_pid=$!
backend_status=0
(cd backend && "${backend_cmd[@]}") || backend_status=$?
frontend_status=0
wait "$frontend_pid" || frontend_status=$?
[ "$frontend_status" -eq 0 ] || { echo '前端检查失败（见上方 [前端] 日志）' >&2; exit "$frontend_status"; }
[ "$backend_status" -eq 0 ] || { echo '后端测试失败（见上方 Maven 日志）' >&2; exit "$backend_status"; }
if [[ "$mode" == full ]]; then
  node scripts/schema-workbench/cli.mjs refresh --source expected
  node scripts/schema-workbench/cli.mjs check
  scripts/verify-api-contract.sh artifacts
fi
