#!/usr/bin/env bash
set -euo pipefail

runtime_dir="$1"
current_jar="$2"

if ! command -v lsof >/dev/null 2>&1; then
  echo "警告：未找到 lsof，跳过旧运行包清理。" >&2
  exit 0
fi

# Only inspect our own cached JARs; retain recent selections for concurrent
# launches, the selected artifact, and anything currently open by a process.
while IFS= read -r -d '' jar; do
  [[ "$jar" == "$current_jar" ]] && continue
  error_file="$(mktemp "${TMPDIR:-/tmp}/rhn-lsof.XXXXXXXX")"
  status=0
  lsof -t -- "$jar" >/dev/null 2>"$error_file" || status=$?
  if [[ "$status" -eq 1 && ! -s "$error_file" && -f "$jar" ]]; then
    rm -- "$jar"
  elif [[ "$status" -ne 0 && ( "$status" -ne 1 || -s "$error_file" ) ]]; then
    echo "警告：无法确认运行包是否正在使用，保留 $jar" >&2
  fi
  rm -f -- "$error_file"
done < <(find "$runtime_dir" -maxdepth 1 -type f -name 'rhn-application-*.jar' -mtime +0 -print0)
