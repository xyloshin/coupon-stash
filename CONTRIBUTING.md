# Developing Coupon Stash

The [extension](extension/) directory is the complete Manifest V3 runtime. Keep code and test cases separate. Use fabricated codes and example storefronts. Do not include browser profiles, user data, merchant responses, screenshots of real checkouts or credentials in a contribution.

## Quick checks

The [README](README.md#build-and-verify-v059) explains how to reproduce the pinned release. The ZIP verifier rejects changed bytes, duplicate names, extra entries, links and files that differ from the checkout. Run the offline tests with Python 3.9 or newer.

```sh
python3 -B qa/test_verify_release.py
```

For a development change, load the extension folder directly. To package an edited runtime for **local testing**, run this in a clean checkout from the repository root. The output is a development artifact.

```sh
repo="$PWD"
work="$(mktemp -d)"
cp -R extension "$work/extension"
(cd "$work" && python3 -B "$repo/qa/package.py")
printf 'Test ZIP in %s\n' "$work"
```

The release checks deliberately fail if the runtime changes. Review a new version’s contents and regenerate its checksums before updating the pinned release checks.

## Browser regression suite for v0.5.9

Use macOS with Google Chrome and Brave Browser installed in `/Applications`, Node.js 26 LTS, npm, Python 3, Git, OpenSSL, Bash and unzip. The runner installs the locked Puppeteer Core dependencies into a private temporary directory. npm needs registry access. The checkout tests use intercepted storefront fixtures and local servers in disposable headless profiles.

```sh
python3 -B qa/build.py
bash qa/acceptance.sh
```

The runner reconstructs 0.5.8 from the [fixture patch](qa/fixtures/0.5.8.patch) in a temporary copy. It verifies that ZIP before running the upgrade, rollback and re-upgrade tests. Its SHA-256 is `9914c8cade5fbb4fdb1de49d6674e4f6868eb3220ab5f058003fa14fb75eacc8`. The final v0.5.9 ZIP is checked before and after the suite. No previous download is needed.

The runner checks HTTPS cart verification, HTTP exclusion, Incognito rules and mixed inputs. It runs the two browser suites in parallel and prints a private output path. Keep its generated TLS test key, profiles, screenshots and logs out of Git and release attachments. The final checks inspect actual storage writes and saved records. A price-only case is expected to be skipped when the store provides no way to attribute a discount.

## Icon source

The packaged icons are ready to use. If you are changing the artwork, edit [the wallet SVG](design/chestnut.svg). With the dependencies installed by the browser suite, set `QA_RESULTS` to the printed output directory’s `results` subfolder, then run the command below. It overwrites the four icon PNGs in your checkout.

```sh
NODE_PATH="$QA_RESULTS/node_modules" node design/icon.cjs
```
