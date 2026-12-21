#!/bin/bash
set -euo pipefail
umask 077
# Optional third argument pins a prepared upload to the exact bytes under test.
here="$(cd "$(dirname "$0")" && pwd)"
base="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
out="${2:?Pass an unused results directory}"
if [[ -n "${3:-}" ]]; then
  upload="$(cd "$(dirname "$3")" && pwd)/$(basename "$3")"
  test -f "$upload"
fi
test "$(shasum -a 256 "$base" | awk '{print $1}')" = 7c405e1e27e5515a57e098441476bfca488bf454e56e6f0acc6c48441e9332fc
mkdir "$out"
cp -R "$here/../extension" "$out/"
cp "$here"/*.cjs "$here"/*.py "$here"/package*.json "$out/"
mkdir "$out/paired"
cp "$here/paired/paired.py" "$out/paired/"
cd "$out"
npm ci --ignore-scripts --no-fund
npm audit --audit-level=high
unzip -q "$base" -d previous
python3 package.py
if [[ -n "${3:-}" ]]; then cmp "$upload" Coupon-Stash.zip; fi
python3 check.py --package-only
openssl req -new -newkey rsa:2048 -x509 -nodes -days 2 -subj /CN=localhost -out test-server.crt -keyout test-server.key
openssl x509 -in test-server.crt -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | openssl base64 -A > test-server.pin
node mixed-worker.cjs packaged
python3 full-qa.py
# Browser-specific reports have distinct names. Keep each browser's
# checks sequential and isolate the logs when the two run together.
check_browser() {
  local browser="$1"
  node discovery.cjs "$browser"
  node privacy.cjs "$browser"
  node cart-consistency.cjs "$browser"
  node retry-overlap.cjs "$browser"
  node checkout-decisions.cjs "$browser"
  node html-handoffs.cjs "$browser"
  node pre-ship.cjs "$browser"
  node appearance.cjs "$browser"
  node failed-retry.cjs "$browser"
  node two-tabs.cjs "$browser"
  node continuity.cjs "$browser"
  node collection.cjs "$browser"
  node pending-popup.cjs "$browser"
  node quota.cjs "$browser"
  node upgrade.cjs "$browser"
  node expiry.cjs "$PWD/packaged" "$browser"
  node calendar.cjs "$PWD/packaged" "$browser"
  QA_BROWSER="$browser" node rea-qa.cjs "$PWD/packaged"
}
check_browser brave > brave.log 2>&1 & brave_pid=$!
check_browser chrome > chrome.log 2>&1 & chrome_pid=$!
check_scenarios() {
node conflicts.cjs
python3 paired/paired.py . packaged
python3 observed.py
for repeat in rerun1 rerun2; do
  mkdir "$repeat"
  cp -R packaged observed.py backed-{matrix,extra}.cjs "$repeat/"
  (cd "$repeat" && python3 observed.py)
done
mkdir locale
cp -R packaged observed.py backed-{matrix,extra}.cjs locale/
(cd locale && python3 observed.py --locale)
python3 redirects.py
node skip.cjs
node recovery.cjs packaged
node parallel-retries.cjs packaged
if [[ -n "${CHROME_FOR_TESTING:-}" ]]; then
  mkdir cft
  cp close.cjs cft/
  export CHROME_FOR_TESTING
  python3 - <<'PY'
from pathlib import Path
import os
for name in ['rea-qa','expiry']:
 p=Path(name+'.cjs')
 (Path('cft')/p).write_text(p.read_text().replace('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',os.environ['CHROME_FOR_TESTING']))
PY
  (cd cft && node expiry.cjs "$PWD/../packaged" chrome && QA_BROWSER=chrome node rea-qa.cjs "$PWD/../packaged")
fi
}
check_scenarios > scenarios.log 2>&1 & scenarios_pid=$!
failed=0
for job in "brave:$brave_pid" "chrome:$chrome_pid" "scenarios:$scenarios_pid"; do
  name="${job%:*}"
  if wait "${job#*:}"; then
    echo "$name passed"
  else
    echo "$name failed" >&2
    tail -25 "$name.log" >&2
    failed=1
  fi
done
test "$failed" = 0
python3 check.py
if [[ -n "${3:-}" ]]; then cmp "$upload" Coupon-Stash.zip; fi
