# Coupon Stash v0.5.10

See how much a saved code took off the next time you used it.

- **Applied at checkout** shows the latest successful use and the preceding saving when the store provides those amounts.
- Copying a code leaves its history unchanged. A failed retry still offers Keep and Remove.
- Existing codes keep their history. The new comparison appears after the next confirmed reuse. Missing amounts stay blank.

Savings stay in the current browser profile. No new permissions are required. The examples in the walkthrough use fictional shopping data.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/coupon-stash/bfalkhbmikjgklpncfbmeanegfmkjdfk)** for Chrome and Brave. If you already use the store version, leave it installed to keep your saved codes.

For manual testing, verify `Coupon-Stash-0.5.10.zip` against `SHA256SUMS.txt`, extract it and load the folder containing `manifest.json` in a separate browser profile. To update an unpacked installation, finish pending saves, close checkout tabs, back up the old files and replace them in the same folder. Select **Reload** on the extensions page. To roll back, restore the backup in place and reload again.

Some checkouts only show a new total. Coupon Stash skips saves when it cannot tell which code earned the discount. Browser restrictions and immediate redirects can also prevent verification.

Released under the MIT license. Keep the accompanying `LICENSE.txt` with any copies you distribute.
