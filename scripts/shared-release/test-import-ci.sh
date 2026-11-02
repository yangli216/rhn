#!/usr/bin/env bash
set -euo pipefail
script=$(cd "$(dirname "$0")" && pwd)/import-ci-artifact.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/store/14/1" "$tmp/root/releases/old" "$tmp/web" "$tmp/artifacts"
export RHN_CI_DB="$tmp/gitea.db" RHN_CI_ARTIFACT_STORE="$tmp/store" RHN_RELEASE_ROOT="$tmp/root" RHN_RELEASE_GIT_DIR="$tmp/fake.git" RHN_CI_RELEASE_MANAGER="$tmp/bin/release" PATH="$tmp/bin:$PATH"
printf old > "$tmp/root/current-release"
printf 'source_commit=1111111111111111111111111111111111111111\n' > "$tmp/root/releases/old/metadata.txt"
(cd "$tmp/root/releases/old" && sha256sum metadata.txt > SHA256SUMS)
printf '<html>ci</html>' > "$tmp/web/index.html"
printf jar > "$tmp/artifacts/rhn.jar"
tar -C "$tmp/web" -czf "$tmp/artifacts/web.tar.gz" .
printf 'commit=2222222222222222222222222222222222222222\nrun_id=14\n' > "$tmp/artifacts/build.txt"
(cd "$tmp/artifacts" && sha256sum rhn.jar web.tar.gz build.txt > SHA256SUMS)
sqlite3 "$RHN_CI_DB" <<'SQL'
create table user (id integer, lower_name text);
create table repository (id integer, owner_id integer, lower_name text);
create table action_run (id integer, "index" integer, repo_id integer, commit_sha text, ref text, status integer, workflow_id text);
create table action_run_job (run_id integer, job_id text, status integer);
create table action_artifact (id integer, run_id integer, repo_id integer, commit_sha text, artifact_name text, artifact_path text, storage_path text, content_encoding text, status integer);
insert into user values (1,'rhn');
insert into repository values (2,1,'rhn');
insert into action_run values (14,1,2,'2222222222222222222222222222222222222222','refs/heads/main',1,'ci.yml');
insert into action_run_job values (14,'verify',1);
SQL
id=0
for name in rhn.jar web.tar.gz build.txt SHA256SUMS; do
  id=$((id+1)); mkdir -p "$tmp/store/14/$id"; cp "$tmp/artifacts/$name" "$tmp/store/14/$id/$id.chunk"
  sqlite3 "$RHN_CI_DB" "insert into action_artifact values ($id,14,2,'2222222222222222222222222222222222222222','rhn-verified-build','$name','14/$id/$id.chunk','',2);"
done
gzip -c "$tmp/artifacts/build.txt" > "$tmp/store/14/3/3.chunk.gz"
sqlite3 "$RHN_CI_DB" "update action_artifact set storage_path='14/3/3.chunk.gz', content_encoding='gzip' where id=3;"
cat > "$tmp/bin/git" <<'MOCK'
#!/bin/sh
if [ -f "$RHN_RELEASE_ROOT/git-error" ]; then exit 1; fi
if [ -f "$RHN_RELEASE_ROOT/migration" ]; then echo backend/src/main/resources/db/oracle/V1__change.sql; fi
MOCK
cat > "$tmp/bin/release" <<'MOCK'
#!/bin/sh
[ "$1" = prepare ] && { [ "$2" = ci-1 ] && [ "$RHN_RELEASE_LANE" = full ] || { [ "$2" = quick-2 ] && [ "$RHN_RELEASE_LANE" = quick ]; }; } && [ -f "$4" ] && [ -f "$5/index.html" ]
MOCK
chmod +x "$tmp/bin/"*
"$script" 1 schema-unchanged
printf bad >> "$tmp/store/14/1/1.chunk"
if "$script" 1 schema-unchanged; then echo 'corrupt artifact accepted' >&2; exit 1; fi
cp "$tmp/artifacts/rhn.jar" "$tmp/store/14/1/1.chunk"
python - "$tmp/artifacts/web.tar.gz" <<'PY'
import sys, tarfile
with tarfile.open(sys.argv[1], 'w:gz') as archive:
    member = tarfile.TarInfo('unsafe-link')
    member.type = tarfile.SYMTYPE
    member.linkname = '/etc/passwd'
    archive.addfile(member)
