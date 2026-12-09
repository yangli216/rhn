#!/usr/bin/env bash
# Build a main-history revision independently of CI; does not deploy it.
set -Eeuo pipefail
umask 077
[[ $# == 1 && "$1" =~ ^[0-9a-f]{40}$ ]] || { echo 'Usage: rhn-build-release FULL_COMMIT' >&2; exit 2; }
sha=$1
git_dir=${RHN_RELEASE_GIT_DIR:-/data/gitea/repositories/rhn/rhn.git}
root=${RHN_RELEASE_ROOT:-/opt/rhn-demo}
image=${RHN_BUILD_IMAGE:-rhn-ci:local}
git --git-dir="$git_dir" merge-base --is-ancestor "$sha" refs/heads/main || { echo 'Commit is not in main history' >&2; exit 1; }
mkdir -p "$root/builds" "$root/.build-cache/m2" "$root/.build-cache/npm"
exec 9>"$root/.build-release.lock"
flock -n 9 || { echo 'A release build is already running' >&2; exit 1; }
final="$root/builds/$sha"
if [[ -d "$final" ]]; then
  (cd "$final" && sha256sum -c SHA256SUMS >/dev/null)
  grep -qx "commit=$sha" "$final/build.txt"
  echo "Existing build $sha verified"
  exit 0
fi
work=$(mktemp -d "$root/builds/.build.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
git clone -q --no-hardlinks --no-checkout "$git_dir" "$work/source"
(cd "$work/source" && git checkout -q --detach "$sha")
mkdir "$work/output"
docker run --rm --cpus="${RHN_BUILD_CPUS:-4}" --memory="${RHN_BUILD_MEMORY:-8g}" --memory-swap="${RHN_BUILD_MEMORY:-8g}" \
  -v "$work/source:/workspace/rhn" -v "$work/output:/output" -v "$root/.build-cache/m2:/root/.m2/repository" -v "$root/.build-cache/npm:/root/.npm" -w /workspace/rhn "$image" bash -euo pipefail -c '
  mkdir -p "$HOME/.m2"
  cat > "$HOME/.m2/settings.xml" <<XML
<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"><mirrors><mirror><id>rhn-nexus</id><mirrorOf>*</mirrorOf><url>https://dmznexus.bsoft.com.cn/nexus/repository/public/</url></mirror></mirrors></settings>
XML
  export npm_config_registry=https://dmznexus.bsoft.com.cn/nexus/repository/bnpm/ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
  (cd frontend; node -e '\''const fs=require("fs"),p="package-lock.json"; fs.writeFileSync(p,fs.readFileSync(p,"utf8").replaceAll("https://registry.npmmirror.com/",process.env.npm_config_registry))'\''; npm ci --no-audit --no-fund; VITE_VOICE_REPLAY_ENABLED=true npm run build)
  (cd backend; mvn --batch-mode -DskipTests package)
  cp backend/rhn-app/target/rhn-application-0.1.0-SNAPSHOT.jar /output/rhn.jar
  tar -C frontend/dist -czf /output/web.tar.gz .
'
printf 'commit=%s\nbuilt_at=%s\nsource=independent-build\n' "$sha" "$(date -u +%FT%TZ)" > "$work/output/build.txt"
(cd "$work/output" && sha256sum rhn.jar web.tar.gz build.txt > SHA256SUMS && sha256sum -c SHA256SUMS >/dev/null)
mv "$work/output" "$final"
echo "Built $sha at $final"
