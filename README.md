# Coupon Stash

Save the discount codes that worked at checkout. The next time you visit a store, open Coupon Stash to see what you saved and copy a code to try again.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/coupon-stash/bfalkhbmikjgklpncfbmeanegfmkjdfk)** · [Privacy and site access](PRIVACY.md) · [Release notes](RELEASE_NOTES.md) · [MIT license](LICENSE)

![Coupon Stash showing a confirmed SGD 12 discount and a previous SGD 18 saving](docs/coupon-stash.png)

## How it works

1. **Apply a code** at checkout as you normally would. You choose the code and submit it.
2. **Check the popup.** When the store credits that exact code, Coupon Stash saves it along with the store and date. A green tag shows the last verified saving when the amount is available. No purchase is required.
3. **Use it again.** Open the extension at the same store, or search **All codes** by store or code. Select **Copy**, paste it at checkout and apply it. Copying leaves the use count unchanged. After the store confirms another discount, **Applied at checkout** shows the date, successful use count and the two most recent savings when available.

Coupon Stash works on compatible Shopify, WooCommerce and BigCommerce checkouts and some other carts with itemized discounts. A price drop or a success message alone can have several causes, so the extension skips those cases. It won't find codes for you or apply them automatically.

A saved code can stop working. You can keep or remove a code after an unsuccessful retry. Automatic removal requires evidence of expiry. [How verification and expiry work](docs/verification.md)

## Where your codes live

Codes stay in this browser profile. There’s no account, cloud sync or advertising. Removing the extension deletes its local collection.

Coupon Stash works on HTTPS sites in regular browsing windows. It stays off HTTP pages and cannot run in Incognito or private windows. It can read merchant cart information using your existing store session. On eligible page loads, it checks the referring site locally to match checkout redirects. When you open the popup, it checks the active store’s hostname. In a combined discount and gift-card field, the extension uses a temporary fingerprint to match a discount after a redirect. Only a verified coupon joins your collection. You can restrict site access in your browser, which limits automatic saves. [Read the privacy notice](PRIVACY.md)

## Run from source

Use a separate test profile so you can keep your existing collection intact.

1. Download and extract the source, or clone this repository.
2. Open `chrome://extensions` in Chrome or `brave://extensions` in Brave. Turn on **Developer mode**.
3. Choose **Load unpacked** and select the [extension](extension/) folder containing `manifest.json`.

The extension runs directly from that folder. No package installation or build step is required.

## Build and verify v0.5.10

Run these commands from the repository root with Python 3.9 or later.

```sh
python3 -B qa/build.py
python3 -B qa/verify_release.py dist/Coupon-Stash-0.5.10.zip
python3 -B qa/test_verify_release.py
```

The build compares the ZIP with [the release checksum](SHA256SUMS.txt). To verify a downloaded release, pass its path to the second command. The verifier checks all 16 files against this checkout.

For an exact rebuild, use macOS with zlib 1.2.12. Other compression libraries can produce different ZIP bytes. [Development and browser tests](CONTRIBUTING.md)

## Report a problem

Include your browser and version, the extension version, what you tried, the expected result and what happened. Use example codes and remove personal details, checkout links, cart contents and credentials. Report sensitive issues privately through the developer contact on the [store listing](https://chromewebstore.google.com/detail/coupon-stash/bfalkhbmikjgklpncfbmeanegfmkjdfk).
