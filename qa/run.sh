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
test "$(shasum -a 256 "$base" | awk '{print $1}')" = a2d401318812958b0dcb9a93f4da4f52931a5b1b2d1adc256527ecfeedd8f19a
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
python3 full-qa.py
for browser in brave chrome; do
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
done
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
node discovery.cjs brave
node discovery.cjs chrome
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
python3 check.py
if [[ -n "${3:-}" ]]; then cmp "$upload" Coupon-Stash.zip; fi
