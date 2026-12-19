# Coupon Stash v0.5.8

Coupon Stash now recognizes compatible WooCommerce carts that load through WordPress’s localized cart request. A code is saved only when the store confirms a discount for that code. The extension’s permissions are unchanged from v0.5.7.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/coupon-stash/bfalkhbmikjgklpncfbmeanegfmkjdfk)** for Chrome and Brave. If you already use the store version, leave it installed to keep your saved codes.

For manual testing, verify `Coupon-Stash-0.5.8.zip` against `SHA256SUMS.txt`, extract it and load the folder containing `manifest.json` in a separate browser profile. To update an unpacked installation, finish pending saves, close checkout tabs, back up the old files and replace them in the same folder. Select **Reload** on the extensions page. To roll back, restore the backup in place and reload again.

Some checkouts only show a new total. Coupon Stash skips saves when it cannot tell which code earned the discount. Browser restrictions and immediate redirects can also prevent verification.

Released under the MIT license. Keep the accompanying `LICENSE.txt` with any copies you distribute.
