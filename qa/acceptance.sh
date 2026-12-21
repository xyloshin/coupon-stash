#!/bin/bash
# Regenerate the old runtime from a reviewable patch, without downloading an older build.
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")"/.. && pwd)"
cd "$root"
work="$(mktemp -d "${TMPDIR:-/tmp}/coupon-stash-qa.XXXXXXXX")"
echo "Private QA output: $work"
mkdir "$work/old"
cp -R extension "$work/old/extension"
(
  cd "$work/old"
  git apply "$root/qa/fixtures/0.5.9.patch"
  python3 "$root/qa/package.py"
)
bash qa/run.sh "$work/old/Coupon-Stash.zip" "$work/results" "$root/dist/Coupon-Stash-0.5.10.zip"