PY
(cd "$tmp/artifacts" && sha256sum rhn.jar web.tar.gz build.txt > SHA256SUMS)
cp "$tmp/artifacts/web.tar.gz" "$tmp/store/14/2/2.chunk"
cp "$tmp/artifacts/SHA256SUMS" "$tmp/store/14/4/4.chunk"
if "$script" 1 schema-unchanged; then echo 'unsafe archive accepted' >&2; exit 1; fi
tar -C "$tmp/web" -czf "$tmp/artifacts/web.tar.gz" .
(cd "$tmp/artifacts" && sha256sum rhn.jar web.tar.gz build.txt > SHA256SUMS)
cp "$tmp/artifacts/web.tar.gz" "$tmp/store/14/2/2.chunk"
cp "$tmp/artifacts/SHA256SUMS" "$tmp/store/14/4/4.chunk"
touch "$tmp/root/git-error"
if "$script" 1 schema-unchanged; then echo 'git comparison error accepted' >&2; exit 1; fi
rm "$tmp/root/git-error"
touch "$tmp/root/migration"
if "$script" 1 schema-unchanged; then echo 'migration accepted' >&2; exit 1; fi
rm "$tmp/root/migration"
# Quick lane: run 2 has a successful quick job while its full verification is still running (status 6).
sha2=3333333333333333333333333333333333333333
mkdir -p "$tmp/qart"
printf jar > "$tmp/qart/rhn.jar"
tar -C "$tmp/web" -czf "$tmp/qart/web.tar.gz" .
printf 'commit=%s\nrun_id=15\n' "$sha2" > "$tmp/qart/build.txt"
(cd "$tmp/qart" && sha256sum rhn.jar web.tar.gz build.txt > SHA256SUMS)
sqlite3 "$RHN_CI_DB" "insert into action_run values (15,2,2,'$sha2','refs/heads/main',6,'ci.yml'); insert into action_run_job values (15,'quick',1);"
id=10
for name in rhn.jar web.tar.gz build.txt SHA256SUMS; do
  id=$((id+1)); mkdir -p "$tmp/store/15/$id"; cp "$tmp/qart/$name" "$tmp/store/15/$id/$id.chunk"
  sqlite3 "$RHN_CI_DB" "insert into action_artifact values ($id,15,2,'$sha2','rhn-quick-build','$name','15/$id/$id.chunk','',2);"
done
"$script" 2 schema-unchanged quick
if "$script" 2 schema-unchanged; then echo 'unfinished full run accepted as verified' >&2; exit 1; fi
if "$script" 1 schema-unchanged quick; then echo 'run without quick artifacts accepted' >&2; exit 1; fi
if "$script" 2 schema-unchanged fast; then echo 'unknown lane accepted' >&2; exit 1; fi
sqlite3 "$RHN_CI_DB" "update action_run_job set status=2 where run_id=15 and job_id='quick';"
if "$script" 2 schema-unchanged quick; then echo 'failed quick job accepted' >&2; exit 1; fi
sqlite3 "$RHN_CI_DB" "update action_run_job set status=1 where run_id=15 and job_id='quick';"
touch "$tmp/root/migration"
if "$script" 2 schema-unchanged quick; then echo 'quick lane skipped the migration check' >&2; exit 1; fi
rm "$tmp/root/migration"
printf 'source_commit=baseline-unknown\n' > "$tmp/root/releases/old/metadata.txt"
(cd "$tmp/root/releases/old" && sha256sum metadata.txt > SHA256SUMS)
if "$script" 1 schema-unchanged; then echo 'unknown baseline accepted' >&2; exit 1; fi
echo 'CI import scenarios passed'
