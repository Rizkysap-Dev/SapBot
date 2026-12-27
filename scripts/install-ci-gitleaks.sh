#!/usr/bin/env bash
set -euo pipefail
# Both verification jobs use x86-64 Ubuntu runners.
version=8.30.1
archive="gitleaks_${version}_linux_x64.tar.gz"
dir="$(mktemp -d "${RUNNER_TEMP:?}/gitleaks.XXXXXXXX")"
cd "$dir"
curl --fail --silent --show-error --location --retry 3 --output "$archive" \
  "https://github.com/gitleaks/gitleaks/releases/download/v$version/$archive"
echo "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb  $archive" | sha256sum --check -
tar -xzf "$archive" gitleaks
echo "$dir" >> "${GITHUB_PATH:?}"
